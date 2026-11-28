// Test only (Story 5.6): the calendar settings and the season as the migrations seed them
// (fixtures.test.ts checks them against a migrated database).
import type { Season, Settings } from '#lib/domain/index.ts';

export const SEED_SETTINGS: Settings = Object.freeze({
	changeoverMin: 15,
	openMinute: 600,
	closeMinute: 1320,
	horizonDays: 14,
	preheatMinMin: 30,
	preheatMaxMin: 40
});

/** Frozen, though typed as the core takes it: a test that changed it would change every test after it. */
export const SEED_SEASONS = Object.freeze([Object.freeze({ startDate: '2027-01-09', endDate: '2027-04-30' })]) as Season[];
