import { describe, expect, it } from 'vitest';
import { errorFields, normaliseMobile, parseBooking, validateContactField } from './booking.ts';

describe('normaliseMobile', () => {
	it.each([
		['079 123 45 67', '+41791234567'],
		['0791234567', '+41791234567'],
		['+41 79 123 45 67', '+41791234567'],
		['+41791234567', '+41791234567'],
		['0041 79 123 45 67', '+41791234567'],
		['+41 079 123 45 67', '+41791234567'],
		['079-123-45-67', '+41791234567'],
		[' 079 123 45 67 ', '+41791234567'],
		['044 123 45 67', '+41441234567'],
		['+49 151 23456789', '+4915123456789'],
		['0049 151 23456789', '+4915123456789'],
		['+33 6 12 34 56 78', '+33612345678'],
		['+1 2025550123', '+12025550123']
	])('%s → %s', (input, expected) => {
		expect(normaliseMobile(input)).toBe(expected);
	});

	it.each([
		'12',
		'',
		'079 123 45 6',
		'079 123 45 678',
		'+41 79 123 45 6',
		'+41 79 123 45 678',
		'+1234567',
		'+1234567890123456',
		'+0 123 456 789',
		'079 123 45 6x',
		'(079) 123 45 67'
	])('rejects %s', (input) => {
		expect(normaliseMobile(input)).toBeNull();
	});
});

const NOTICE = '{"heat":"hot","earliest":null,"latest":null}';

const valid = {
	firstName: 'Lena',
	lastName: 'Muster',
	street: 'Seestrasse 1',
	postalCode: '6204',
	city: 'Sempach',
	email: 'lena@example.ch ',
	mobile: '079 123 45 67',
	adult: 'on',
	privacy: 'on',
	terms: 'on',
	duration: '90',
	submitToken: 'AAAAAAAAAAAAAAAAAAAAAA',
	notice: NOTICE
};

describe('parseBooking', () => {
	it('trims and normalises a valid form', () => {
		expect(parseBooking({ ...valid, firstName: '  Lena ' })).toEqual({
			ok: true,
			value: {
				firstName: 'Lena',
				lastName: 'Muster',
				street: 'Seestrasse 1',
				postalCode: '6204',
				city: 'Sempach',
				email: 'lena@example.ch',
				mobile: '+41791234567',
				adult: 'on',
				privacy: 'on',
				terms: 'on',
				duration: 90,
				submitToken: 'AAAAAAAAAAAAAAAAAAAAAA',
				notice: NOTICE
			}
		});
	});

	it('returns one error key per invalid field, in form order', () => {
		const result = parseBooking({ ...valid, email: 'lena@', mobile: '12' });
		expect(result).toEqual({ ok: false, errors: { email: 'email_invalid', mobile: 'mobile_invalid' } });
		if (!result.ok) expect(errorFields(result.errors)).toEqual(['email', 'mobile']);
	});

	it('requires every field and every checkbox', () => {
		const errors = {
			firstName: 'field_required',
			lastName: 'field_required',
			street: 'field_required',
			postalCode: 'field_required',
			city: 'field_required',
			email: 'field_required',
			mobile: 'mobile_invalid',
			adult: 'consent_required',
			privacy: 'consent_required',
			terms: 'consent_required'
		};
		const rest = { duration: '60', submitToken: valid.submitToken, notice: NOTICE };
		expect(parseBooking(rest)).toEqual({ ok: false, errors });
		expect(parseBooking({ ...rest, firstName: '  ', lastName: ' ', street: ' ', postalCode: ' ', city: ' ' })).toEqual({ ok: false, errors });
	});

	it.each(['adult', 'privacy', 'terms'])('refuses the form without the %s checkbox', (field) => {
		expect(parseBooking({ ...valid, [field]: '' })).toEqual({ ok: false, errors: { [field]: 'consent_required' } });
	});

	it.each(['6204', '79098', 'SW1A 1AA', '1012 AB', 'L-1009'])('accepts the postal code %s', (postalCode) => {
		expect(parseBooking({ ...valid, postalCode }).ok).toBe(true);
	});

	it.each(['6', '6204!', '-6204', '12345678901'])('refuses the postal code %s', (postalCode) => {
		expect(parseBooking({ ...valid, postalCode })).toEqual({ ok: false, errors: { postalCode: 'postal_code_invalid' } });
	});

	it.each(['Le\u0000na', 'Le\tna', 'Lena\u001f', 'Le\u007fna', 'Le\nna'])('refuses control characters in a name: %j', (lastName) => {
		expect(parseBooking({ ...valid, lastName })).toEqual({ ok: false, errors: { lastName: 'text_invalid' } });
	});

	it('keeps other characters in the name', () => {
		expect(parseBooking({ ...valid, lastName: 'Müller-Brändli' }).ok).toBe(true);
	});

	it('limits the mobile field to 32 characters', () => {
		expect(parseBooking({ ...valid, mobile: '0' + ' '.repeat(30) + '791234567' })).toEqual({
			ok: false,
			errors: { mobile: 'mobile_invalid' }
		});
	});

	it('limits a name to 100 characters', () => {
		expect(parseBooking({ ...valid, lastName: 'x'.repeat(100) }).ok).toBe(true);
		expect(parseBooking({ ...valid, lastName: 'x'.repeat(101) })).toEqual({
			ok: false,
			errors: { lastName: 'text_too_long' }
		});
	});

	it.each([
		['duration', '75'],
		['duration', '270'],
		['duration', '0'],
		['duration', '60.0'],
		['duration', ''],
		['submitToken', 'short'],
		['submitToken', 'AAAAAAAAAAAAAAAAAAAA/A=='],
		['submitToken', 'A'.repeat(23)],
		['submitToken', 'A'.repeat(21)],
		['notice', ''],
		['notice', 'x'.repeat(201)]
	])('refuses a crafted %s of %j as form_invalid', (field, value) => {
		expect(parseBooking({ ...valid, [field]: value })).toEqual({ ok: false, errors: { [field]: 'form_invalid' } });
	});
});

describe('the duration field', () => {
	it.each(['30', '210', '240'])('accepts any half hour from 30 to 240, such as %s (which are offered is the command\'s check)', (duration) => {
		expect(parseBooking({ ...valid, duration }).ok).toBe(true);
	});

	it('ignores a posted party size: the form no longer asks for one', () => {
		const result = parseBooking({ ...valid, partySize: '3' });
		expect(result.ok && 'partySize' in result.value).toBe(false);
	});
});

describe('the notice field', () => {
	it('only checks that it is there: the action parses it', () => {
		expect(parseBooking({ ...valid, notice: 'not json' }).ok).toBe(true);
		expect(parseBooking({ ...valid, notice: 'x'.repeat(200) }).ok).toBe(true);
		const { notice: _notice, ...missing } = valid;
		expect(parseBooking(missing)).toEqual({ ok: false, errors: { notice: 'form_invalid' } });
	});
});

describe('validateContactField', () => {
	it('validates one field', () => {
		expect(validateContactField('email', 'lena@')).toBe('email_invalid');
		expect(validateContactField('email', ' lena@example.ch ')).toBeNull();
		expect(validateContactField('mobile', '12')).toBe('mobile_invalid');
		expect(validateContactField('firstName', '')).toBe('field_required');
		expect(validateContactField('firstName', 'Lena')).toBeNull();
	});
});
