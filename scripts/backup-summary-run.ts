// The work of `npm run backup:summary` (Story 5.3): what the restore test compares between production
// and a restored copy. Only counts and short digests, never a value of the data.
import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import { guestKey } from '#lib/server/guest-key.ts';

/** The tables the restore test compares (deploy notes, "Backup and restore"). */
export const TABLES = ['season', 'setting', 'booking', 'block', 'analytics_booking', 'analytics_day'] as const;

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

/**
 * One line per table (rows and a digest of their content), whether an admin password is set and, for
 * `email`, the start of its guest key and how many analytics records carry that key. The same lines for
 * production and a restored copy mean the same data and the same `GUEST_KEY_SECRET`.
 */
export function backupSummary(databasePath: string, secret: string, email: string | null): string[] {
	const db = new Database(databasePath, { readonly: true, fileMustExist: true });
	try {
		const lines = TABLES.map((table) => {
			const rows = db.prepare(`select * from ${table} order by id`).all();
			const deleted = table === 'booking' ? ` (${(db.prepare('select count(*) as n from booking where deleted_at is not null').get() as { n: number }).n} deleted)` : '';
			return `${table}: ${rows.length} rows${deleted}, content ${digest(rows)}`;
		});
		const hash = (db.prepare('select admin_password_hash as h from setting where id = 1').get() as { h: string | null } | undefined)?.h;
		lines.push(`admin password: ${hash ? 'set' : 'not set'}`);
		if (email !== null) {
			const key = guestKey(email, secret);
			const n = (db.prepare('select count(*) as n from analytics_booking where guest_key = ?').get(key) as { n: number }).n;
			lines.push(`guest key of the email: ${key.slice(0, 12)}…, in ${n} analytics record${n === 1 ? '' : 's'}`);
		}
		return lines;
	} finally {
		db.close();
	}
}
