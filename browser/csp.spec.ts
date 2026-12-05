// Story 5.4 matrix, "Any page", "Error page" (also for an error in a hook), "Stored dark theme" and
// "Forms and dialogs": the app's Content-Security-Policy on every page, and the pages working under it. test.ts fails every test of
// the suite on a CSP violation; these tests go through the pages the story names.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Page, Response } from '@playwright/test';
import { expect, hydrated, signIn, test } from './test.ts';

/** The hash of the theme script as it is in app.html now: the header must allow exactly this one. */
const THEME_HASH = (() => {
	const [script, ...more] = [...readFileSync('src/app.html', 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
	if (!script || more.length > 0) throw new Error('app.html must have exactly one inline script');
	return `'sha256-${createHash('sha256').update(script).digest('base64')}'`;
})();

const POLICY = {
	'default-src': ["'self'"],
	'script-src': ["'self'", THEME_HASH, 'NONCE'],
	'style-src': ["'self'", "'unsafe-inline'"],
	'object-src': ["'none'"],
	'base-uri': ["'self'"],
	'form-action': ["'self'"],
	'frame-ancestors': ["'none'"]
};

/** Set by Caddy only (the website's `(sicherheit)` snippet), never by the app. */
const CADDY_HEADERS = ['strict-transport-security', 'x-content-type-options', 'referrer-policy'];

/** The response's CSP as directives, with SvelteKit's per-response nonce written as NONCE. */
async function policyOf(response: Response): Promise<Record<string, string[]>> {
	const headers = await response.headersArray();
	const csp = headers.filter((h) => h.name.toLowerCase() === 'content-security-policy');
	expect(csp, `one CSP header on ${response.url()}`).toHaveLength(1);
	expect(headers.filter((h) => CADDY_HEADERS.includes(h.name.toLowerCase())).map((h) => h.name)).toEqual([]);
	expect(headers.filter((h) => h.name.toLowerCase() === 'content-security-policy-report-only')).toEqual([]);
	return Object.fromEntries(
		csp[0].value
			.split(';')
			.map((part) => part.trim().split(/\s+/))
			.filter(([name]) => name)
			.map(([name, ...sources]) => [name, sources.map((s) => (/^'nonce-[A-Za-z0-9+/]+=*'$/.test(s) ? 'NONCE' : s))])
	);
}

for (const locale of ['de', 'en'] as const) {
	test(`every page, error pages included, sends the CSP and none of Caddy's headers (${locale})`, async ({ app, page }) => {
		const id = app.addBooking({ start: '2027-01-13T15:00:00Z', name: 'Anna Meier', email: 'anna@example.ch', mobile: '+41791111111' });
		const [{ public_id }] = app.query<{ public_id: string }>('select public_id from booking where id = ?', id);
		// Signing in speaks German; the language comes after it.
		await signIn(page, app, '/admin');
		await page.context().addCookies([{ name: 'PARAGLIDE_LOCALE', value: locale, url: app.url }]);
		const check = async (path: string, status = 200) => {
			const response = (await page.goto(path))!;
			expect(response.status(), path).toBe(status);
			expect(await policyOf(response), path).toEqual(POLICY);
			await expect(page.locator('html')).toHaveAttribute('lang', locale === 'de' ? 'de-CH' : 'en');
			await hydrated(page);
		};

		for (const path of ['/', '/day/2027-01-13', '/book/2027-01-13/1800', `/booked/${public_id}`, '/info', '/privacy', '/imprint']) await check(path);
		await check('/nothing-here', 404);
		for (const path of ['/admin', '/admin/day/2027-01-13', `/admin/booking/${id}`, '/admin/blocks', '/admin/blocks/new', '/admin/settings']) await check(path);
		await check('/admin/nothing-here', 404);
		await page.context().clearCookies({ name: /session/ });
		await check('/admin/login');
		// A page whose data cannot be read: the error page of a 500.
		app.run('alter table season rename to season_away');
		await check('/', 500);
		await check('/day/2027-01-13', 500);
	});
}

test('an error in a hook (the session check cannot read its table) answers 500 with the CSP', async ({ app, page }) => {
	await signIn(page, app, '/admin');
	app.run('alter table admin_session rename to admin_session_away');
	const response = (await page.goto('/admin/settings'))!;
	expect(response.status()).toBe(500);
	// Not rendered by SvelteKit, so without its nonce: there is no script on the page.
	expect(await policyOf(response)).toEqual({ ...POLICY, 'script-src': ["'self'", THEME_HASH] });
	await expect(page.getByRole('heading', { level: 1, name: 'Das hat nicht geklappt.' })).toBeVisible();
	await expect(page).toHaveTitle('Fehler · Lueg i See Sauna');
	expect(app.log()).toContain('no such table: admin_session');
});

const BACKGROUND = { light: 'rgb(255, 243, 235)', dark: 'rgb(15, 38, 34)' };

/**
 * Loads `path` and checks that the stored theme was on <html> when <body> was parsed, so before the
 * first paint and long before the app's own scripts ran, and that the page is drawn in it.
 */
async function loadInTheme(page: Page, path: string, theme: 'light' | 'dark'): Promise<void> {
	await page.goto(path);
	expect(await page.evaluate(() => (window as unknown as { themeAtBody?: string }).themeAtBody), path).toBe(theme);
	await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
	await hydrated(page);
	expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), path).toBe(BACKGROUND[theme]);
}

for (const [theme, device] of [
	['dark', 'light'],
	['light', 'dark']
] as const) {
	test(`a stored ${theme} theme is applied before first paint, and forms and dialogs work, on a ${device} device`, async ({ app, page }) => {
		await page.emulateMedia({ colorScheme: device });
		// Each document notes the theme on <html> at the moment its <body> appears.
		await page.addInitScript(() => {
			new MutationObserver((_, observer) => {
				if (!document.body) return;
				observer.disconnect();
				(window as unknown as { themeAtBody?: string }).themeAtBody = document.documentElement.dataset.theme ?? 'none';
			}).observe(document, { childList: true, subtree: true });
		});
		await page.goto('/');
		await page.evaluate((value) => localStorage.setItem('theme', value), theme);

		// The guest: day view, booking form, booking, confirmation.
		await loadInTheme(page, '/day/2027-01-13', theme);
		await loadInTheme(page, '/book/2027-01-13/1800', theme);
		await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Lena Muster');
		await page.getByRole('textbox', { name: 'E-Mail', exact: true }).fill('lena@example.ch');
		await page.getByRole('textbox', { name: 'Handy', exact: true }).fill('079 123 45 67');
		await page.getByRole('button', { name: '18:00 buchen' }).click();
		await expect(page).toHaveURL(/\/booked\/[\w-]{22}$/);
		await expect(page.getByRole('heading', { level: 1, name: 'Gebucht!' })).toBeVisible();
		await loadInTheme(page, new URL(page.url()).pathname, theme);

		// The admin: home, the impact dialog and a deletion through it, settings and a save.
		await signIn(page, app, '/admin');
		await loadInTheme(page, '/admin', theme);
		const [{ id }] = app.query<{ id: number }>('select id from booking');
		await loadInTheme(page, `/admin/booking/${id}`, theme);
		await page.getByRole('main').getByRole('button', { name: 'Buchung löschen' }).first().click();
		const dialog = page.getByRole('dialog', { name: 'Buchung löschen?' });
		await expect(dialog).toBeVisible();
		await dialog.getByRole('button', { name: 'Buchung löschen' }).click();
		await expect(page).toHaveURL(/\/admin\/day\/2027-01-13$/);
		expect(app.query('select deleted_at from booking where id = ?', id)).toEqual([{ deleted_at: '2027-01-12T09:00:00Z' }]);

		await loadInTheme(page, '/admin/settings', theme);
		const contact = page.getByRole('region', { name: 'Kontaktadresse' });
		await contact.getByRole('textbox', { name: 'E-Mail' }).fill('kontakt@example.ch');
		await contact.getByRole('button', { name: 'Speichern' }).click();
		await expect(contact.getByText('Gespeichert.')).toBeVisible();
		expect(app.query('select admin_contact from setting')).toEqual([{ admin_contact: 'kontakt@example.ch' }]);
	});
}
