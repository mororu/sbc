// Story 4.2: purgeContacts on a temp-file database; the season ends 31 March 2027.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb, openDatabase, type Db } from '../db/index.ts';
import { applyMigrations, MIGRATIONS_FOLDER } from '../db/migrate.ts';
import { countReplyReminders, getReplyReminders } from '../db/queries/index.ts';
import { randomId } from '../ids.ts';
import { purgeContacts } from './purge-contacts.ts';
import { snapshotAnalytics } from './snapshot-analytics.ts';

const START = '2027-01-12T17:00:00Z';
/** 29 and 30 April 2027, 10:00 Zurich. */
const BEFORE = '2027-04-29T08:00:00Z';
const DUE = '2027-04-30T08:00:00Z';

let dir: string;
let sqlite: Database.Database;
let db: Db;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'sauna-purge-'));
	sqlite = openDatabase(join(dir, 'app.sqlite'));
	db = createDb(sqlite);
	applyMigrations(db, MIGRATIONS_FOLDER);
	sqlite.exec("update season set end_date = '2027-03-31'");
});

afterEach(() => {
	sqlite.close();
	rmSync(dir, { recursive: true, force: true });
});

const insert = (start = START, deletedAt: string | null = null) =>
	Number(
		sqlite
			.prepare(
				"insert into booking (start_at, duration_min, changeover_min, created_at, season_id, deleted_at, party_size, locale, name, email, mobile, public_id, submit_token, notice_at_booking, last_told_notice) values (?, 60, 15, '2027-01-05T08:00:00Z', 1, ?, 3, 'en', 'Lena Muster', 'lena@example.ch', '+41791234567', ?, ?, '{}', '{}')"
			)
			.run(start, deletedAt, randomId(), randomId()).lastInsertRowid
	);
const row = (id: number) => sqlite.prepare('select * from booking where id = ?').get(id) as Record<string, unknown>;
const dump = (table: string) => sqlite.prepare(`select * from ${table}`).all();
const run = (now: string) => purgeContacts({ now, db }).purged;

describe('purgeContacts', () => {
	it('erases name, email and mobile on the purge date and changes nothing else', () => {
		const id = insert();
		const before = row(id);
		expect(run(BEFORE)).toBe(0);
		expect(row(id)).toEqual(before);
		expect(run(DUE)).toBe(1);
		expect(row(id)).toEqual({ ...before, name: null, email: null, mobile: null });
	});

	it('purges deleted bookings too, and their reply reminder goes', () => {
		const id = insert(START, '2027-01-10T08:00:00Z');
		expect(countReplyReminders(db)).toBe(1);
		expect(run(DUE)).toBe(1);
		expect(row(id)).toMatchObject({ name: null, email: null, mobile: null, deleted_at: '2027-01-10T08:00:00Z', reply_done_at: null });
		expect(countReplyReminders(db)).toBe(0);
		expect(getReplyReminders({}, db)).toEqual([]);
	});

	it('counts from the start of a booking behind a shortened season', () => {
		insert('2027-04-10T16:00:00Z');
		expect(run('2027-05-09T10:00:00Z')).toBe(0);
		expect(run('2027-05-10T10:00:00Z')).toBe(1);
	});

	it('uses the current end of an extended season', () => {
		insert();
		sqlite.exec("update season set end_date = '2027-04-30'");
		expect(run(DUE)).toBe(0);
		expect(run('2027-05-30T10:00:00Z')).toBe(1);
	});

	it('uses each booking’s own season', () => {
		sqlite.exec("insert into season (start_date, end_date) values ('2027-12-01', '2028-03-31')");
		const old = insert();
		const next = insert('2027-12-10T17:00:00Z');
		sqlite.prepare('update booking set season_id = 2 where id = ?').run(next);
		expect(run('2027-12-01T10:00:00Z')).toBe(1);
		expect(row(old).email).toBeNull();
		expect(row(next).email).toBe('lena@example.ch');
	});

	it('catches up after downtime and changes nothing on a second run', () => {
		insert();
		insert('2027-02-01T17:00:00Z');
		expect(run('2027-08-01T10:00:00Z')).toBe(2);
		const after = dump('booking');
		expect(run('2027-08-01T10:01:00Z')).toBe(0);
		expect(dump('booking')).toEqual(after);
	});

	it.each(['name', 'email', 'mobile'])('erases a booking where only %s remains', (field) => {
		const id = insert();
		for (const other of ['name', 'email', 'mobile'].filter((f) => f !== field)) {
			sqlite.prepare(`update booking set ${other} = null where id = ?`).run(id);
		}
		expect(run(DUE)).toBe(1);
		expect(row(id)).toMatchObject({ name: null, email: null, mobile: null });
	});

	it('handles more bookings than one statement binds', () => {
		sqlite.transaction(() => {
			for (let i = 0; i < 1201; i++) insert();
		})();
		expect(run(DUE)).toBe(1201);
		expect(sqlite.prepare('select count(*) as n from booking where email is not null').get()).toEqual({ n: 0 });
	});

	it('leaves no contact data behind in the database files', () => {
		for (let i = 0; i < 50; i++) insert();
		sqlite.pragma('wal_checkpoint(TRUNCATE)');
		const files = () => ['app.sqlite', 'app.sqlite-wal'].map((f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'latin1') : '')).join('');
		expect(files()).toContain('lena@example.ch');
		run(DUE);
		for (const value of ['lena@example.ch', 'Lena Muster', '+41791234567']) expect(files()).not.toContain(value);
	});

	it('leaves analytics records and outbox rows untouched', () => {
		const id = insert();
		sqlite.prepare("insert into outbox (booking_id, kind, state, due_at) values (?, 'confirmation', 'accepted', '2027-01-05T08:00:00Z')").run(id);
		snapshotAnalytics({ now: BEFORE, db, guestKeySecret: 'test-secret' });
		const before = [dump('analytics_booking'), dump('analytics_day'), dump('outbox')];
		expect(before[0]).toHaveLength(1);
		run(DUE);
		expect([dump('analytics_booking'), dump('analytics_day'), dump('outbox')]).toEqual(before);
	});
});
