import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BUSY_TIMEOUT_MS, createDb, openDatabase } from './index.ts';
import { applyMigrations, MIGRATIONS_FOLDER } from './migrate.ts';

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'sauna-db-'));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

describe('openDatabase', () => {
	it('creates the parent folder and sets WAL, busy timeout, foreign keys and secure delete', () => {
		const sqlite = openDatabase(join(dir, 'nested', 'app.sqlite'));
		expect(sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
		expect(sqlite.pragma('busy_timeout', { simple: true })).toBe(BUSY_TIMEOUT_MS);
		expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
		expect(sqlite.pragma('secure_delete', { simple: true })).toBe(1);
		sqlite.close();
	});
});

describe('applyMigrations', () => {
	it('applies the committed migrations to a fresh database, and again without change', () => {
		const sqlite = openDatabase(join(dir, 'app.sqlite'));
		const db = createDb(sqlite);
		applyMigrations(db, MIGRATIONS_FOLDER);
		applyMigrations(db, MIGRATIONS_FOLDER);
		const rows = sqlite.prepare('select count(*) as n from __drizzle_migrations').get() as {
			n: number;
		};
		expect(rows.n).toBeGreaterThanOrEqual(1);
		sqlite.close();
	});

	it('creates the core tables with one seeded setting and season, idempotently', () => {
		const sqlite = openDatabase(join(dir, 'app.sqlite'));
		const db = createDb(sqlite);
		applyMigrations(db, MIGRATIONS_FOLDER);
		// Re-running the seed statements must not duplicate rows.
		applyMigrations(db, MIGRATIONS_FOLDER);
		const seedSql = readFileSync(join(MIGRATIONS_FOLDER, '0001_core_tables.sql'), 'utf8');
		for (const statement of seedSql.split('--> statement-breakpoint').filter((s) => s.includes('INSERT'))) {
			sqlite.exec(statement);
		}
		const tables = sqlite
			.prepare("select name from sqlite_master where type = 'table' and name not like '\\_\\_%' escape '\\' order by name")
			.all()
			.map((r) => (r as { name: string }).name);
		expect(tables).toEqual(expect.arrayContaining(['block', 'booking', 'season', 'setting']));
		expect(sqlite.prepare('select * from setting').all()).toEqual([
			{
				id: 1,
				changeover_min: 15,
				preheat_min_min: 30,
				preheat_max_min: 40,
				horizon_days: 180,
				open_minute: 600,
				close_minute: 1320,
				admin_contact: 'platzhalter@sauna-luegisee.ch',
				keybox_code: null,
				keybox_instructions_de: null,
				keybox_instructions_en: null,
				admin_password_hash: null,
				hours_confirmed_at: null,
				durations: '60,120,180',
				duration_prices: '60:35,120:65,180:90',
				slot_interval_min: 60,
				lock_code: null,
				confirmation_info_de: expect.stringMatching(/^# Standort und Anreise\n/),
				confirmation_info_en: expect.stringMatching(/^# Location and getting there\n/),
				heat_notices: 0
			}
		]);
		expect(sqlite.prepare('select * from season').all()).toEqual([
			{ id: 1, start_date: '2027-01-09', end_date: '2027-04-30', confirmed_at: null }
		]);
		sqlite.close();
	});

	it('rejects rows that break the constraints', () => {
		const sqlite = openDatabase(':memory:');
		applyMigrations(createDb(sqlite), MIGRATIONS_FOLDER);
		const insertBooking = (duration: number, seasonId: number) =>
			sqlite
				.prepare(
					"insert into booking (start_at, duration_min, changeover_min, created_at, season_id, locale, public_id, submit_token) values ('2027-01-12T16:00:00Z', ?, 15, '2027-01-05T08:00:00Z', ?, 'de', lower(hex(randomblob(16))), lower(hex(randomblob(16))))"
				)
				.run(duration, seasonId);
		expect(() => insertBooking(75, 1)).toThrow(/booking_duration/);
		expect(() => insertBooking(270, 1)).toThrow(/booking_duration/);
		expect(() => insertBooking(0, 1)).toThrow(/booking_duration/);
		expect(insertBooking(30, 1).changes).toBe(1);
		expect(insertBooking(240, 1).changes).toBe(1);
		expect(() => insertBooking(60, 99)).toThrow(/FOREIGN KEY/);
		const insertBlock = (start: string, end: string, reason: string) =>
			sqlite.prepare('insert into block (start_at, end_at, reason) values (?, ?, ?)').run(start, end, reason);
		expect(() => insertBlock('2027-01-12T10:00:00Z', '2027-01-12T11:00:00Z', 'party')).toThrow(/block_reason/);
		expect(() => insertBlock('2027-01-12T11:00:00Z', '2027-01-12T10:00:00Z', 'cleaning')).toThrow(/block_range/);
		expect(() => insertBlock('2027-01-12 10:00', '2027-01-12T11:00:00Z', 'cleaning')).toThrow(/block_instants/);
		expect(insertBlock('2027-01-12T10:00:00Z', '2027-01-12T11:00:00Z', 'private_use').changes).toBe(1);
		expect(() =>
			sqlite
				.prepare("insert into booking (start_at, duration_min, changeover_min, created_at, season_id, locale, public_id, submit_token) values ('2027-01-12T16:00:00Z', 60, 75, '2027-01-05T08:00:00Z', 1, 'de', lower(hex(randomblob(16))), lower(hex(randomblob(16))))")
				.run()
		).toThrow(/booking_changeover/);
		expect(() =>
			sqlite
				.prepare("insert into booking (start_at, duration_min, changeover_min, created_at, season_id, locale, public_id, submit_token) values ('2027-01-12T17:00:00+01:00', 60, 15, '2027-01-05T08:00:00Z', 1, 'de', lower(hex(randomblob(16))), lower(hex(randomblob(16))))")
				.run()
		).toThrow(/booking_instants/);
		expect(() => sqlite.prepare("insert into season (start_date, end_date) values ('2027-05-01', '2027-04-01')").run()).toThrow(/season_dates/);
		expect(() => sqlite.prepare("insert into season (start_date, end_date) values ('1.5.2027', '2027-06-01')").run()).toThrow(/season_date_format/);
		const updateSetting = (assignment: string) => () => sqlite.prepare(`update setting set ${assignment} where id = 1`).run();
		expect(updateSetting('changeover_min = 61')).toThrow(/setting_changeover/);
		expect(updateSetting('preheat_min_min = 45, preheat_max_min = 40')).toThrow(/setting_preheat/);
		expect(updateSetting('horizon_days = 0')).toThrow(/setting_horizon/);
		expect(updateSetting('horizon_days = 181')).toThrow(/setting_horizon/);
		expect(updateSetting('horizon_days = 180')().changes).toBe(1);
		expect(updateSetting('slot_interval_min = 20')).toThrow(/setting_slot_interval/);
		expect(updateSetting('slot_interval_min = 255')).toThrow(/setting_slot_interval/);
		expect(updateSetting('slot_interval_min = 0')).toThrow(/setting_slot_interval/);
		expect(updateSetting('open_minute = 1320, close_minute = 600')).toThrow(/setting_hours/);
		expect(() => sqlite.prepare('insert into setting (id, changeover_min, preheat_min_min, preheat_max_min, horizon_days, open_minute, close_minute) values (2, 15, 30, 40, 14, 600, 1320)').run()).toThrow(/CHECK/);
		sqlite.close();
	});

	it('checks the locale, and keeps public ids and submit tokens unique (Story 1.7)', () => {
		const sqlite = openDatabase(':memory:');
		applyMigrations(createDb(sqlite), MIGRATIONS_FOLDER);
		const insert = (locale: string, publicId: string, token: string) => () =>
			sqlite
				.prepare(
					"insert into booking (start_at, duration_min, changeover_min, created_at, season_id, locale, name, email, mobile, public_id, submit_token) values ('2027-01-12T16:00:00Z', 60, 15, '2027-01-05T08:00:00Z', 1, ?, null, null, null, ?, ?)"
				)
				.run(locale, publicId, token);
		expect(insert('fr', 'pf', 'tf')).toThrow(/booking_locale/);
		expect(insert('en', 'p1', 't1')()).toMatchObject({ changes: 1 });
		expect(insert('de', 'p1', 't2')).toThrow(/UNIQUE.*public_id/);
		expect(insert('de', 'p2', 't1')).toThrow(/UNIQUE.*submit_token/);
		expect(() =>
			sqlite
				.prepare(
					"insert into booking (start_at, duration_min, changeover_min, created_at, season_id, locale) values ('2027-01-12T16:00:00Z', 60, 15, '2027-01-05T08:00:00Z', 1, 'de')"
				)
				.run()
		).toThrow(/NOT NULL.*public_id/);
		sqlite.close();
	});

	it('fills the new booking columns of rows made before migration 0002', () => {
		const folder = join(dir, 'migrations');
		cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
		// Migrate to 0001 only, insert an old-style row, then apply 0002 and later.
		const journalPath = join(folder, 'meta', '_journal.json');
		const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] };
		const full = JSON.stringify(journal);
		writeFileSync(
			journalPath,
			JSON.stringify({ ...journal, entries: journal.entries.filter((e) => e.tag < '0002') })
		);
		const sqlite = openDatabase(join(dir, 'old.sqlite'));
		const db = createDb(sqlite);
		applyMigrations(db, folder);
		sqlite
			.prepare(
				"insert into booking (start_at, duration_min, changeover_min, created_at, season_id) values ('2027-01-12T16:00:00Z', 60, 15, '2027-01-05T08:00:00Z', 1)"
			)
			.run();
		writeFileSync(journalPath, full);
		applyMigrations(db, folder);
		const row = sqlite.prepare('select * from booking').get() as Record<string, unknown>;
		// Migration 0002 gave it party size 1; migration 0012 dropped the column again.
		expect(row).toMatchObject({ start_at: '2027-01-12T16:00:00Z', locale: 'de', name: null, email: null, mobile: null });
		expect(row).not.toHaveProperty('party_size');
		expect(row.public_id).toMatch(/^[0-9a-f]{32}$/);
		expect(row.submit_token).toMatch(/^[0-9a-f]{32}$/);
		expect(row.public_id).not.toBe(row.submit_token);
		sqlite.close();
	});

	it('adds nullable notice columns and seeds the admin contact idempotently (Story 1.8)', () => {
		const sqlite = openDatabase(':memory:');
		applyMigrations(createDb(sqlite), MIGRATIONS_FOLDER);
		const columns = (table: string) =>
			(sqlite.prepare(`pragma table_info(${table})`).all() as { name: string; notnull: number }[]).map((c) => [
				c.name,
				c.notnull
			]);
		expect(columns('booking')).toEqual(
			expect.arrayContaining([
				['notice_at_booking', 0],
				['last_told_notice', 0]
			])
		);
		expect(columns('setting')).toEqual(expect.arrayContaining([['admin_contact', 0]]));
		// Re-running the seed keeps a value the admins have set (Epic 3) and fills only an empty one.
		const seed = readFileSync(join(MIGRATIONS_FOLDER, '0003_booking_notice.sql'), 'utf8')
			.split('--> statement-breakpoint')
			.find((s) => s.includes('UPDATE'));
		expect(seed).toBeDefined();
		sqlite.prepare("update setting set admin_contact = 'sauna@example.ch' where id = 1").run();
		sqlite.exec(seed!);
		expect(sqlite.prepare('select admin_contact from setting').get()).toEqual({ admin_contact: 'sauna@example.ch' });
		for (const empty of [null, '', '   ']) {
			sqlite.prepare('update setting set admin_contact = ? where id = 1').run(empty);
			sqlite.exec(seed!);
			sqlite.exec(seed!);
			expect(sqlite.prepare('select admin_contact from setting').get()).toEqual({
				admin_contact: 'platzhalter@sauna-luegisee.ch'
			});
		}
		sqlite.close();
	});

	it('never lets notice_at_booking change once set, but fills it on an old row (Story 1.8)', () => {
		const sqlite = openDatabase(':memory:');
		applyMigrations(createDb(sqlite), MIGRATIONS_FOLDER);
		const insert = (notice: string | null, id: string) =>
			sqlite
				.prepare(
					"insert into booking (start_at, duration_min, changeover_min, created_at, season_id, locale, public_id, submit_token, notice_at_booking, last_told_notice) values ('2027-01-12T16:00:00Z', 60, 15, '2027-01-05T08:00:00Z', 1, 'de', ?, ?, ?, ?)"
				)
				.run(id, id, notice, notice);
		const hot = '{"heat":"hot","earliest":null,"latest":null}';
		const cold = '{"heat":"cold","earliest":"2027-01-12T15:20:00Z","latest":"2027-01-12T15:30:00Z"}';
		insert(hot, 'set');
		insert(null, 'old');
		const update = (id: string, value: string | null) => () =>
			sqlite.prepare('update booking set notice_at_booking = ? where public_id = ?').run(value, id);
		expect(update('set', cold)).toThrow(/notice_at_booking is immutable/);
		expect(update('set', null)).toThrow(/notice_at_booking is immutable/);
		// Other columns, including the last-told notice, stay writable.
		expect(sqlite.prepare("update booking set last_told_notice = ?, deleted_at = '2027-01-06T08:00:00Z' where public_id = 'set'").run(cold).changes).toBe(1);
		expect(update('old', cold)().changes).toBe(1);
		expect(sqlite.prepare('select public_id, notice_at_booking from booking order by public_id').all()).toEqual([
			{ public_id: 'old', notice_at_booking: cold },
			{ public_id: 'set', notice_at_booking: hot }
		]);
		sqlite.close();
	});

	it('keeps the heartbeat row through migration 0008 and checks failing_since (Story 2.5)', () => {
		const folder = join(dir, 'migrations');
		cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
		const journalPath = join(folder, 'meta', '_journal.json');
		const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] };
		const full = JSON.stringify(journal);
		writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.filter((e) => e.tag < '0008') }));
		const sqlite = openDatabase(join(dir, 'beat.sqlite'));
		const db = createDb(sqlite);
		applyMigrations(db, folder);
		sqlite.prepare("insert into worker_heartbeat (id, beat_at) values (1, '2027-01-10T09:00:00Z')").run();
		writeFileSync(journalPath, full);
		applyMigrations(db, folder);
		expect(sqlite.prepare('select * from worker_heartbeat').all()).toEqual([
			{ id: 1, beat_at: '2027-01-10T09:00:00Z', failing_since: null }
		]);
		const set = (value: string | null) => () =>
			sqlite.prepare('update worker_heartbeat set failing_since = ? where id = 1').run(value);
		expect(set('2027-01-10T09:05:00Z')().changes).toBe(1);
		expect(set(null)().changes).toBe(1);
		expect(set('2027-01-10 09:05')).toThrow(/CHECK constraint failed: worker_heartbeat_failing_since/);
		sqlite.close();
	});

	it('keeps bookings and settings through migration 0009 and checks admin_session instants (Story 3.1)', () => {
		const folder = join(dir, 'migrations');
		cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
		const journalPath = join(folder, 'meta', '_journal.json');
		const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] };
		const full = JSON.stringify(journal);
		writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.filter((e) => e.tag < '0009') }));
		const sqlite = openDatabase(join(dir, 'admin.sqlite'));
		const db = createDb(sqlite);
		applyMigrations(db, folder);
		sqlite
			.prepare(
				"insert into booking (start_at, duration_min, changeover_min, created_at, season_id, party_size, locale, public_id, submit_token, email, deleted_at) values ('2027-01-12T16:00:00Z', 60, 15, '2027-01-05T08:00:00Z', 1, 2, 'de', 'p1', 't1', 'lena@example.ch', '2027-01-06T08:00:00Z')"
			)
			.run();
		writeFileSync(journalPath, full);
		applyMigrations(db, folder);
		expect(sqlite.prepare('select public_id, deleted_at, reply_done_at from booking').all()).toEqual([
			{ public_id: 'p1', deleted_at: '2027-01-06T08:00:00Z', reply_done_at: null }
		]);
		expect(sqlite.prepare('select admin_password_hash from setting').all()).toEqual([{ admin_password_hash: null }]);
		// reply_done_at is a plain nullable column (no CHECK, so the booking table was not rebuilt).
		expect(sqlite.prepare("update booking set reply_done_at = '2027-01-07T08:00:00Z'").run().changes).toBe(1);
		const insertSession = (createdAt: string, expiresAt: string) => () =>
			sqlite.prepare('insert into admin_session (id, created_at, expires_at) values (?, ?, ?)').run(`s-${createdAt}-${expiresAt}`, createdAt, expiresAt);
		expect(insertSession('2027-01-12T09:00:00Z', '2027-02-11T09:00:00Z')().changes).toBe(1);
		expect(insertSession('2027-01-12 09:00', '2027-02-11T09:00:00Z')).toThrow(/CHECK constraint failed: admin_session_instants/);
		expect(insertSession('2027-01-12T09:00:00Z', '2027-02-11')).toThrow(/CHECK constraint failed: admin_session_instants/);
		expect(() => sqlite.prepare("insert into admin_session (id, created_at, expires_at) values ('x', '2027-01-12T09:00:00Z', null)").run()).toThrow(/NOT NULL/);
		sqlite.close();
	});

	it('keeps the seed unconfirmed through migration 0011 and checks job_health (Story 5.5)', () => {
		const folder = join(dir, 'migrations');
		cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
		const journalPath = join(folder, 'meta', '_journal.json');
		const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] };
		const full = JSON.stringify(journal);
		writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.filter((e) => e.tag < '0011') }));
		const sqlite = openDatabase(join(dir, 'ready.sqlite'));
		const db = createDb(sqlite);
		applyMigrations(db, folder);
		sqlite.prepare("update setting set admin_contact = 'team@example.ch' where id = 1").run();
		writeFileSync(journalPath, full);
		applyMigrations(db, folder);
		expect(sqlite.prepare('select admin_contact, open_minute, close_minute, hours_confirmed_at from setting').all()).toEqual([
			{ admin_contact: 'team@example.ch', open_minute: 600, close_minute: 1320, hours_confirmed_at: null }
		]);
		expect(sqlite.prepare('select id, start_date, end_date, confirmed_at from season').all()).toEqual([
			{ id: 1, start_date: '2027-01-09', end_date: '2027-04-30', confirmed_at: null }
		]);
		expect(sqlite.prepare('select * from job_health').all()).toEqual([]);
		const insert = (job: string, failingSince: string | null) => () =>
			sqlite.prepare('insert or replace into job_health (job, failing_since) values (?, ?)').run(job, failingSince);
		expect(insert('analytics', '2027-01-10T09:05:00Z')().changes).toBe(1);
		expect(insert('purge', null)().changes).toBe(1);
		expect(insert('mail', null)).toThrow(/CHECK constraint failed: job_health_job/);
		expect(insert('purge', '2027-01-10 09:05')).toThrow(/CHECK constraint failed: job_health_failing_since/);
		expect(() => sqlite.prepare("insert into job_health (job) values ('analytics')").run()).toThrow(/UNIQUE|PRIMARY KEY/);
		sqlite.close();
	});

	it('keeps bookings, their outbox rows, analytics and settings through migration 0012 (operator adjustments)', () => {
		const folder = join(dir, 'migrations');
		cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
		const journalPath = join(folder, 'meta', '_journal.json');
		const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: { tag: string }[] };
		const full = JSON.stringify(journal);
		writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.filter((e) => e.tag < '0012') }));
		const sqlite = openDatabase(join(dir, 'adjust.sqlite'));
		const db = createDb(sqlite);
		applyMigrations(db, folder);
		const hot = '{"heat":"hot","earliest":null,"latest":null}';
		sqlite
			.prepare(
				"update setting set horizon_days = 60, keybox_code = '4711', admin_contact = 'team@example.ch', hours_confirmed_at = '2026-12-01T10:00:00Z' where id = 1"
			)
			.run();
		sqlite
			.prepare(
				"insert into booking (start_at, duration_min, changeover_min, created_at, season_id, party_size, locale, name, email, mobile, public_id, submit_token, notice_at_booking, last_told_notice) values ('2027-01-12T16:00:00Z', 90, 15, '2027-01-05T08:00:00Z', 1, 4, 'en', 'Lena', 'lena@example.ch', '+41791234567', 'p1', 't1', ?, ?)"
			)
			.run(hot, hot);
		sqlite.prepare("insert into outbox (booking_id, kind, state, due_at, snapshot_keybox_code) values (1, 'keybox', 'accepted', '2027-01-11T16:00:00Z', '4711')").run();
		sqlite
			.prepare(
				"insert into analytics_booking (booking_id, season_id, date, hhmm, weekday, iso_week, duration_min, party_size, heat, changeover_min, start_kind, guest_key) values (1, 1, '2027-01-12', '17:00', 2, 2, 90, 4, 'hot', 15, 1, null)"
			)
			.run();
		writeFileSync(journalPath, full);
		applyMigrations(db, folder);
		// Foreign keys are back on, and nothing points into the void.
		expect(sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
		expect(sqlite.pragma('foreign_key_check')).toEqual([]);
		expect(sqlite.prepare('select id, duration_min, locale, email, public_id, notice_at_booking from booking').all()).toEqual([
			{ id: 1, duration_min: 90, locale: 'en', email: 'lena@example.ch', public_id: 'p1', notice_at_booking: hot }
		]);
		expect(sqlite.prepare('select booking_id, kind, state, snapshot_keybox_code, snapshot_lock_code from outbox').all()).toEqual([
			{ booking_id: 1, kind: 'keybox', state: 'accepted', snapshot_keybox_code: '4711', snapshot_lock_code: null }
		]);
		expect(sqlite.prepare('select booking_id, duration_min, heat from analytics_booking').all()).toEqual([{ booking_id: 1, duration_min: 90, heat: 'hot' }]);
		const columns = (table: string) => (sqlite.prepare(`pragma table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
		expect(columns('booking')).not.toContain('party_size');
		expect(columns('analytics_booking')).not.toContain('party_size');
		expect(
			sqlite.prepare('select horizon_days, keybox_code, admin_contact, hours_confirmed_at, durations, slot_interval_min, lock_code from setting').all()
		).toEqual([
			{
				horizon_days: 180,
				keybox_code: '4711',
				admin_contact: 'team@example.ch',
				hours_confirmed_at: '2026-12-01T10:00:00Z',
				durations: '60,120,180',
				slot_interval_min: 60,
				lock_code: null
			}
		]);
		// The rebuilt booking table keeps its indexes and the immutable notice at booking.
		expect(() => sqlite.prepare("insert into booking (start_at, duration_min, changeover_min, created_at, season_id, locale, public_id, submit_token) values ('2027-01-13T16:00:00Z', 60, 15, '2027-01-05T08:00:00Z', 1, 'de', 'p1', 't2')").run()).toThrow(/UNIQUE.*public_id/);
		expect(() => sqlite.prepare("update booking set notice_at_booking = null where id = 1").run()).toThrow(/notice_at_booking is immutable/);
		expect(() => sqlite.prepare("insert into outbox (booking_id, kind, state, due_at) values (99, 'confirmation', 'pending', '2027-01-11T16:00:00Z')").run()).toThrow(/FOREIGN KEY/);
		sqlite.close();
	});

	it('fails with a clear message when the migrations folder is missing', () => {
		const db = createDb(openDatabase(':memory:'));
		expect(() => applyMigrations(db, join(dir, 'nowhere'))).toThrow(/No migrations found/);
	});

	it('throws when a migration fails, so boot aborts', () => {
		const folder = join(dir, 'migrations');
		cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
		writeFileSync(join(folder, '0000_baseline.sql'), 'THIS IS NOT SQL;');
		const db = createDb(openDatabase(':memory:'));
		expect(() => applyMigrations(db, folder)).toThrow();
	});
});
