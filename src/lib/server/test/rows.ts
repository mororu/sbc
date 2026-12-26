// Test only (Story 5.6): rows written straight into the database, without the commands' checks.
import { randomId } from '../ids.ts';
import type { Sqlite } from './db.ts';

export type BookingRow = {
	start: string;
	durationMin?: number;
	changeoverMin?: number;
	createdAt?: string;
	seasonId?: number;
	locale?: 'de' | 'en';
	name?: string | null;
	email?: string | null;
	mobile?: string | null;
	street?: string | null;
	postalCode?: string | null;
	city?: string | null;
	publicId?: string;
	submitToken?: string;
	deletedAt?: string | null;
	replyDoneAt?: string | null;
	/** Canonical notice text, as stored. */
	noticeAtBooking?: string | null;
	lastTold?: string | null;
};

/**
 * Inserts a booking and returns its id. Everything but the start has a default: 60 minutes,
 * changeover 15, booked Thu 7 Jan 2027 11:00 Zurich, the seeded season, German, no
 * contact data, no notice, random ids.
 */
export function insertBookingRow(sqlite: Sqlite, row: BookingRow): number {
	const result = sqlite
		.prepare(
			`insert into booking (start_at, duration_min, changeover_min, created_at, season_id, locale,
			   name, email, mobile, street, postal_code, city, public_id, submit_token, deleted_at, reply_done_at, notice_at_booking, last_told_notice)
			 values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.run(
			row.start,
			row.durationMin ?? 60,
			row.changeoverMin ?? 15,
			row.createdAt ?? '2027-01-07T10:00:00Z',
			row.seasonId ?? 1,
			row.locale ?? 'de',
			row.name ?? null,
			row.email ?? null,
			row.mobile ?? null,
			row.street ?? null,
			row.postalCode ?? null,
			row.city ?? null,
			row.publicId ?? randomId(),
			row.submitToken ?? randomId(),
			row.deletedAt ?? null,
			row.replyDoneAt ?? null,
			row.noticeAtBooking ?? null,
			row.lastTold ?? null
		);
	return Number(result.lastInsertRowid);
}

/** Inserts a block and returns its id. */
export function insertBlockRow(sqlite: Sqlite, start: string, end: string, reason = 'cleaning'): number {
	return Number(sqlite.prepare('insert into block (start_at, end_at, reason) values (?, ?, ?)').run(start, end, reason).lastInsertRowid);
}
