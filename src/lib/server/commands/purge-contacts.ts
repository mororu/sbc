// purgeContacts (FR-28; AD-5, AD-20, AD-25; Story 4.2): one BEGIN IMMEDIATE transaction, run by the
// worker on every tick. Every booking (deleted ones included) whose purge date has come
// (`isPurgeDue`, over its season's current end) and that still holds contact data gets name, email,
// mobile and address set to NULL; nothing else on the row changes. That also ends an open reply reminder.
// Idempotent: purged bookings are skipped, and overdue ones are caught up after downtime.
import { eq, inArray, isNotNull, or } from 'drizzle-orm';
import { isPurgeDue } from '#lib/domain/index.ts';
import type { Instant } from '#lib/time/index.ts';
import { now as clockNow } from '../clock.ts';
import { getDb, type Db } from '../db/index.ts';
import { booking, season } from '../db/schema.ts';

/** Well below SQLite's limit of bound parameters. */
const CHUNK = 500;

export function purgeContacts(options: { now?: Instant; db?: Db } = {}): { ok: true; purged: number } {
	const db = options.db ?? getDb();
	const now = options.now ?? clockNow();
	const run = db.$client.transaction(() => {
		const ids = db
			.select({ id: booking.id, start: booking.startAt, seasonEnd: season.endDate })
			.from(booking)
			.innerJoin(season, eq(season.id, booking.seasonId))
			.where(
				or(
					isNotNull(booking.name),
					isNotNull(booking.email),
					isNotNull(booking.mobile),
					isNotNull(booking.street),
					isNotNull(booking.postalCode),
					isNotNull(booking.city)
				)
			)
			.all()
			.filter((row) => isPurgeDue(row.start, row.seasonEnd, now))
			.map((row) => row.id);
		for (let i = 0; i < ids.length; i += CHUNK) {
			db.update(booking)
				.set({ name: null, email: null, mobile: null, street: null, postalCode: null, city: null })
				.where(inArray(booking.id, ids.slice(i, i + CHUNK)))
				.run();
		}
		return { ok: true as const, purged: ids.length };
	});
	const result = run.immediate();
	// With `secure_delete` the main file's copies are zeroed at the checkpoint; truncating the WAL
	// drops the old page images there. Best effort: a busy reader only delays it to a later checkpoint.
	if (result.purged > 0) {
		try {
			db.$client.pragma('wal_checkpoint(TRUNCATE)');
		} catch {
			// The purge itself is committed.
		}
	}
	return result;
}
