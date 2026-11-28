// Retention of contact data (FR-28; AD-25; Story 4.2). Pure: every input is a parameter.
import { addDays, compareDates, localDate, today, type Instant, type LocalDate } from '#lib/time/index.ts';

/** Contact data is kept this many days after the season's end (or a later booking's day). */
export const RETENTION_DAYS = 30;

/**
 * The Zurich date from which a booking's contact data is purged: 30 days after the later of its
 * season's current end and the booking's own day (a season shortened later leaves bookings behind it).
 */
export function purgeDate(start: Instant, seasonEnd: LocalDate): LocalDate {
	const day = localDate(start);
	return addDays(compareDates(day, seasonEnd) > 0 ? day : seasonEnd, RETENTION_DAYS);
}

/** True once the purge date has come (from its local midnight on). */
export function isPurgeDue(start: Instant, seasonEnd: LocalDate, now: Instant): boolean {
	return compareDates(today(now), purgeDate(start, seasonEnd)) >= 0;
}
