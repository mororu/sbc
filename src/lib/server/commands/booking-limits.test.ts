// The booking limits as createBooking applies them: starts every 15 minutes, 30-minute bookings, no
// changeover, season 9 Jan – 30 Apr 2027. A temp-file database; `now` is explicit.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Notice } from '#lib/domain/index.ts';
import { addMinutes, toInstant } from '#lib/time/index.ts';
import { fileDb, removeFileDb, type Db, type Sqlite } from '#lib/server/test/db.ts';
import { useScenarioSettings } from '#lib/server/test/settings.ts';
import { countBookingsSince } from '../db/queries/index.ts';
import { randomId } from '../ids.ts';
import { createBooking, resetBookingLimits, type CreateBookingInput } from './create-booking.ts';

const NOW = '2027-01-12T08:00:00Z';
const HOT: Notice = { heat: 'hot', earliest: null, latest: null };

let dir: string;
let sqlite: Sqlite;
let db: Db;
let n = 0;

beforeEach(() => {
	n = 0;
	resetBookingLimits();
	({ dir, sqlite, db } = fileDb('sauna-limit-'));
	useScenarioSettings(sqlite, { slotIntervalMin: 15 });
	sqlite.prepare("update setting set changeover_min = 0, durations = '30' where id = 1").run();
});
afterEach(() => removeFileDb({ dir, sqlite }));

/** The next free half hour from 13 January 10:00 on, 20 a day, by a new guest unless `over` says otherwise. */
function next(over: Partial<CreateBookingInput> = {}, now = NOW) {
	const i = n++;
	const day = String(13 + Math.floor(i / 20)).padStart(2, '0');
	const input: CreateBookingInput = {
		start: toInstant(`2027-01-${day}`, 600 + (i % 20) * 30),
		durationMin: 30,
		name: 'Lena Muster', street: 'Seestrasse 1', postalCode: '6204', city: 'Sempach',
		email: `guest${i}@example.ch`,
		mobile: `+4179${1000000 + i}`,
		locale: 'de',
		submitToken: randomId(),
		displayedNotice: HOT,
		...over
	};
	return { input, result: createBooking(input, { now, db }) };
}
const BUSY = { ok: false, code: 'rate_limited', limit: 'busy' };
const GUEST = { ok: false, code: 'rate_limited', limit: 'guest' };
const count = () => (sqlite.prepare('select count(*) as n from booking').get() as { n: number }).n;
const mails = () => (sqlite.prepare('select count(*) as n from outbox').get() as { n: number }).n;

describe('booking limits', () => {
	it('gives one network 10 bookings an hour, whatever its IPv6 address, then again after the hour', () => {
		for (let i = 0; i < 10; i++) expect(next({ address: `2001:db8::${i + 1}` }).result.ok).toBe(true);
		const sent = mails();
		expect(next({ address: '2001:db8::ffff' }).result).toEqual(BUSY);
		expect([count(), mails()]).toEqual([10, sent]);
		expect(next({ address: '192.0.2.1' }).result.ok).toBe(true);
		expect(next({ address: '2001:db8::1' }, addMinutes(NOW, 60)).result.ok).toBe(true);
	});

	it('does not count a refused booking or a resubmit against the network', () => {
		const first = next({ address: '192.0.2.1' });
		for (let i = 0; i < 12; i++) {
			expect(createBooking(first.input, { now: NOW, db })).toEqual(first.result);
			expect(createBooking({ ...first.input, submitToken: randomId() }, { now: NOW, db })).toEqual({ ok: false, code: 'conflict' });
		}
		for (let i = 0; i < 9; i++) expect(next({ address: '192.0.2.1' }).result.ok).toBe(true);
		expect(next({ address: '192.0.2.1' }).result).toEqual(BUSY);
		// Over the limit, a resubmit still reaches its own confirmation.
		expect(createBooking(first.input, { now: NOW, db })).toEqual(first.result);
	});

	it('takes 60 bookings an hour from everyone together, deleted ones included', () => {
		for (let i = 0; i < 60; i++) expect(next({ address: `192.0.2.${i}` }).result.ok).toBe(true);
		sqlite.prepare('update booking set deleted_at = ?').run(NOW);
		expect(countBookingsSince(addMinutes(NOW, -60), db)).toBe(60);
		expect(next({ address: '198.51.100.1' }).result).toEqual(BUSY);
		expect(next({ address: '198.51.100.1' }, addMinutes(NOW, 60)).result.ok).toBe(true);
	});

	it.each([
		['email in another case', { email: 'Lena@Example.ch' }, { email: 'lena@example.ch' }],
		['mobile', { mobile: '+41791234567' }, { mobile: '+41791234567' }]
	])('allows a guest 5 upcoming bookings by %s', (_, own, again) => {
		for (let i = 0; i < 5; i++) expect(next(own).result.ok).toBe(true);
		expect(next(again).result).toEqual(GUEST);
		expect(next().result.ok).toBe(true);
		// A deleted booking, or one that has started, makes room.
		sqlite.prepare('update booking set deleted_at = ? where id = 1').run(NOW);
		expect(next(again).result.ok).toBe(true);
		expect(next(again).result).toEqual(GUEST);
		expect(next(again, '2027-01-14T08:00:00Z').result.ok).toBe(false); // the 13th is over: the start is past
	});
});
