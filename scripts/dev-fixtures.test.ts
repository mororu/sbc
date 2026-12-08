// Story 5.6 matrix, the fixture rows: `npm run db:fixtures` as a child process on a temp database.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { offeredStartTimes } from '#lib/domain/index.ts';
import { getDayData } from '#lib/server/db/queries/index.ts';
import { fileDb, removeFileDb, type Db, type Sqlite } from '#lib/server/test/db.ts';
import { compareInstants } from '#lib/time/index.ts';

let dir: string;
let sqlite: Sqlite;
let db: Db;

beforeEach(() => {
	({ dir, sqlite, db } = fileDb('sauna-fixtures-'));
	// A season that holds both a past and a future day, whenever the test runs.
	sqlite.exec("update season set start_date = '2021-01-01', end_date = '2098-12-31'");
});

afterEach(() => removeFileDb({ dir, sqlite }));

/** `devNow` null leaves DEV_NOW out of the environment, so only a `.env` in `cwd` can set it. */
const run = (date: string, devNow: string | null = '', cwd = process.cwd()) => {
	const { DEV_NOW: _, ...inherited } = process.env;
	const result = spawnSync(process.execPath, [resolve('scripts/dev-fixtures.ts'), date], {
		cwd,
		encoding: 'utf8',
		timeout: 15_000,
		// An empty DEV_NOW means unset, and keeps a local .env from supplying one.
		env: { ...inherited, NODE_ENV: 'development', DATABASE_PATH: join(dir, 'app.sqlite'), ...(devNow === null ? {} : { DEV_NOW: devNow }) }
	});
	if (result.error) throw result.error;
	return { status: result.status, out: result.stdout + result.stderr };
};
const bookings = () =>
	sqlite.prepare('select start_at as start, created_at as createdAt from booking order by id').all() as { start: string; createdAt: string }[];
const blockCount = () => (sqlite.prepare('select count(*) as n from block').get() as { n: number }).n;
const hotStarts = (date: string, now: string) => {
	const day = getDayData(date, db);
	return offeredStartTimes({ date, ...day, now }).filter((o) => o.heat === 'hot').map((o) => o.start);
};

/** Made before `now` and before the first start, one minute apart in insertion order. */
function expectMadeBefore(now: string) {
	const rows = bookings();
	expect(rows).toHaveLength(3);
	for (const { createdAt } of rows) {
		expect(compareInstants(createdAt, now)).toBeLessThan(0);
		for (const { start } of rows) expect(compareInstants(createdAt, start)).toBeLessThan(0);
	}
	const gaps = rows.slice(1).map((row, i) => (Date.parse(row.createdAt) - Date.parse(rows[i].createdAt)) / 60_000);
	expect(gaps).toEqual([1, 1]);
}

describe('db:fixtures', { timeout: 20_000 }, () => {
	it('follows DEV_NOW and leaves a free hot start time at that now', () => {
		expect(run('2027-01-12', '2027-01-12T09:00:00Z')).toMatchObject({ status: 0 });
		expectMadeBefore('2027-01-12T09:00:00Z');
		expect(bookings().map((b) => b.createdAt)).toEqual(['2027-01-12T08:57:00Z', '2027-01-12T08:58:00Z', '2027-01-12T08:59:00Z']);
		// 20:00 Zurich: one changeover after the pair ends (19:45), on the hourly grid.
		expect(hotStarts('2027-01-12', '2027-01-12T09:00:00Z')).toContain('2027-01-12T19:00:00Z');
	});

	it('takes DEV_NOW from a .env file', () => {
		const cwd = mkdtempSync(join(dir, 'cwd-'));
		writeFileSync(join(cwd, '.env'), 'DEV_NOW=2027-01-12T09:00:00Z\n');
		expect(run('2027-01-12', null, cwd)).toMatchObject({ status: 0 });
		expect(bookings().map((b) => b.createdAt)).toEqual(['2027-01-12T08:57:00Z', '2027-01-12T08:58:00Z', '2027-01-12T08:59:00Z']);
	});

	it('stores the notices of two cold starts and a hot one, at booking and as last told', () => {
		run('2027-01-12', '2027-01-12T09:00:00Z');
		const cold = (earliest: string, latest: string) => JSON.stringify({ heat: 'cold', earliest, latest });
		const rows = sqlite.prepare('select notice_at_booking as a, last_told_notice as t from booking order by id').all() as { a: string; t: string }[];
		expect(rows.map((r) => r.a)).toEqual([
			cold('2027-01-12T12:20:00Z', '2027-01-12T12:30:00Z'),
			cold('2027-01-12T15:20:00Z', '2027-01-12T15:30:00Z'),
			JSON.stringify({ heat: 'hot', earliest: null, latest: null })
		]);
		expect(rows.map((r) => r.t)).toEqual(rows.map((r) => r.a));
	});

	it('notes when no free hot start time is offered at that now, and only then', () => {
		expect(run('2027-01-12', '2027-01-12T09:00:00Z').out).not.toContain('Note:');
		expect(run('2027-01-13', '2027-02-01T09:00:00Z')).toMatchObject({ status: 0, out: expect.stringContaining('offers no free hot start time') });
	});

	it.each([
		['opening too late', 16 * 60, 22 * 60, '14:00–15:30'],
		['closing too early', 10 * 60, 18 * 60, '18:15–19:45']
	])('refuses operating hours a planned booking does not fit (%s), and inserts nothing', (_, open, close, booking) => {
		sqlite.prepare('update setting set open_minute = ?, close_minute = ?').run(open, close);
		const result = run('2027-01-12', '2027-01-12T09:00:00Z');
		expect(result.status).toBe(1);
		expect(result.out).toContain(`${booking} does not fit the operating hours`);
		expect(bookings()).toEqual([]);
		expect(blockCount()).toBe(0);
	});

	it.each([0, 60])('leaves a free hot start time with a changeover of %i minutes', (changeover) => {
		sqlite.prepare('update setting set changeover_min = ?').run(changeover);
		expect(run('2027-01-12', '2027-01-12T09:00:00Z')).toMatchObject({ status: 0 });
		expect(hotStarts('2027-01-12', '2027-01-12T09:00:00Z').length).toBeGreaterThan(0);
	});

	it('books before the first start when DEV_NOW is after the day', () => {
		expect(run('2027-01-12', '2027-02-01T09:00:00Z')).toMatchObject({ status: 0 });
		expectMadeBefore('2027-01-12T13:00:00Z');
	});

	it.each([
		['past', '2021-02-03'],
		['future', '2098-02-03']
	])('without DEV_NOW, books before the real now and before each start (%s day)', (_, date) => {
		const result = run(date);
		expect(result).toMatchObject({ status: 0 });
		expectMadeBefore(new Date(Date.now() + 1000).toISOString());
	});

	it('refuses a DEV_NOW that is not an instant, and inserts nothing', () => {
		const result = run('2027-01-12', 'x');
		expect(result.status).toBe(1);
		expect(result.out).toContain('DEV_NOW must be an ISO 8601 instant');
		expect(result.out).not.toContain('    at ');
		expect(bookings()).toEqual([]);
		expect(blockCount()).toBe(0);
	});
});
