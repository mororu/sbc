// The hot/cold-start feature switched off (the default) and on again: bookings, outbox claims, the
// call list and the impact previews. Season 9 Jan – 30 Apr 2027, changeover 15, pre-heat 30–40.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deriveCallList, type Notice } from '#lib/domain/index.ts';
import { fileDb, removeFileDb, type Db, type Sqlite } from '#lib/server/test/db.ts';
import { useScenarioSettings } from '#lib/server/test/settings.ts';
import { getAdminBooking, getCallFeed, getConfirmation, getDeletionImpact } from '../db/queries/index.ts';
import { randomId } from '../ids.ts';
import { changeSettings } from './change-settings.ts';
import { createBooking } from './create-booking.ts';
import { claimDueRow, recordSendOutcome } from './outbox.ts';

const NOW = '2027-01-07T10:00:00Z';
/** Past the settle delay of a heat change made at NOW. */
const LATER = '2027-01-07T10:15:00Z';
/** 18:00 in Zurich on 12 January; 16:45 ends 60 minutes later, one changeover before it. */
const START = '2027-01-12T17:00:00Z';
const BEFORE = '2027-01-12T15:45:00Z';
const COLD: Notice = { heat: 'cold', earliest: '2027-01-12T16:20:00Z', latest: '2027-01-12T16:30:00Z' };
const HOT: Notice = { heat: 'hot', earliest: null, latest: null };

let dir: string;
let sqlite: Sqlite;
let db: Db;

beforeEach(() => {
	({ dir, sqlite, db } = fileDb('sauna-heat-off-'));
	useScenarioSettings(sqlite, { slotIntervalMin: 15 });
	sqlite.exec('update setting set heat_notices = 0');
});
afterEach(() => removeFileDb({ dir, sqlite }));

const turn = (heatNotices: boolean, now = NOW) => expect(changeSettings({ card: 'heat', heatNotices }, { now, db })).toEqual({ ok: true });

function book(start: string, displayedNotice: Notice = COLD) {
	const result = createBooking(
		{ start, durationMin: 60, name: 'Lena', street: 'Seestrasse 1', postalCode: '6204', city: 'Sempach', email: 'lena@example.ch', mobile: '+41791234567', locale: 'de', submitToken: randomId(), displayedNotice },
		{ now: NOW, db }
	);
	if (!result.ok) throw new Error(result.code);
	const { id } = sqlite.prepare('select id from booking where public_id = ?').get(result.publicId) as { id: number };
	return { ...result, id };
}
const heatStates = () => (sqlite.prepare("select state from outbox where kind = 'heat_change' order by id").all() as { state: string }[]).map((r) => r.state);

/** Claims and accepts every row due at `now`; returns kind and whether a notice was frozen. */
function drain(now: string) {
	const sent: [string, boolean][] = [];
	for (let claim = claimDueRow({ now, db }); claim.ok; claim = claimDueRow({ now, db })) {
		sent.push([claim.row.kind, claim.row.snapshotNotice !== null]);
		recordSendOutcome(claim.row.id, 'accepted', null, { now, db });
	}
	return sent;
}

describe('heat notices off', () => {
	it('stores no notice, never says "changed" and enqueues no heat-change mail', () => {
		const target = book(START, HOT);
		expect(target.changed).toBe(false);
		expect(sqlite.prepare('select notice_at_booking n, last_told_notice t from booking').get()).toEqual({ n: null, t: null });
		book(BEFORE);
		expect(heatStates()).toEqual([]);
	});

	it('sends the confirmation and the keybox mail without a notice', () => {
		sqlite.exec("update setting set keybox_code = '4711', lock_code = '2580', keybox_instructions_de = 'Box links.'");
		book(START);
		expect(drain(NOW)).toEqual([['confirmation', false]]);
		expect(drain('2027-01-11T17:00:00Z')).toEqual([['keybox', false]]);
	});

	it('hides what was told before: open warnings are cancelled, no calls, no impact, no notices', () => {
		turn(true);
		const target = book(START);
		const before = book(BEFORE);
		expect(heatStates()).toEqual(['pending']);
		expect(getDeletionImpact(before.id, NOW, db)?.impact.consequence).toBe('none');
		sqlite.exec("update outbox set snapshot_urgent = 1 where kind = 'heat_change'");
		const late = '2027-01-12T16:30:00Z';
		const reasons = () => [...deriveCallList(getCallFeed(late, db), late)].flatMap((e) => e.reasons);
		expect(reasons()).toContain('warning_overdue');

		turn(false);
		expect(reasons()).not.toContain('warning_overdue');
		expect(drain(LATER)).toEqual([['confirmation', false], ['confirmation', false]]);
		expect(heatStates()).toEqual(['cancelled']);
		expect(getConfirmation(target.publicId, db)?.noticeAtBooking).toBeNull();
		expect(getAdminBooking(target.id, db)).toMatchObject({ current: null, lastTold: null });
	});

	it('tells guests what changed meanwhile once switched on again, but only those told before', () => {
		turn(true);
		const told = book(START);
		turn(false);
		book(BEFORE);
		expect(heatStates()).toEqual([]);
		turn(true);
		expect(sqlite.prepare("select booking_id, state from outbox where kind = 'heat_change'").all()).toEqual([{ booking_id: told.id, state: 'pending' }]);
		// Saving it again unchanged enqueues nothing new.
		turn(true, LATER);
		expect(sqlite.prepare("select due_at from outbox where kind = 'heat_change'").all()).toEqual([{ due_at: '2027-01-07T10:10:00Z' }]);
	});

	it('refuses a value that is not a boolean', () => {
		expect(changeSettings({ card: 'heat', heatNotices: 'on' as never }, { now: NOW, db })).toEqual({ ok: false, code: 'invalid' });
	});
});
