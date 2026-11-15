// Story 5.6 matrix, "Guest books" (DE and EN) and "Stale offer".
import { expect, expectNoSidewaysScroll, hydrated, test } from './test.ts';

/** The worker looks for due mail about once a minute. */
const MAIL_TIMEOUT_MS = 80_000;

/** A multipart message: its boundary, and that boundary closing it at the end. */
const COMPLETE_MAIL = /boundary="([^"]+)"[\s\S]*--\1--\s*$/;

const TEXTS = {
	de: {
		day: 'Mittwoch, 13. Januar',
		row: '18:00, Kaltstart. Niemand vor dir: komm zwischen 17:20 und 17:30 und heiz ein. Buchen.',
		mobile: 'Handy',
		email: 'E-Mail',
		submit: '18:00 buchen',
		booked: 'Gebucht!',
		notice: 'Kaltstart: komm zwischen 17:20 und 17:30 und heiz ein.',
		keybox: 'Den Schlüsselcode bekommst du am',
		subject: 'Gebucht: Lueg i See Sauna',
		lang: 'de-CH'
	},
	en: {
		day: 'Wednesday, 13 January',
		row: '18:00, cold start. Nobody before you: come between 17:20 and 17:30 and light the fire. Book.',
		mobile: 'Mobile',
		email: 'Email',
		submit: 'Book 18:00',
		booked: 'Booked!',
		notice: 'Cold start: come between 17:20 and 17:30 and light the fire.',
		keybox: "You'll get the keybox code on",
		subject: 'Booked: Lueg i See Sauna',
		lang: 'en'
	}
} as const;

for (const locale of ['de', 'en'] as const) {
	const text = TEXTS[locale];
	test(`a guest books a start time and sees the confirmation with the notice (${locale})`, async ({ app, page }) => {
		test.setTimeout(MAIL_TIMEOUT_MS + 60_000);
		await page.goto('/');
		await hydrated(page);
		if (locale === 'en') await page.getByRole('link', { name: 'English', exact: true }).click();
		await expect(page.locator('html')).toHaveAttribute('lang', text.lang);
		await hydrated(page);

		await page.getByRole('link', { name: text.day }).click();
		await expect(page).toHaveURL(/\/day\/2027-01-13$/);
		await expectNoSidewaysScroll(page);
		await page.getByRole('link', { name: text.row, exact: true }).click();
		await expect(page).toHaveURL(/\/book\/2027-01-13\/1800/);
		await expectNoSidewaysScroll(page);
		await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Lena Muster');
		await page.getByRole('textbox', { name: text.email, exact: true }).fill(`lena.${locale}@example.ch`);
		await page.getByRole('textbox', { name: text.mobile, exact: true }).fill('079 123 45 67');
		await page.getByRole('button', { name: text.submit }).click();

		await expect(page).toHaveURL(/\/booked\/[\w-]{22}$/);
		const main = page.getByRole('main');
		await expect(main.getByRole('heading', { level: 1, name: text.booked })).toBeVisible();
		await expect(main.getByText(text.notice, { exact: true })).toBeVisible();
		await expect(main.getByText(text.keybox)).toBeVisible();
		await expectNoSidewaysScroll(page);

		expect(app.query('select start_at, locale, name, mobile, created_at from booking')).toEqual([
			{ start_at: '2027-01-13T17:00:00Z', locale, name: 'Lena Muster', mobile: '+41791234567', created_at: '2027-01-12T09:00:00Z' }
		]);
		// One mail, in the sink, to this guest: the confirmation in the booking's language.
		// The worker writes the file in place: wait until it holds the whole message, up to the closing boundary.
		await expect.poll(() => app.mails().join('\n'), { timeout: MAIL_TIMEOUT_MS }).toMatch(COMPLETE_MAIL);
		const mails = app.mails();
		expect(mails).toHaveLength(1);
		const [mail] = mails;
		expect(mail).toMatch(COMPLETE_MAIL);
		expect(mail).toContain(`To: lena.${locale}@example.ch`);
		expect(mail).toContain(text.subject);
		expect(mail).toContain(`Content-Language: ${locale}`);
	});
}

test('a guest whose start time was taken meanwhile gets the conflict message, focused', async ({ app, page }) => {
	await page.goto('/book/2027-01-13/1800');
	await hydrated(page);
	await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Lena Muster');
	await page.getByRole('textbox', { name: 'E-Mail', exact: true }).fill('lena@example.ch');
	await page.getByRole('textbox', { name: 'Handy', exact: true }).fill('079 123 45 67');
	app.addBooking({ start: '2027-01-13T17:00:00Z', name: 'Tom Brunner' });
	await page.getByRole('button', { name: '18:00 buchen' }).click();

	const alert = page.getByRole('alert').filter({ hasText: '18:00 ist gerade weggegangen.' });
	await expect(alert).toBeVisible();
	await expect(alert).toBeFocused();
	await expect(page).toHaveTitle(/^Fehler: /);
	await expect(page).toHaveURL(/\/day\/2027-01-13$/);
	// The day as it is now: 18:00 is taken, nothing was booked for this guest.
	await expect(page.getByText('18:00 bis 19:00, belegt')).toBeAttached();
	expect(app.query('select name from booking')).toEqual([{ name: 'Tom Brunner' }]);
});
