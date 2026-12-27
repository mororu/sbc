import { describe, expect, it } from 'vitest';
import { ALL_BOOKINGS_MAX, bookingLimit, GUEST_BOOKINGS_MAX, NETWORK_BOOKINGS_MAX, withinBookingWindow } from './booking-limit.ts';

const none = { guest: 0, network: 0, all: 0 };

describe('bookingLimit', () => {
	it('allows a booking up to each limit and refuses the next', () => {
		expect(bookingLimit({ guest: GUEST_BOOKINGS_MAX - 1, network: NETWORK_BOOKINGS_MAX - 1, all: ALL_BOOKINGS_MAX - 1 })).toBeNull();
		expect(bookingLimit({ ...none, guest: GUEST_BOOKINGS_MAX })).toBe('guest');
		expect(bookingLimit({ ...none, network: NETWORK_BOOKINGS_MAX })).toBe('busy');
		expect(bookingLimit({ ...none, all: ALL_BOOKINGS_MAX })).toBe('busy');
	});
});

describe('withinBookingWindow', () => {
	it('drops an instant exactly one hour old', () => {
		expect(withinBookingWindow(['2027-01-12T08:00:00Z', '2027-01-12T08:00:01Z'], '2027-01-12T09:00:00Z')).toEqual(['2027-01-12T08:00:01Z']);
	});
});
