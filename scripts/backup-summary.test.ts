// Story 5.3, the restore check's comparison: `backupSummary` and `npm run backup:summary`.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb, openDatabase } from '#lib/server/db/index.ts';
import { applyMigrations } from '#lib/server/db/migrate.ts';
import { guestKey } from '#lib/server/guest-key.ts';
import { backupSummary } from './backup-summary-run.ts';

const SECRET = 'guest-key-secret-of-forty-characters-5-3';
const EMAIL = 'Test.Guest@example.ch';
let dir: string;
let path: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'sauna-summary-'));
	path = join(dir, 'app.sqlite');
	const sqlite = openDatabase(path);
	applyMigrations(createDb(sqlite));
	const season = (sqlite.prepare('select id from season order by id limit 1').get() as { id: number }).id;
	sqlite.prepare(`insert into booking (start_at, duration_min, changeover_min, created_at, season_id, party_size, locale, name, email, mobile, public_id, submit_token)
		values ('2027-01-12T17:00:00Z', 60, 15, '2027-01-10T09:00:00Z', ?, 2, 'de', 'Lena', 'test.guest@example.ch', '+41791234567', 'p1', 't1')`).run(season);
	sqlite.prepare(`insert into analytics_booking (booking_id, season_id, date, hhmm, weekday, iso_week, duration_min, party_size, heat, changeover_min, start_kind, guest_key)
		values (1, ?, '2027-01-12', '18:00', 2, 2, 60, 2, 'hot', 15, 1, ?)`).run(season, guestKey(EMAIL, SECRET));
	sqlite.close();
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

describe('backupSummary', () => {
	it('counts the rows, the deleted bookings, the password and the records of the guest key', () => {
		const lines = backupSummary(path, SECRET, ' test.guest@EXAMPLE.ch ');
		expect(lines).toHaveLength(8);
		expect(lines[2]).toMatch(/^booking: 1 rows \(0 deleted\), content [0-9a-f]{16}$/);
		expect(lines[4]).toMatch(/^analytics_booking: 1 rows, content [0-9a-f]{16}$/);
		expect(lines[6]).toBe('admin password: not set');
		expect(lines[7]).toBe(`guest key of the email: ${guestKey(EMAIL, SECRET).slice(0, 12)}…, in 1 analytics record`);
		expect(lines.join('\n')).not.toContain('example.ch');
	});

	it('tells another secret and changed content apart', () => {
		const before = backupSummary(path, SECRET, EMAIL);
		expect(backupSummary(path, `${SECRET}x`, EMAIL)[7]).toMatch(/in 0 analytics records$/);
		const db = new Database(path);
		db.exec(`update setting set horizon_days = horizon_days + 1`);
		db.close();
		const after = backupSummary(path, SECRET, EMAIL);
		expect(after[1]).not.toBe(before[1]);
		expect(after.filter((l, i) => l !== before[i])).toHaveLength(1);
	});

	it('changes the line of a table when a row other than the first changes', () => {
		const db = new Database(path);
		db.exec(`insert into block (start_at, end_at, reason) values ('2027-01-12T09:00:00Z', '2027-01-12T10:00:00Z', 'cleaning'), ('2027-01-13T09:00:00Z', '2027-01-13T10:00:00Z', 'cleaning')`);
		db.close();
		const before = backupSummary(path, SECRET, null);
		const changed = new Database(path);
		changed.exec(`update block set reason = 'maintenance' where id = (select max(id) from block)`);
		changed.close();
		const after = backupSummary(path, SECRET, null);
		expect(after[3]).toMatch(/^block: 2 rows, content /);
		expect(after[3]).not.toBe(before[3]);
		expect(after.filter((l, i) => l !== before[i])).toHaveLength(1);
	});

	it('leaves the guest key out without an email', () => {
		expect(backupSummary(path, SECRET, null)).toHaveLength(7);
	});
});

describe('npm run backup:summary', { timeout: 20_000 }, () => {
	const env = () => ({ ...process.env, NODE_ENV: 'development', DATABASE_PATH: path, GUEST_KEY_SECRET: SECRET });
	const cli = (input: string, args = ['--guest-key']) =>
		spawnSync(process.execPath, ['scripts/backup-summary.ts', ...args], {
			input,
			encoding: 'utf8',
			env: env()
		});

	it('reads the email from stdin with --guest-key and prints the summary', () => {
		const result = cli(`${EMAIL}\n`);
		expect(result.status).toBe(0);
		expect(result.stdout.split('\n')).toEqual([...backupSummary(path, SECRET, EMAIL), '']);
	});

	it.each([
		['two lines', `${EMAIL}\nother@example.ch\n`],
		['nothing', '']
	])('refuses %s on stdin with --guest-key', (_label, input) => {
		const result = cli(input);
		expect(result.status).toBe(1);
		expect(result.stdout).toBe('');
		expect(result.stderr).toBe('--guest-key needs exactly one email on stdin, on one line.\n');
	});

	it('refuses another argument', () => {
		expect(cli('', ['--email']).stderr).toContain('The only option is --guest-key');
	});

	it('does not read stdin without --guest-key, so an open stdin does not hold it up', async () => {
		const child = spawn(process.execPath, ['scripts/backup-summary.ts'], { env: env() });
		let out = '';
		child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
		// stdin stays open, as with `docker compose exec -T` at a terminal.
		const code = await new Promise<number | null>((done) => child.on('close', done));
		child.stdin.end();
		expect(code).toBe(0);
		expect(out.split('\n')).toEqual([...backupSummary(path, SECRET, null), '']);
	});

	it('fails with one line for a database that is not there, creating nothing', () => {
		rmSync(path);
		const result = spawnSync(process.execPath, ['scripts/backup-summary.ts'], { encoding: 'utf8', env: env() });
		expect(result.status).toBe(1);
		expect(result.stderr.split('\n')).toHaveLength(2);
		expect(result.stderr).toContain('The summary could not be made');
	});
});
