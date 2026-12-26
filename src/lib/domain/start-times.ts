// Start times (PRD §4 Glossary, FR-2, FR-4, FR-8, FR-19; AD-1, AD-8).
// Pure: every input, including `now`, is a parameter. The calendar and the book command both call
// `offeredStartTimes`, so the calendar never offers a time the command would refuse.
import {
	addDays,
	addMinutes,
	compareDates,
	compareInstants,
	isValidDate,
	lastBookableDay,
	localDate,
	toInstant,
	today,
	type Instant,
	type LocalDate
} from '#lib/time/index.ts';
import { bookingEnd, live, type Block, type Booking, type HeatState, type Prices, type Settings } from './heat.ts';
import { freeNotice, type Notice } from './notice.ts';

// The shared types and heat state live in heat.ts, so notice.ts can use them without a cycle.
export {
	bookingEnd,
	bookingHeat,
	freeHeat,
	type Block,
	type Booking,
	type HeatState,
	type Prices,
	type Settings
} from './heat.ts';

/** The durations an admin may offer (Settings `durations` is a subset): every half hour from 30 to 240 minutes. */
export const DURATION_OPTIONS = [30, 60, 90, 120, 150, 180, 210, 240] as const;
/** A booking duration in minutes: one of `DURATION_OPTIONS`. */
export type Duration = number;
export type Season = { startDate: LocalDate; endDate: LocalDate };

export type StartTimeKind = 1 | 2 | 3;

export type OfferedStartTime = {
	start: Instant;
	kinds: StartTimeKind[];
	durations: Duration[];
	heat: HeatState;
	/** The canonical notice (AD-24), shared by the calendar and the book command. */
	notice: Notice;
};

/** True if `date` lies in a season and between today and the end of the booking horizon. */
export function isBookableDay(
	date: LocalDate,
	seasons: Season[],
	settings: Settings,
	now: Instant
): boolean {
	if (!isValidDate(date)) return false;
	if (compareDates(date, today(now)) < 0) return false;
	if (compareDates(date, lastBookableDay(now, settings.horizonDays)) > 0) return false;
	return seasons.some(
		(s) => compareDates(s.startDate, date) <= 0 && compareDates(date, s.endDate) <= 0
	);
}

/**
 * The window of bookings and blocks that can affect a day's start times: [day−1 00:00, day+2 00:00)
 * local time. The neighbours matter because a booking or block can reach across midnight: a booking
 * late on the day before still needs its changeover and heats the first start, and one early on the
 * day after limits how long the last start may run. Every reader of a day's items uses this window.
 */
export function dayItemsWindow(date: LocalDate): { from: Instant; to: Instant } {
	return { from: toInstant(addDays(date, -1), 0), to: toInstant(addDays(date, 2), 0) };
}

/** True if a new booking [start, end) keeps one current changeover to every booking and overlaps no block. */
function fits(
	start: Instant,
	end: Instant,
	bookings: Booking[],
	blocks: Block[],
	changeoverMin: number
): boolean {
	for (const booking of bookings) {
		const clearBefore = compareInstants(addMinutes(end, changeoverMin), booking.start) <= 0;
		const clearAfter = compareInstants(start, addMinutes(bookingEnd(booking), changeoverMin)) >= 0;
		if (!clearBefore && !clearAfter) return false;
	}
	for (const block of blocks) {
		const clear =
			compareInstants(end, block.start) <= 0 || compareInstants(start, block.end) >= 0;
		if (!clear) return false;
	}
	return true;
}

/**
 * `bookings` and `blocks` must include everything that can touch the day: at least those of the day
 * before, the day itself and the day after (a booking ending near midnight still needs a changeover).
 *
 * Every start time a guest may book on `date`, in time order, each with the durations that fit and
 * its heat state and notice. Start times lie on the grid: the opening time and every
 * `slotIntervalMin` after it, before closing. Each is kind 1; one that also starts exactly the current
 * changeover after a booking ends is kind 2 as well (analytics). Durations are the configured
 * `settings.durations` that end by closing time and keep a changeover to every booking.
 */
export function offeredStartTimes(input: {
	date: LocalDate;
	bookings: Booking[];
	blocks: Block[];
	settings: Settings;
	seasons: Season[];
	now: Instant;
}): OfferedStartTime[] {
	const { date, blocks, settings, seasons, now } = input;
	if (!isBookableDay(date, seasons, settings, now)) return [];

	const bookings = live(input.bookings);
	const changeover = settings.changeoverMin;
	const close = toInstant(date, settings.closeMinute);
	const follows = new Set(bookings.map((b) => addMinutes(bookingEnd(b), changeover)));

	const offered: OfferedStartTime[] = [];
	const seen = new Set<Instant>();
	for (let m = settings.openMinute; m < settings.closeMinute; m += settings.slotIntervalMin) {
		const start = toInstant(date, m);
		// A time in the spring gap resolves to another clock time, which may repeat a grid time.
		if (seen.has(start) || localDate(start) !== date) continue;
		seen.add(start);
		if (compareInstants(start, now) <= 0) continue;

		const durations = settings.durations.filter((d) => {
			const end = addMinutes(start, d);
			return compareInstants(end, close) <= 0 && fits(start, end, bookings, blocks, changeover);
		});
		if (durations.length === 0) continue;

		const notice = freeNotice(start, bookings, blocks, settings);
		offered.push({
			start,
			kinds: follows.has(start) ? [1, 2] : [1],
			durations,
			heat: notice.heat,
			notice
		});
	}
	return offered.sort((a, b) => compareInstants(a.start, b.start));
}

/** The stored durations ("60,120,180") as minutes, ascending; anything not in `DURATION_OPTIONS` is dropped. */
export function parseDurations(stored: string): number[] {
	const minutes = new Set(stored.split(',').map((part) => Number(part.trim())));
	return DURATION_OPTIONS.filter((d) => minutes.has(d));
}

/** Durations as stored: ascending, comma separated. */
export function formatDurations(durations: readonly number[]): string {
	return [...new Set(durations)].sort((a, b) => a - b).join(',');
}

/** The stored prices ("60:35,120:65") by duration; anything but a whole price for a `DURATION_OPTIONS` duration is dropped. */
export function parsePrices(stored: string): Prices {
	const prices: Partial<Record<number, number>> = {};
	for (const part of stored.split(',')) {
		const match = /^(\d+):(\d+)$/.exec(part.trim());
		if (match && (DURATION_OPTIONS as readonly number[]).includes(Number(match[1]))) prices[Number(match[1])] = Number(match[2]);
	}
	return prices;
}

/** Prices as stored: by ascending duration, comma separated. */
export function formatPrices(prices: Prices): string {
	return DURATION_OPTIONS.filter((d) => prices[d] !== undefined)
		.map((d) => `${d}:${prices[d]}`)
		.join(',');
}
