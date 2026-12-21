import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bookingByToken, currentNotice, getConfirmation } from './booking.ts';
import { memoryDb, type Db, type Sqlite } from '#lib/server/test/db.ts';
import { insertBlockRow, insertBookingRow } from '#lib/server/test/rows.ts';
import { heatNoticesOn } from '#lib/server/test/settings.ts';

let sqlite: Sqlite;
let db: Db;

const PUBLIC_ID = 'PUBLICID0000000000000A';
const TOKEN = 'SUBMITTOKEN00000000000';

beforeEach(() => {
	({ sqlite, db } = memoryDb());
	heatNoticesOn(sqlite);
	insertBookingRow(sqlite, {
		start: '2027-01-12T13:00:00Z',
		durationMin: 90,
		createdAt: '2027-01-12T08:00:00Z',
		publicId: PUBLIC_ID,
		submitToken: TOKEN
	});
});

afterEach(() => {
	sqlite.close();
});

const setContact = (value: string | null) =>
	sqlite.prepare('update setting set admin_contact = ? where id = 1').run(value);

describe('getConfirmation', () => {
	it.each([
		['  a@b.ch ', 'a@b.ch'],
		['', null],
		['   ', null],
		[null, null]
	])('reads the admin contact %j as the footer does: %j', (stored, expected) => {
		setContact(stored);
		expect(getConfirmation(PUBLIC_ID, db)?.adminContact).toBe(expected);
	});

	it('returns null for an unknown or deleted booking', () => {
		expect(getConfirmation('UNKNOWN000000000000000', db)).toBeNull();
		sqlite.prepare("update booking set deleted_at = '2027-01-12T09:00:00Z'").run();
		expect(getConfirmation(PUBLIC_ID, db)).toBeNull();
	});
});

describe('bookingByToken', () => {
	it('finds the booking a token made, live or deleted', () => {
		expect(bookingByToken(TOKEN, db)).toMatchObject({ publicId: PUBLIC_ID, deleted: false });
		sqlite.prepare("update booking set deleted_at = '2027-01-12T09:00:00Z'").run();
		expect(bookingByToken(TOKEN, db)).toMatchObject({ publicId: PUBLIC_ID, deleted: true });
		expect(bookingByToken('UNKNOWN000000000000000', db)).toBeNull();
	});
});

describe('currentNotice', () => {
	const id = () => (sqlite.prepare('select id from booking').get() as { id: number }).id;
	const insertBooking = (start: string, changeover: number) =>
		insertBookingRow(sqlite, { start, changeoverMin: changeover, createdAt: '2027-01-12T08:00:00Z', locale: 'en' });

	it('is the cold notice of a lone booking, as canonical JSON', () => {
		expect(currentNotice(id(), db)).toBe('{"heat":"cold","earliest":"2027-01-12T12:20:00Z","latest":"2027-01-12T12:30:00Z"}');
	});

	it('follows the day: hot after a booking that ends a recorded changeover before', () => {
		const self = id();
		// 12:45–13:45 local (11:45–12:45Z) with a 15-minute changeover: 14:00 is hot.
		insertBooking('2027-01-12T11:45:00Z', 15);
		expect(currentNotice(self, db)).toBe('{"heat":"hot","earliest":null,"latest":null}');
		// A later block over the arrival window narrows it instead, once the other booking is gone.
		sqlite.prepare("update booking set deleted_at = '2027-01-12T09:00:00Z' where id <> ?").run(self);
		insertBlockRow(sqlite, '2027-01-12T11:00:00Z', '2027-01-12T12:25:00Z');
		expect(currentNotice(self, db)).toBe('{"heat":"cold","earliest":"2027-01-12T12:25:00Z","latest":"2027-01-12T12:30:00Z"}');
	});

	it('is null for an unknown or deleted booking', () => {
		expect(currentNotice(9999, db)).toBeNull();
		sqlite.prepare("update booking set deleted_at = '2027-01-12T09:00:00Z'").run();
		expect(currentNotice(id(), db)).toBeNull();
	});
});
