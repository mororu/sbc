// Story 3.5: the block read queries on an in-memory database. Mon 11 Jan 2027, 08:00 Zurich,
// changeover 15, pre-heat 30–40.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getAdminDayBlocks, getBlock, getBlockCheck, getBlockDeletion, getUpcomingBlocks } from './block.ts';
import { memoryDb, type Db, type Sqlite } from '#lib/server/test/db.ts';
import { insertBlockRow, insertBookingRow } from '#lib/server/test/rows.ts';

const NOW = '2027-01-11T07:00:00Z';

let sqlite: Sqlite;
let db: Db;

beforeEach(() => {
	({ sqlite, db } = memoryDb());
});

afterEach(() => sqlite.close());

const insertBlock = (start: string, end: string, reason = 'cleaning') =>
	insertBlockRow(sqlite, start, end, reason);
const insertBooking = (start: string, name: string | null, lastTold: string | null = null) =>
	insertBookingRow(sqlite, { start, name, lastTold });

describe('getUpcomingBlocks', () => {
	it('lists blocks that have not ended, in start order, with their reasons', () => {
		insertBlock('2027-01-10T08:00:00Z', '2027-01-10T10:00:00Z');
		const running = insertBlock('2027-01-11T06:30:00Z', '2027-01-11T08:00:00Z', 'maintenance');
		const later = insertBlock('2027-01-12T08:00:00Z', '2027-01-12T10:00:00Z', 'private_use');
		const soon = insertBlock('2027-01-11T15:00:00Z', '2027-01-11T16:00:00Z');
		insertBlock('2027-01-11T06:00:00Z', NOW);
		expect(getUpcomingBlocks(NOW, db).map((b) => [b.id, b.reason])).toEqual([
			[running, 'maintenance'],
			[soon, 'cleaning'],
			[later, 'private_use']
		]);
	});
});

describe('getAdminDayBlocks', () => {
	it('lists the blocks overlapping the range', () => {
		const inside = insertBlock('2027-01-11T08:00:00Z', '2027-01-11T10:00:00Z');
		insertBlock('2027-01-12T08:00:00Z', '2027-01-12T10:00:00Z');
		expect(getAdminDayBlocks('2027-01-10T23:00:00Z', '2027-01-11T23:00:00Z', db)).toEqual([
			{ id: inside, start: '2027-01-11T08:00:00Z', end: '2027-01-11T10:00:00Z', reason: 'cleaning' }
		]);
	});
});

describe('getBlockCheck', () => {
	it('is past at or before now, and names overlapped bookings by first name (null when erased)', () => {
		insertBooking('2027-01-11T17:00:00Z', 'Anna Meier');
		insertBooking('2027-01-11T18:30:00Z', null);
		const check = getBlockCheck({ start: '2027-01-11T17:30:00Z', end: '2027-01-11T19:00:00Z' }, NOW, db);
		expect(check).toMatchObject({
			date: '2027-01-11',
			past: false,
			conflict: {
				kind: 'overlap',
				bookings: [
					{ start: '2027-01-11T17:00:00Z', firstName: 'Anna' },
					{ start: '2027-01-11T18:30:00Z', firstName: null }
				]
			}
		});
		expect(getBlockCheck({ start: NOW, end: '2027-01-11T08:00:00Z' }, NOW, db).past).toBe(true);
	});
});

describe('getBlockDeletion', () => {
	it('is null for an unknown block and started for a running one', () => {
		expect(getBlockDeletion(99, NOW, db)).toBeNull();
		const id = insertBlock('2027-01-11T06:30:00Z', '2027-01-11T08:00:00Z');
		expect(getBlockDeletion(id, NOW, db)).toMatchObject({ block: { id }, date: '2027-01-11', started: true });
		expect(getBlock(id, db)).toMatchObject({ id, reason: 'cleaning' });
	});
});
