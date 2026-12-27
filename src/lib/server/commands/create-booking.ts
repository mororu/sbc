// createBooking (FR-5, FR-6; AD-2, AD-3): one BEGIN IMMEDIATE transaction. It reads bookings,
// blocks, settings and seasons fresh inside the write lock and accepts only a start and duration
// that `offeredStartTimes` offers, so of two conflicting submits exactly one wins. Idempotent by
// submit token. Returns a result; never throws for an expected outcome.
// The booking's notice (AD-24) is the offer's notice, computed in the same transaction. It is stored
// as both the notice at booking (never updated after this insert) and the last-told notice, and
// compared with the notice the form displayed, so the confirmation can say it just changed. While the
// heat notices are off the guest is told none, so none is stored and nothing counts as changed.
// The confirmation email (Story 2.1) is one outbox row, due now, inserted in the same transaction.
// So is the keybox email (Story 2.2), due at the keybox cutoff, or now when booked past it.
// A new booking can change the notice of the one booking right after it (Story 2.3): the heat-change
// helper upserts that booking's heat-change row in the same transaction.
// The booking limits (src/lib/domain/booking-limit.ts) are checked last, so a taken time still says so:
// per guest and for all from the database, per client network from memory (a restart resets it).
import {
	affectedBooking,
	bookingLimit,
	BOOKING_WINDOW_MIN,
	DURATION_OPTIONS,
	keyboxDueAt,
	noticeEquals,
	offeredStartTimes,
	parseNotice,
	serializeNotice,
	withinBookingWindow,
	type BookingLimit,
	type Notice
} from '#lib/domain/index.ts';
import { hasNoControlCharacters, normaliseMobile, validateContactField } from '#lib/schemas/index.ts';
import {
	addMinutes,
	isValidInstant,
	localDate,
	compareInstants,
	type Instant,
	type Locale
} from '#lib/time/index.ts';
import { clientNetwork } from '../client-network.ts';
import { now as clockNow } from '../clock.ts';
import { getDb, type Db } from '../db/index.ts';
import { bookingByToken, countBookingsSince, countUpcomingOfGuest, getDayData, seasonIdFor } from '../db/queries/index.ts';
import { booking, LOCALES, outbox } from '../db/schema.ts';
import { isRandomId, randomId } from '../ids.ts';
import { enqueueHeatChanges } from './heat-change.ts';

export type CreateBookingInput = {
	start: Instant;
	durationMin: number;
	/** Contact data as the booking schema outputs it: trimmed, mobile in E.164; `name` from `fullName`. */
	name: string;
	street: string;
	postalCode: string;
	city: string;
	email: string;
	mobile: string;
	/** The language active at submit. */
	locale: Locale;
	submitToken: string;
	/** The notice the form displayed (its hidden notice token, parsed). */
	displayedNotice: Notice;
	/** The client address, for the limit per network; without it that limit does not apply. */
	address?: string;
};

export type CreateBookingResult =
	/**
	 * `changed`: the stored notice differs from the displayed one. A resubmit compares the stored
	 * notice at booking with the resubmitted displayed notice (false when none is stored).
	 */
	| { ok: true; publicId: string; changed: boolean }
	| { ok: false; code: 'conflict' | 'past' | 'invalid' }
	| { ok: false; code: 'rate_limited'; limit: BookingLimit };

/** When each client network made its bookings within the last hour. In memory: one app instance. */
const madeBy = new Map<string, Instant[]>();

/** Tests only: forget every network's bookings. */
export function resetBookingLimits(): void {
	madeBy.clear();
}

/** Drops what no longer counts; at most `ALL_BOOKINGS_MAX` bookings an hour keep the map small. */
function pruneMadeBy(now: Instant): void {
	for (const [network, made] of madeBy) {
		const recent = withinBookingWindow(made, now);
		if (recent.length > 0) madeBy.set(network, recent);
		else madeBy.delete(network);
	}
}

/**
 * True for SQLite's lock-wait timeout (SQLITE_BUSY and its extended codes): another writer held
 * the lock past the busy timeout. Nothing was written; the caller may say so and let the guest retry.
 */
export function isLockTimeout(error: unknown): boolean {
	const code = (error as { code?: unknown } | null)?.code;
	return typeof code === 'string' && code.startsWith('SQLITE_BUSY');
}

/** True for a notice that survives its own canonical round trip. */
function validNotice(notice: Notice): boolean {
	try {
		return noticeEquals(parseNotice(serializeNotice(notice)), notice);
	} catch {
		return false;
	}
}

/** True when a stored notice at booking differs from `displayed`. No (or no valid) stored notice: false. */
function storedDiffers(stored: string | null, displayed: Notice): boolean {
	if (stored === null) return false;
	try {
		return !noticeEquals(parseNotice(stored), displayed);
	} catch {
		return false;
	}
}

/** True when the input is well-formed: the shape the booking schema produces. Crafted input fails. */
function wellFormed(input: CreateBookingInput): boolean {
	return (
		validNotice(input.displayedNotice) &&
		isValidInstant(input.start) &&
		(DURATION_OPTIONS as readonly number[]).includes(input.durationMin) &&
		(LOCALES as readonly string[]).includes(input.locale) &&
		isRandomId(input.submitToken) &&
		input.name !== '' &&
		hasNoControlCharacters(input.name) &&
		input.name === input.name.trim() &&
		(['street', 'postalCode', 'city'] as const).every(
			(field) => validateContactField(field, input[field]) === null && input[field] === input[field].trim()
		) &&
		validateContactField('email', input.email) === null &&
		input.email === input.email.trim() &&
		normaliseMobile(input.mobile) === input.mobile
	);
}

export function createBooking(
	input: CreateBookingInput,
	options: { now?: Instant; db?: Db } = {}
): CreateBookingResult {
	const db = options.db ?? getDb();
	const now = options.now ?? clockNow();
	if (!wellFormed(input)) return { ok: false, code: 'invalid' };
	const network = input.address ? clientNetwork(input.address) : null;
	pruneMadeBy(now);
	let inserted = false;

	const run = db.$client.transaction((): CreateBookingResult => {
		// A resubmit (double tap, retry after a lost response) returns the booking it already made,
		// unless an admin has deleted it since: then it is gone, and the token never books again.
		const existing = bookingByToken(input.submitToken, db);
		if (existing) {
			if (existing.deleted) return { ok: false, code: 'conflict' };
			return {
				ok: true,
				publicId: existing.publicId,
				changed: storedDiffers(existing.noticeAtBooking, input.displayedNotice)
			};
		}

		if (compareInstants(input.start, now) <= 0) return { ok: false, code: 'past' };

		const date = localDate(input.start);
		const { settings, seasons, bookings, blocks } = getDayData(date, db);
		const offer = offeredStartTimes({ date, bookings, blocks, settings, seasons, now }).find(
			(o) => o.start === input.start
		);
		if (!offer || !offer.durations.includes(input.durationMin)) {
			return { ok: false, code: 'conflict' };
		}
		const seasonId = seasonIdFor(date, db);
		if (seasonId === null) return { ok: false, code: 'conflict' };

		const limit = bookingLimit({
			guest: countUpcomingOfGuest(input, now, db),
			network: network === null ? 0 : (madeBy.get(network)?.length ?? 0),
			all: countBookingsSince(addMinutes(now, -BOOKING_WINDOW_MIN), db)
		});
		if (limit) return { ok: false, code: 'rate_limited', limit };

		const publicId = randomId();
		const notice = settings.heatNotices ? serializeNotice(offer.notice) : null;
		const row = db
			.insert(booking)
			.values({
				startAt: input.start,
				durationMin: input.durationMin,
				changeoverMin: settings.changeoverMin,
				createdAt: now,
				seasonId,
				locale: input.locale,
				name: input.name,
				email: input.email,
				mobile: input.mobile,
				street: input.street,
				postalCode: input.postalCode,
				city: input.city,
				publicId,
				submitToken: input.submitToken,
				noticeAtBooking: notice,
				lastToldNotice: notice
			})
			.returning({ id: booking.id })
			.get();
		db.insert(outbox)
			.values([
				{ bookingId: row.id, kind: 'confirmation', state: 'pending', dueAt: now },
				{ bookingId: row.id, kind: 'keybox', state: 'pending', dueAt: keyboxDueAt(input.start, now) }
			])
			.run();
		// `bookings` was read before the insert, so the new booking is never its own affected booking.
		// It covers the whole affected window even across midnight: `getDayData` reads the items of
		// day −1 to day +2, and the window ends at most changeover + pre-heat max (≤ 150 min) after
		// the booking's end, so a late booking's affected booking early next morning is in the list.
		const end = addMinutes(input.start, input.durationMin);
		const affected = affectedBooking({ end, bookingId: row.id }, bookings, settings);
		if (affected) enqueueHeatChanges([affected.id], { now, db });
		inserted = true;
		return { ok: true, publicId, changed: notice !== null && !noticeEquals(offer.notice, input.displayedNotice) };
	});
	const result = run.immediate();
	// Counted only once it is committed; a resubmit made nothing new.
	if (inserted && network !== null) madeBy.set(network, [...(madeBy.get(network) ?? []), now]);
	return result;
}
