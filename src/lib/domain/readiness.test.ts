// Story 5.5 matrix (fresh install, instructions with `[Code]`, hours saved unchanged, new season,
// production env, all set): the readiness items, pure.
import { describe, expect, it } from 'vitest';
import { readinessItems, type ReadinessInput } from './readiness.ts';

/** The seed only: nothing set, every placeholder in place. */
const FRESH: ReadinessInput = {
	keyboxCode: null,
	lockCode: null,
	instructions: { de: null, en: null },
	adminContact: 'platzhalter@sauna-luegisee.ch',
	seasons: [{ startDate: '2027-01-09', endDate: '2027-04-30', confirmedAt: null }],
	hours: { openMinute: 600, closeMinute: 1320, confirmedAt: null },
	passwordSet: false,
	today: '2026-12-20',
	env: []
};

/** Everything filled and confirmed. */
const READY: ReadinessInput = {
	keyboxCode: '4711',
	lockCode: '2580',
	instructions: { de: 'Der Schlüssel liegt in der Box beim Wagen.', en: 'The key is in the box by the wagon.' },
	adminContact: 'team@luegiseesauna.ch',
	seasons: [{ startDate: '2027-01-09', endDate: '2027-04-30', confirmedAt: '2026-12-20T10:00:00Z' }],
	hours: { openMinute: 600, closeMinute: 1320, confirmedAt: '2026-12-20T10:00:00Z' },
	passwordSet: true,
	today: '2026-12-20',
	env: []
};

const codes = (input: ReadinessInput) => readinessItems(input).map((i) => ('locale' in i ? `${i.code}:${i.locale}` : i.code));

describe('readinessItems', () => {
	it('Fresh install: codes, instructions DE and EN, contact, season, hours, password', () => {
		expect(codes(FRESH)).toEqual([
			'keybox_code_missing',
			'lock_code_missing',
			'instructions_missing:de',
			'instructions_missing:en',
			'contact_placeholder',
			'season_unconfirmed',
			'hours_unconfirmed',
			'password_missing'
		]);
	});

	it('All set: no item', () => {
		expect(readinessItems(READY)).toEqual([]);
	});

	it('each item targets its settings card or the command', () => {
		expect(readinessItems(FRESH).map((i) => i.target)).toEqual([
			{ kind: 'card', card: 'keybox' },
			{ kind: 'card', card: 'lock' },
			{ kind: 'card', card: 'instructions' },
			{ kind: 'card', card: 'instructions' },
			{ kind: 'card', card: 'contact' },
			{ kind: 'card', card: 'season' },
			{ kind: 'card', card: 'hours' },
			{ kind: 'command', command: 'set-admin-password' }
		]);
	});

	it('a blank keybox code counts as missing', () => {
		expect(codes({ ...READY, keyboxCode: '   ' })).toEqual(['keybox_code_missing']);
	});

	it('a missing or blank lock code is its own item', () => {
		expect(codes({ ...READY, lockCode: null })).toEqual(['lock_code_missing']);
		expect(codes({ ...READY, lockCode: ' ' })).toEqual(['lock_code_missing']);
	});

	it('Instructions with `[Code]`: DE filled, EN with a gap is one EN placeholder item, without the text', () => {
		const input = { ...READY, instructions: { de: READY.instructions.de, en: 'Open the box with [Code] and lock it again.' } };
		const items = readinessItems(input);
		expect(items).toEqual([{ code: 'instructions_placeholder', locale: 'en', target: { kind: 'card', card: 'instructions' } }]);
		expect(JSON.stringify(items)).not.toMatch(/Code\]|box|lock/);
	});

	it('blank instructions are missing', () => {
		expect(codes({ ...READY, instructions: { de: ' \n ', en: READY.instructions.en } })).toEqual(['instructions_missing:de']);
	});

	it.each([
		['an empty pair', 'Open the box with [] and lock it.'],
		['a gap split across lines', 'Open the box with [Co\nde] and lock it.'],
		['an unclosed bracket', 'Open the box with [Code and lock it.'],
		['a lone closing bracket', 'Open the box with Code] and lock it.']
	])('counts %s as a placeholder', (_, en) => {
		expect(codes({ ...READY, instructions: { de: READY.instructions.de, en } })).toEqual(['instructions_placeholder:en']);
	});

	it('contact: empty is missing, the placeholder in any case is a placeholder', () => {
		expect(codes({ ...READY, adminContact: null })).toEqual(['contact_missing']);
		expect(codes({ ...READY, adminContact: ' ' })).toEqual(['contact_missing']);
		expect(codes({ ...READY, adminContact: ' Platzhalter@Sauna-Luegisee.ch ' })).toEqual(['contact_placeholder']);
	});

	it('Hours saved unchanged: the seeded 10–22 confirmed is no item; other hours are none either', () => {
		expect(codes({ ...READY, hours: { openMinute: 600, closeMinute: 1320, confirmedAt: null } })).toEqual(['hours_unconfirmed']);
		expect(codes({ ...READY, hours: { openMinute: 600, closeMinute: 1320, confirmedAt: '2027-01-12T10:06:00Z' } })).toEqual([]);
		expect(codes({ ...READY, hours: { openMinute: 660, closeMinute: 1320, confirmedAt: null } })).toEqual([]);
	});

	it('New season: a confirmed row is no item; only the unconfirmed seeded dates are', () => {
		const seed = { startDate: '2027-01-09', endDate: '2027-04-30', confirmedAt: null };
		const next = { startDate: '2027-12-20', endDate: '2028-04-30', confirmedAt: '2027-05-10T08:00:00Z' };
		expect(codes({ ...READY, seasons: [seed] })).toEqual(['season_unconfirmed']);
		expect(codes({ ...READY, seasons: [{ ...seed, confirmedAt: '2027-01-12T10:06:00Z' }, next] })).toEqual([]);
		expect(codes({ ...READY, seasons: [{ ...seed, endDate: '2027-04-15' }] })).toEqual([]);
		expect(codes({ ...READY, seasons: [] })).toEqual([]);
	});

	it('an ended seeded season is no item (it can no longer be saved); the last day still is one', () => {
		const seed = { startDate: '2027-01-09', endDate: '2027-04-30', confirmedAt: null };
		expect(codes({ ...READY, seasons: [seed], today: '2027-04-30' })).toEqual(['season_unconfirmed']);
		expect(codes({ ...READY, seasons: [seed], today: '2027-05-01' })).toEqual([]);
	});

	it('Production env: one item per gap, naming the variable only', () => {
		const items = readinessItems({
			...READY,
			env: [
				{ name: 'SMTP_PASS', problem: 'missing' },
				{ name: 'GUEST_KEY_SECRET', problem: 'dev_value' },
				{ name: 'SMTP_PORT', problem: 'invalid' },
				{ name: 'DEV_NOW', problem: 'not_allowed' }
			]
		});
		expect(items).toEqual([
			{ code: 'env_missing', target: { kind: 'env', name: 'SMTP_PASS' } },
			{ code: 'env_dev_value', target: { kind: 'env', name: 'GUEST_KEY_SECRET' } },
			{ code: 'env_invalid', target: { kind: 'env', name: 'SMTP_PORT' } },
			{ code: 'env_not_allowed', target: { kind: 'env', name: 'DEV_NOW' } }
		]);
	});

	it('never carries a value: no code, text, address or hash', () => {
		const items = JSON.stringify(
			readinessItems({ ...FRESH, keyboxCode: '4711', instructions: { de: 'Code [4711] drücken', en: null }, adminContact: 'platzhalter@sauna-luegisee.ch' })
		);
		for (const value of ['4711', 'drücken', 'platzhalter@']) expect(items).not.toContain(value);
	});
});
