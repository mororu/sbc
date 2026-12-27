// Booking limits against scripted mass bookings (security audit of 2026-12-27): per client network and
// for the whole installation within an hour, and per guest over the upcoming bookings. No captcha (UX).
// Pure: the counts and `now` are parameters; the booking command does the counting.
import { addMinutes, compareInstants, type Instant } from '#lib/time/index.ts';

/** The window of the two hourly limits, in minutes. */
export const BOOKING_WINDOW_MIN = 60;
/** Bookings one client network may make within the window. Mobile guests share addresses, so not too few. */
export const NETWORK_BOOKINGS_MAX = 10;
/** Bookings the whole installation takes within the window: what a script with many addresses can do at most. */
export const ALL_BOOKINGS_MAX = 60;
/** Upcoming bookings one guest (same email or same mobile) may have at a time. */
export const GUEST_BOOKINGS_MAX = 5;

/** Within this many hours, at least `ALL_BOOKINGS_MAX` bookings make the admin home ask for a look. */
export const BOOKING_RUSH_HOURS = 24;

/** `guest`: this guest has enough upcoming bookings; `busy`: too many bookings right now, try later. */
export type BookingLimit = 'guest' | 'busy';

/** The instants of `made` that still count at `now`. */
export function withinBookingWindow(made: readonly Instant[], now: Instant): Instant[] {
	const from = addMinutes(now, -BOOKING_WINDOW_MIN);
	return made.filter((at) => compareInstants(at, from) > 0);
}

/** The limit a further booking would break, or null when it may be made. */
export function bookingLimit(counts: { guest: number; network: number; all: number }): BookingLimit | null {
	if (counts.guest >= GUEST_BOOKINGS_MAX) return 'guest';
	return counts.network >= NETWORK_BOOKINGS_MAX || counts.all >= ALL_BOOKINGS_MAX ? 'busy' : null;
}
