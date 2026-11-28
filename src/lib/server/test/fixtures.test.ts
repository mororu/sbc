// Story 5.6 (A10): the shared test fixtures say what they claim, and app code never uses them.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSeasons, getSettings } from '../db/queries/index.ts';
import { fileDb, memoryDb, removeFileDb } from './db.ts';
import { insertBlockRow, insertBookingRow } from './rows.ts';
import { SEED_SEASONS, SEED_SETTINGS } from './settings.ts';

describe('shared test fixtures', () => {
	it('hold the settings and the season as the migrations seed them', () => {
		const { sqlite, db } = memoryDb();
		try {
			expect(getSettings(db)).toEqual(SEED_SETTINGS);
			expect(getSeasons(db)).toEqual(SEED_SEASONS);
		} finally {
			sqlite.close();
		}
	});

	it('insert rows with unique ids, the given values and the documented defaults', () => {
		const { sqlite } = memoryDb();
		try {
			const a = insertBookingRow(sqlite, { start: '2027-01-12T16:00:00Z' });
			const b = insertBookingRow(sqlite, { start: '2027-01-12T18:00:00Z', name: 'Tom', durationMin: 90, deletedAt: '2027-01-11T09:00:00Z' });
			const block = insertBlockRow(sqlite, '2027-01-13T08:00:00Z', '2027-01-13T09:00:00Z', 'maintenance');
			expect(sqlite.prepare('select * from booking where id = ?').get(a)).toMatchObject({
				start_at: '2027-01-12T16:00:00Z',
				duration_min: 60,
				changeover_min: 15,
				created_at: '2027-01-07T10:00:00Z',
				season_id: 1,
				party_size: 2,
				locale: 'de',
				name: null,
				email: null,
				mobile: null,
				deleted_at: null,
				last_told_notice: null
			});
			expect(sqlite.prepare('select * from booking where id = ?').get(b)).toMatchObject({ name: 'Tom', duration_min: 90, deleted_at: '2027-01-11T09:00:00Z' });
			expect(sqlite.prepare('select * from block where id = ?').get(block)).toMatchObject({ reason: 'maintenance' });
		} finally {
			sqlite.close();
		}
	});

	it('cannot be changed by a test', () => {
		expect(Object.isFrozen(SEED_SETTINGS)).toBe(true);
		expect(Object.isFrozen(SEED_SEASONS) && SEED_SEASONS.every((s) => Object.isFrozen(s))).toBe(true);
	});

	it('leave no temp folder behind when the set-up or the close fails', () => {
		const prefix = `sauna-fixture-leak-${process.pid}-`;
		const left = () => readdirSync(tmpdir()).filter((f) => f.startsWith(prefix));
		expect(() => fileDb(prefix, 'nowhere')).toThrow(/No migrations found/);
		expect(left()).toEqual([]);

		const { dir, sqlite } = fileDb(prefix);
		const failing = { close: () => { throw new Error('close failed'); } } as unknown as typeof sqlite;
		expect(() => removeFileDb({ dir, sqlite: failing })).toThrow('close failed');
		sqlite.close();
		expect(existsSync(dir)).toBe(false);
		expect(left()).toEqual([]);
	});

	const FIXTURE_IMPORT = /['"`][^'"`]*\/test\/(db|rows|settings|env)(\.(ts|js))?['"`]/;

	it.each(["'./test/db.ts'", "'#lib/server/test/rows.js'", '"../test/env"', '`#lib/server/test/settings.ts`'])('are found by the import guard: %s', (specifier) => {
		expect(FIXTURE_IMPORT.test(`import(${specifier})`)).toBe(true);
	});

	it('are imported by tests only', () => {
		const files = (root: string) => readdirSync(root, { recursive: true, encoding: 'utf8' }).map((f) => join(root, f));
		const sources = [...files('src'), ...files('scripts'), 'vite.config.ts', 'drizzle.config.ts'].filter(
			(f) =>
				/\.(ts|js|mjs|svelte)$/.test(f) &&
				!/\.test\.(ts|js)$/.test(f) &&
				!f.startsWith(join('src', 'lib', 'paraglide')) &&
				!f.startsWith(join('src', 'lib', 'server', 'test'))
		);
		expect(sources.length).toBeGreaterThan(100);
		expect(sources).toContain(join('scripts', 'dev-fixtures.ts'));
		expect(sources.filter((f) => FIXTURE_IMPORT.test(readFileSync(f, 'utf8')))).toEqual([]);
	});
});
