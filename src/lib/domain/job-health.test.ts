// Story 5.5 matrix (snapshot fails 15 min, next success): job health at an explicit `now`.
import { describe, expect, it } from 'vitest';
import { jobHealth } from './job-health.ts';

describe('jobHealth', () => {
	it('is ok while the job succeeds', () => {
		expect(jobHealth(null, '2027-01-10T15:00:00Z')).toBe('ok');
	});

	it('failing since 14:45: ok at 14:59 (and 14:59:59), failing at 15:00', () => {
		expect(jobHealth('2027-01-10T14:45:00Z', '2027-01-10T14:59:00Z')).toBe('ok');
		expect(jobHealth('2027-01-10T14:45:00Z', '2027-01-10T14:59:59Z')).toBe('ok');
		expect(jobHealth('2027-01-10T14:45:00Z', '2027-01-10T15:00:00Z')).toBe('failing');
		expect(jobHealth('2027-01-10T14:45:00Z', '2027-01-12T09:00:00Z')).toBe('failing');
	});
});
