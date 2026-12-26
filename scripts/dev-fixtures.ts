// Development only: inserts sample bookings and blocks for one day, for trying the calendar by hand.
//   npm run db:fixtures              → the first day of the first season
//   npm run db:fixtures -- 2027-01-12
// "Now" is DEV_NOW when it is set (as in the app), so the bookings are made before it and before
// their starts. The time after the 17:00 pair stays free, so with the seeded hours, changeover and
// hourly start times the day offers a hot start time (20:00), if the day is bookable and not over at
// that now; a note says when it offers none.
// Operating hours too short for the planned bookings stop the script before it writes anything.
// Writes directly to the dev database (not through commands): it is a test-data tool, never app code.
// Wall-clock to instant conversion goes through src/lib/time like everywhere else, and each booking's
// notice (stored as notice at booking and last-told notice) comes from src/lib/domain.
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import Database from 'better-sqlite3';
import { bookingEnd, bookingNotice, offeredStartTimes, serializeNotice, type Block, type Booking } from '#lib/domain/index.ts';
import { createDb } from '#lib/server/db/index.ts';
import { getDayData } from '#lib/server/db/queries/index.ts';
import { parseEnv } from '#lib/server/env-parse.ts';
import { addMinutes, compareInstants, formatTime, isValidDate, toInstant } from '#lib/time/index.ts';

function fail(message: string): never {
	console.error(message);
	process.exit(1);
}

if (process.env.NODE_ENV === 'production') fail('db:fixtures refuses to run with NODE_ENV=production.');
if (existsSync('.env')) process.loadEnvFile('.env');

/** DEV_NOW, parsed by the app's own env parser (the other values only satisfy it), or the real time. */
function readNow(): string {
	try {
		const { devNow } = parseEnv({ DATABASE_PATH: '-', GUEST_KEY_SECRET: '-', DEV_NOW: process.env.DEV_NOW }, 'development');
		return devNow ?? Temporal.Now.instant().toString({ smallestUnit: 'second' });
	} catch (error) {
		fail((error as Error).message);
	}
}
const now = readNow();

const path = process.env.DATABASE_PATH;
if (!path || !existsSync(path)) {
	fail(`No database at ${path ?? '(DATABASE_PATH unset)'}. Start the app once (npm run dev) to create it.`);
}

const db = new Database(path);
const first = db.prepare('select start_date from season order by start_date limit 1').get() as
	| { start_date: string }
	| undefined;
if (!first) fail('No season row. Did the migrations run?');

const date = process.argv[2] ?? first.start_date;
if (!isValidDate(date)) fail(`Not a date: ${date} (expected yyyy-mm-dd).`);

const season = db
	.prepare('select id from season where start_date <= ? and ? <= end_date')
	.get(date, date) as { id: number } | undefined;
if (!season) fail(`${date} is not in any season, so the calendar would never show it.`);

const setting = db
	.prepare('select changeover_min, preheat_min_min, preheat_max_min, open_minute, close_minute, slot_interval_min from setting where id = 1')
	.get() as {
	changeover_min: number;
	preheat_min_min: number;
	preheat_max_min: number;
	open_minute: number;
	close_minute: number;
	slot_interval_min: number;
};

const dayStart = toInstant(date, 0);
const dayEnd = toInstant(date, 24 * 60);
const existing = db
	.prepare(
		`select (select count(*) from booking where deleted_at is null and start_at >= ? and start_at < ?)
		      + (select count(*) from block where start_at >= ? and start_at < ?) as n`
	)
	.get(dayStart, dayEnd, dayStart, dayEnd) as { n: number };
if (existing.n > 0) fail(`${date} already has bookings or blocks; not adding overlapping fixtures.`);

const at = (hhmm: string) => {
	const [h, m] = hhmm.split(':').map(Number);
	return toInstant(date, h * 60 + m);
};
const changeover = setting.changeover_min;

const insertBookingRow = db.prepare(
	`insert into booking (start_at, duration_min, changeover_min, created_at, season_id,
	   locale, name, email, mobile, street, postal_code, city, public_id, submit_token, notice_at_booking, last_told_notice)
	 values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
);
const insertBlock = db.prepare('insert into block (start_at, end_at, reason) values (?, ?, ?)');
/** Public id and submit token as the app makes them: 128 random bits, base64url. */
const randomId = () => randomBytes(16).toString('base64url');

// A cleaning block at midday, a lone cold start at 14:00 and a hot pair (17:00, then one changeover
// after 18:00). The second one runs just long enough that the start one changeover after it lies on
// the start-time grid (seeded: 90 minutes, 19:45 + 15 = 20:00), so the free evening offers a hot
// start time. (Written directly: the app itself offers 18:15 only on a 15-minute grid.)
function pairDuration(): number {
	const onGrid = (d: number) => (18 * 60 + 2 * changeover + d - setting.open_minute) % setting.slot_interval_min === 0;
	return [60, 90, 120].find(onGrid) ?? 60;
}
const blocks: Block[] = [{ start: at('12:00'), end: at('13:00') }];
const planned = [
	{ start: at('14:00'), durationMin: 90 },
	{ start: at('17:00'), durationMin: 60 },
	{ start: toInstant(date, 18 * 60 + changeover), durationMin: pairDuration() }
];
// Booked one minute apart, in list order, so their order is real: the last one a minute before now,
// or before the first start when that is earlier.
const firstStart = planned[0].start;
const madeBefore = compareInstants(now, firstStart) < 0 ? now : firstStart;
const bookings: Booking[] = planned.map((booking, index) => ({
	...booking,
	id: index + 1,
	changeoverMin: changeover,
	createdAt: addMinutes(madeBefore, index - planned.length)
}));
const open = toInstant(date, setting.open_minute);
const close = toInstant(date, setting.close_minute);
for (const booking of bookings) {
	if (compareInstants(booking.start, open) >= 0 && compareInstants(bookingEnd(booking), close) <= 0) continue;
	fail(
		`The fixture booking ${formatTime(booking.start)}–${formatTime(bookingEnd(booking))} does not fit the operating hours ` +
			`${formatTime(open)}–${formatTime(close)}; nothing was inserted. Change the hours (e.g. 10:00–22:00) first.`
	);
}
const preheat = { minMin: setting.preheat_min_min, maxMin: setting.preheat_max_min };

db.transaction(() => {
	for (const block of blocks) insertBlock.run(block.start, block.end, 'cleaning');
	for (const [index, booking] of bookings.entries()) {
		const guest = index + 1;
		// The notice as it stood when the booking was made: only the bookings made before it count.
		const notice = serializeNotice(bookingNotice(booking, bookings.slice(0, index), blocks, preheat));
		insertBookingRow.run(
			booking.start,
			booking.durationMin,
			booking.changeoverMin,
			booking.createdAt,
			season.id,
			'de',
			`Testgast ${guest}`,
			`testgast${guest}@example.ch`,
			// +41 79 and seven digits: a valid Swiss mobile for any guest count up to 9 999 999.
			`+4179${String(guest).padStart(7, '0')}`,
			`Seestrasse ${guest}`,
			'6204',
			'Sempach',
			randomId(),
			randomId(),
			notice,
			notice
		);
	}
})();

console.log(`Inserted 3 bookings and 1 block on ${date} into ${path}.`);
const offered = offeredStartTimes({ date, ...getDayData(date, createDb(db)), now });
if (!offered.some((o) => o.heat === 'hot')) {
	console.log(`Note: at ${now} this day offers no free hot start time (DEV_NOW sets another now).`);
}
