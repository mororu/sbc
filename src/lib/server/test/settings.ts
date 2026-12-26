// Test only (Story 5.6): the calendar settings and the season as the migrations seed them
// (fixtures.test.ts checks them against a migrated database).
import type { Season, Settings } from '#lib/domain/index.ts';

export const SEED_SETTINGS: Settings = Object.freeze({
	changeoverMin: 15,
	openMinute: 600,
	closeMinute: 1320,
	horizonDays: 180,
	durations: [60, 120, 180],
	prices: { 60: 35, 120: 65, 180: 90 },
	slotIntervalMin: 60,
	preheatMinMin: 30,
	preheatMaxMin: 40,
	heatNotices: false
});

/** Frozen, though typed as the core takes it: a test that changed it would change every test after it. */
export const SEED_SEASONS = Object.freeze([Object.freeze({ startDate: '2027-01-09', endDate: '2027-04-30' })]) as Season[];

/**
 * The settings most scenario tests were written against: the seed before the operator adjustments
 * of 2026-12 (horizon 14 days, a start time every 30 minutes, the five durations 60 to 180 in steps
 * of 30) and the heat notices on. Tests of the grid, the durations and the horizon themselves use `SEED_SETTINGS`.
 */
export const SCENARIO_SETTINGS: Settings = Object.freeze({
	...SEED_SETTINGS,
	horizonDays: 14,
	durations: [60, 90, 120, 150, 180],
	slotIntervalMin: 30,
	heatNotices: true
});

/**
 * Writes the `SCENARIO_SETTINGS` offer, horizon and heat notices into a migrated database. The heat scenarios
 * pass `slotIntervalMin: 15`, so a start one changeover (15 min) after a booking ends is offered.
 */
export function useScenarioSettings(
	sqlite: { prepare(sql: string): { run(...values: unknown[]): unknown } },
	{ slotIntervalMin = SCENARIO_SETTINGS.slotIntervalMin }: { slotIntervalMin?: number } = {}
): void {
	sqlite
		.prepare("update setting set durations = '60,90,120,150,180', slot_interval_min = ?, horizon_days = 14, heat_notices = 1 where id = 1")
		.run(slotIntervalMin);
}

/** Switches the heat notices on in a migrated database (the seed has them off); nothing else changes. */
export function heatNoticesOn(sqlite: { exec(sql: string): unknown }): void {
	sqlite.exec('update setting set heat_notices = 1 where id = 1');
}
