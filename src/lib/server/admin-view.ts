// Admin view models: the nav badge counts and the admin home's worker warning (Story 3.1), the
// home's next bookings and flags (Story 3.2), its reply reminders (Story 3.4), its call list
// (Story 3.6; the same derivation as the nav badge, so both agree), and the launch readiness items
// and failing-job warnings (Story 5.5). Text is rendered
// here on the server (src/lib/time never reaches the client); the counts carry no guest data.
import { ALL_BOOKINGS_MAX, BOOKING_RUSH_HOURS, deriveCallList, jobHealth, workerHealth, type Heartbeat, type ReadinessItem } from '#lib/domain/index.ts';
import type { ResolvedPathname } from '$app/types';
import { adminBookingHref } from '#lib/admin-nav.ts';
import { m } from '#lib/paraglide/messages.js';
import {
	addDays,
	addMinutes,
	compareInstants,
	formatDateShort,
	formatTime,
	localDate,
	toInstant,
	today,
	type Instant,
	type LocalDate,
	type Locale
} from '#lib/time/index.ts';
import { buildAdminRow, isFlagged, loadAdminRowContext, type AdminRow, type AdminRowContext } from './admin-day-view.ts';
import { loadCalls, type CallsView } from './call-view.ts';
import { now as clockNow } from './clock.ts';
import { loadReplies, type RepliesView } from './reply-view.ts';
import {
	countBookingsSince,
	countReplyReminders,
	getAdminBookings,
	getCallFeed,
	getFutureFlagCandidates,
	getHeartbeat,
	getJobHealth,
	type AdminBooking,
	type FlagCandidate,
	type Job
} from './db/queries/index.ts';
import { loadReadiness, settingsCardHref } from './readiness.ts';
import { displayName } from './display-name.ts';

/** The two nav badges (UX-DR53): never summed, 0 when empty. */
export type NavCounts = { calls: number; replies: number };

/** The call-list entries (`deriveCallList`, AD-21) and the open reply reminders at `now`. */
export function loadNavCounts(now: Instant = clockNow()): NavCounts {
	return { calls: deriveCallList(getCallFeed(now), now).length, replies: countReplyReminders() };
}

/** "09:55" on the day of `now` (Zurich), else "Mo 11. Januar, 09:55". */
function clockText(at: Instant, now: Instant, locale: Locale): string {
	const date = localDate(at);
	return date === today(now) ? formatTime(at) : `${formatDateShort(date, locale)}, ${formatTime(at)}`;
}

/**
 * The admin home's warning (AD-5), or null while the worker is healthy:
 * - no heartbeat yet: the worker has never run ("Der Versand läuft nicht.");
 * - stale: since the last tick ("Der Versand läuft seit 09:55 nicht.");
 * - failing: the worker ticks, but sends fail since `failing_since`.
 */
export function workerWarning(heartbeat: Heartbeat | null, now: Instant, locale: Locale): string | null {
	const health = workerHealth(heartbeat, now);
	if (health === 'ok') return null;
	if (!heartbeat) return m.admin_worker_not_running({}, { locale });
	if (health === 'stale') return m.admin_worker_stale({ time: clockText(heartbeat.beatAt, now, locale) }, { locale });
	return m.admin_worker_failing({ time: clockText(heartbeat.failingSince ?? heartbeat.beatAt, now, locale) }, { locale });
}

/** The launch readiness message (Story 5.5): the heading and one line per open item. */
export type ReadinessView = { heading: string; items: { text: string; href: string | null }[] };

/** One line for a readiness item: no value, only what to fix (UX copy list #37). */
function readinessText(item: ReadinessItem, locale: Locale): string {
	const o = { locale };
	switch (item.code) {
		case 'keybox_code_missing':
			return m.admin_ready_keybox_code({}, o);
		case 'lock_code_missing':
			return m.admin_ready_lock_code({}, o);
		case 'instructions_missing':
			return m.admin_ready_instructions_missing({ lang: item.locale.toUpperCase() }, o);
		case 'instructions_placeholder':
			return m.admin_ready_instructions_placeholder({ lang: item.locale.toUpperCase() }, o);
		case 'contact_missing':
			return m.admin_ready_contact_missing({}, o);
		case 'contact_placeholder':
			return m.admin_ready_contact_placeholder({}, o);
		case 'season_unconfirmed':
			return m.admin_ready_season({}, o);
		case 'hours_unconfirmed':
			return m.admin_ready_hours({}, o);
		case 'password_missing':
			return m.admin_ready_password({}, o);
		case 'env_missing':
			return m.admin_ready_env_missing({ name: item.target.name }, o);
		case 'env_dev_value':
			return m.admin_ready_env_dev_value({ name: item.target.name }, o);
		case 'env_invalid':
			return m.admin_ready_env_invalid({ name: item.target.name }, o);
		case 'env_not_allowed':
			return m.admin_ready_env_not_allowed({ name: item.target.name }, o);
	}
}

/**
 * Pure: the admin home's readiness message, or null when the check is clean. A settings item links
 * to its card; env, text and password items name what to change instead.
 */
export function readinessView(items: ReadinessItem[], locale: Locale): ReadinessView | null {
	if (items.length === 0) return null;
	return {
		heading: m.admin_ready_heading({}, { locale }),
		items: items.map((item) => ({
			text: readinessText(item, locale),
			href: item.target.kind === 'card' ? settingsCardHref(item.target.card) : null
		}))
	};
}

/**
 * Pure: one warning per job that has failed for 15 minutes (`jobHealth`), snapshot first, with the
 * time of its first failure and what that means. Never the error, never guest data.
 */
export function jobWarnings(health: Record<Job, Instant | null>, now: Instant, locale: Locale): string[] {
	const text = { analytics: m.admin_job_analytics_failing, purge: m.admin_job_purge_failing };
	return (['analytics', 'purge'] as const).flatMap((job) => {
		const since = health[job];
		if (since === null || jobHealth(since, now) === 'ok') return [];
		return [text[job]({ time: clockText(since, now, locale) }, { locale })];
	});
}

/** Asks for a look once a day brought as many bookings as the hourly limit for all lets through, or null. */
export function rushWarning(count: number, locale: Locale): string | null {
	return count >= ALL_BOOKINGS_MAX ? m.admin_booking_rush({ count }, { locale }) : null;
}

/** One day group of "Nächste Buchungen": "Heute · Di 12. Januar" (an `h3`), its rows or the empty line. */
export type NextGroup = { label: string; rows: AdminRow[]; empty: string | null };

/** A home flag: the count line and one link per booking ("Di 12. Januar, 17:15 · Tom Brunner"). */
export type HomeFlag = { kind: 'outside' | 'refused'; text: string; links: { href: ResolvedPathname; text: string }[] };

export type AdminHomeView = {
	/** The launch readiness items (Story 5.5), or null when the check is clean. */
	readiness: ReadinessView | null;
	warning: string | null;
	/** One line per failing scheduled job (Story 5.5), shown beside the worker warning. */
	jobs: string[];
	/** Unusually many bookings in the last day (a script?), or null. */
	rush: string | null;
	/** Bookings today and tomorrow. */
	next: { heading: string; groups: NextGroup[] };
	/** Bookings outside the current times, then bookings with a refused non-urgent email; only those not started. */
	flags: HomeFlag[];
	/** "Anrufliste": every call-list entry, *Anruf nötig* first (always shown, with its empty line). */
	calls: CallsView;
	/** "Antworten": every open reply reminder, oldest deletion first (always shown, with its empty line). */
	replies: RepliesView;
};

/** Pure: today's and tomorrow's groups. `bookings` are the live bookings of both days, in start order. */
export function buildNextBookings(bookings: AdminBooking[], context: AdminRowContext): AdminHomeView['next'] {
	const { now, locale } = context;
	const day = today(now);
	const group = (date: LocalDate, label: (d: { date: string }) => string): NextGroup => {
		const rows = bookings.filter((b) => localDate(b.start) === date).map((b) => buildAdminRow(b, context));
		return { label: label({ date: formatDateShort(date, locale) }), rows, empty: rows.length ? null : m.admin_day_empty({}, { locale }) };
	};
	return {
		heading: m.admin_next_heading({}, { locale }),
		groups: [
			group(day, (d) => m.admin_group_today(d, { locale })),
			group(addDays(day, 1), (d) => m.admin_group_tomorrow(d, { locale }))
		]
	};
}

/** A flag's link to a booking's detail: "Di 12. Januar, 17:15 · Tom Brunner". */
export function flagLink(b: { id: number; start: Instant; name: string | null }, locale: Locale): HomeFlag['links'][number] {
	return {
		href: adminBookingHref(b.id),
		text: m.admin_flag_link(
			{ date: formatDateShort(localDate(b.start), locale), time: formatTime(b.start), name: displayName(b.name, locale) },
			{ locale }
		)
	};
}

/** Pure: the home flags over the bookings that have not started. A flag with no booking is left out. */
export function buildHomeFlags(candidates: FlagCandidate[], context: AdminRowContext): HomeFlag[] {
	const { locale } = context;
	const link = (b: FlagCandidate) => flagLink(b, locale);
	const outside = candidates.filter((b) => isFlagged(b, context));
	const refused = candidates.filter((b) => b.refused && compareInstants(b.start, context.now) > 0);
	const flags: HomeFlag[] = [];
	if (outside.length > 0) {
		flags.push({ kind: 'outside', text: m.admin_flag_outside({ count: outside.length }, { locale }), links: outside.map(link) });
	}
	if (refused.length > 0) {
		flags.push({ kind: 'refused', text: m.admin_flag_refused({ count: refused.length }, { locale }), links: refused.map(link) });
	}
	return flags;
}

/** An error's code for the log, never its message. */
function errorCode(error: unknown): string {
	const code = (error as { code?: unknown } | null)?.code;
	return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,40}$/.test(code) ? code : 'error';
}

/**
 * The readiness message, or null when the check is clean. A failing lookup must not take down the
 * admin home: it is logged with its code and the message is left out.
 */
function safeReadiness(now: Instant, locale: Locale, db?: Parameters<typeof getHeartbeat>[0]): ReadinessView | null {
	try {
		return readinessView(loadReadiness(now, { db }), locale);
	} catch (error) {
		console.error(`[admin] readiness check failed: ${errorCode(error)}`);
		return null;
	}
}

export function loadAdminHome(
	locale: Locale,
	now: Instant = clockNow(),
	db?: Parameters<typeof getHeartbeat>[0]
): AdminHomeView {
	const context = loadAdminRowContext(locale, now, db);
	const day = today(now);
	const bookings = getAdminBookings(toInstant(day, 0), toInstant(addDays(day, 2), 0), db);
	return {
		readiness: safeReadiness(now, locale, db),
		warning: workerWarning(getHeartbeat(db), now, locale),
		jobs: jobWarnings(getJobHealth(db), now, locale),
		rush: rushWarning(countBookingsSince(addMinutes(now, -BOOKING_RUSH_HOURS * 60), db), locale),
		next: buildNextBookings(bookings, context),
		flags: buildHomeFlags(getFutureFlagCandidates(now, db), context),
		calls: loadCalls(locale, now, db),
		replies: loadReplies(locale, {}, db)
	};
}
