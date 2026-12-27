// Server-side render of the booking form: the hidden fields the action needs are really in the
// HTML, and a notice problem shows as the form-level message, never at a field the guest can't see.
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import { offeredStartTimes, type Settings } from '#lib/domain/index.ts';
import { buildBookView, type BookView } from '#lib/server/book-view.ts';
import { toInstant } from '#lib/time/index.ts';
import BookForm from './BookForm.svelte';
import { SEED_SEASONS, SCENARIO_SETTINGS } from '#lib/server/test/settings.ts';

const settings: Settings = SCENARIO_SETTINGS;
const DAY = '2027-01-12';
const NOW = '2027-01-12T08:00:00Z';
const TOKEN = 'AAAAAAAAAAAAAAAAAAAAAA';

function view(): BookView {
	const start = toInstant(DAY, 18 * 60);
	const offer = offeredStartTimes({
		date: DAY,
		bookings: [],
		blocks: [],
		settings,
		seasons: SEED_SEASONS,
		now: NOW
	}).find((o) => o.start === start);
	if (!offer) throw new Error('18:00 is not offered');
	return buildBookView({ date: DAY, offer, now: NOW, locale: 'de', settings, bookings: [], blocks: [], submitToken: TOKEN });
}

/** The value as Svelte writes it into an attribute. */
const attr = (value: string) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');

describe('BookForm (server render)', () => {
	it('posts the displayed notice and the submit token as hidden fields', () => {
		const v = view();
		expect(v.noticeToken).toBe('{"heat":"cold","earliest":"2027-01-12T16:20:00Z","latest":"2027-01-12T16:30:00Z"}');
		const { body } = render(BookForm, { props: { view: v, failure: null } });
		expect(body).toContain(`<input type="hidden" name="notice" value="${attr(v.noticeToken)}"`);
		expect(body).toContain(`<input type="hidden" name="submitToken" value="${TOKEN}"`);
	});

	it('shows a notice error as the form-level message, with no field marked invalid', () => {
		const values = { firstName: 'Lena', lastName: 'Muster', street: 'Seestrasse 1', postalCode: '6204', city: 'Sempach', email: 'lena@example.ch', mobile: '079 123 45 67', adult: 'on', privacy: 'on', terms: 'on', duration: '90' };
		const { body } = render(BookForm, {
			props: { view: view(), failure: { errors: { notice: 'form_invalid' }, values } }
		});
		expect(body).toContain('Das hat nicht geklappt, die Buchung ist nicht gespeichert. Versuch es bitte nochmal.');
		expect(body).toMatch(/role="alert"[^>]*tabindex="-1"|tabindex="-1"[^>]*role="alert"/);
		expect(body).not.toContain('aria-invalid="true"');
		expect(body).not.toMatch(/<input[^>]*name="notice"[^>]*autofocus/);
		// The typed values are kept.
		expect(body).toContain('value="Lena"');
	});

	it.each([
		['booking_limit_guest', 'sind schon mehrere Buchungen offen'],
		['booking_limit_busy', 'Gerade kommen sehr viele Buchungen herein']
	] as const)('says why for %s, in place of the general failure', (key, text) => {
		const { body } = render(BookForm, { props: { view: view(), failure: { errors: { submitToken: key }, values: {} as never } } });
		expect(body).toContain(text);
		expect(body).not.toContain('Das hat nicht geklappt');
	});

	it('hides the trap field from guests, the tab order and screen readers', () => {
		const { body } = render(BookForm, { props: { view: view(), failure: null } });
		expect(body).toMatch(/<div class="visually-hidden" aria-hidden="true"><input[^>]*name="comment"[^>]*>/);
		expect(body.match(/<input[^>]*name="comment"[^>]*>/)?.[0]).toMatch(/tabindex="-1"/);
	});

	it('ties the purpose line, and an error before it, to a guest field (TextField aria-describedby)', () => {
		const input = (body: string) => body.match(/<input[^>]*id="book-lastName"[^>]*>/)?.[0] ?? '';
		const plain = render(BookForm, { props: { view: view(), failure: null } }).body;
		expect(input(plain)).toContain('aria-describedby="book-lastName-purpose"');
		expect(plain).toContain('id="book-lastName-purpose"');
		expect(plain).not.toContain('id="book-lastName-error"');

		const values = { firstName: 'Lena', lastName: '', street: 'Seestrasse 1', postalCode: '6204', city: 'Sempach', email: 'lena@example.ch', mobile: '079 123 45 67', adult: '', privacy: 'on', terms: 'on', duration: '90' };
		const failed = render(BookForm, { props: { view: view(), failure: { errors: { lastName: 'field_required', adult: 'consent_required' }, values } } }).body;
		expect(input(failed)).toContain('aria-describedby="book-lastName-error book-lastName-purpose"');
		expect(failed).toContain('id="book-lastName-error"');
		expect(failed).toContain('id="book-lastName-purpose"');

		// The boxes: the unticked one has its error, the ticked ones stay ticked.
		const box = (name: string) => failed.match(new RegExp(`<input[^>]*id="book-${name}"[^>]*>`))?.[0] ?? '';
		expect(box('adult')).toContain('aria-describedby="book-adult-error"');
		expect(box('adult')).not.toContain(' checked');
		expect(box('terms')).toContain(' checked');
	});

	it('links the privacy statement and the terms in a new tab, and says what is booked at what price', () => {
		const { body } = render(BookForm, { props: { view: view(), failure: null } });
		for (const page of ['datenschutz', 'agb']) {
			expect(body).toContain(`<a href="https://luegiseesauna.ch/${page}.html" target="_blank" rel="noopener"`);
		}
		expect(body).toContain('Ich buche verbindlich für 18:00 Uhr zum Preis von 35 CHF.');
	});
});
