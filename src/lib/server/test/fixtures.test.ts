// Story 5.6 (A10): the shared test fixtures say what they claim, and app code never uses them.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSeasons, getSettings } from '../db/queries/index.ts';
import { memoryDb } from './db.ts';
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

	it('are imported by tests only', () => {
		const sources = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(
			(f) => /\.(ts|js|svelte)$/.test(f) && !/\.test\.ts$/.test(f) && !f.startsWith('lib/paraglide/') && !f.startsWith('lib/server/test/')
		);
		expect(sources.length).toBeGreaterThan(100);
		const users = sources.filter((f) => /['"][^'"]*\/test\/(db|rows|settings|env)(\.ts)?['"]/.test(readFileSync(join('src', f), 'utf8')));
		expect(users).toEqual([]);
	});
});
