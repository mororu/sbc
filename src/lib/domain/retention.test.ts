import { describe, expect, it } from 'vitest';
import { isPurgeDue, purgeDate, RETENTION_DAYS } from './retention.ts';

describe('purgeDate (AD-25)', () => {
	it('is the season end + 30 days', () => {
		expect(RETENTION_DAYS).toBe(30);
		expect(purgeDate('2027-01-12T17:00:00Z', '2027-03-31')).toBe('2027-04-30');
	});

	it('is the booking day + 30 days when the booking lies after a shortened season', () => {
		expect(purgeDate('2027-04-10T16:00:00Z', '2027-03-31')).toBe('2027-05-10');
	});

	it('uses the Zurich day of the start, and the season end on a tie', () => {
		// 23:30 UTC on 10 April is 11 April in Zurich.
		expect(purgeDate('2027-04-10T23:30:00Z', '2027-03-31')).toBe('2027-05-11');
		expect(purgeDate('2027-03-31T16:00:00Z', '2027-03-31')).toBe('2027-04-30');
	});
});

describe('isPurgeDue', () => {
	it('is due from local midnight of the purge date', () => {
		const start = '2027-01-12T17:00:00Z';
		expect(isPurgeDue(start, '2027-03-31', '2027-04-29T21:59:59Z')).toBe(false);
		expect(isPurgeDue(start, '2027-03-31', '2027-04-29T22:00:00Z')).toBe(true);
		expect(isPurgeDue(start, '2027-03-31', '2028-01-01T00:00:00Z')).toBe(true);
	});

	it('follows the current season end', () => {
		expect(isPurgeDue('2027-01-12T17:00:00Z', '2027-04-30', '2027-05-01T10:00:00Z')).toBe(false);
	});
});
