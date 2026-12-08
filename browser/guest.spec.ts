// Story 5.6 matrix, "Guest books" (DE and EN) and "Stale offer". Story 5.7 matrix, "Page title",
// "Header" and "Font missing", on guest and admin pages.
import type { CDPSession, Page } from '@playwright/test';
import { expect, expectNoSidewaysScroll, hydrated, signIn, test } from './test.ts';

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
		keybox: 'Die Zugangscodes (Schlüsselbox und Zahlenschloss) bekommst du am',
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
		keybox: "You'll get the access codes (keybox and combination lock) on",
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

const BRAND = 'Lueg i See Sauna';

/** The fonts the browser really drew the first match of `selector` with; `web`: loaded from a file of the page. */
async function drawnFonts(cdp: CDPSession, selector: string): Promise<{ name: string; web: boolean }[]> {
	const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
	const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
	const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
	return fonts.map((font) => ({ name: font.familyName, web: font.isCustomFont }));
}

async function cdpSession(page: Page): Promise<CDPSession> {
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('DOM.enable');
	await cdp.send('CSS.enable');
	return cdp;
}

for (const locale of ['de', 'en'] as const) {
	test(`every page title ends in the brand (${locale})`, async ({ app, page }) => {
		const id = app.addBooking({ start: '2027-01-13T15:00:00Z', name: 'Anna Meier', email: 'anna@example.ch', mobile: '+41791111111' });
		const [{ public_id }] = app.query<{ public_id: string }>('select public_id from booking where id = ?', id);
		await signIn(page, app, '/admin');
		await page.getByRole('link', { name: locale === 'en' ? 'English' : 'Deutsch', exact: true }).click();
		await expect(page.locator('html')).toHaveAttribute('lang', TEXTS[locale].lang);

		const guest = ['/', '/day/2027-01-13', '/book/2027-01-13/1800', `/booked/${public_id}`, '/nothing-here'];
		const admin = ['/admin', '/admin/day/2027-01-13', `/admin/booking/${id}`, '/admin/blocks', '/admin/blocks/new', '/admin/settings'];
		const titles: string[] = [];
		const collect = async (path: string) => {
			await page.goto(path);
			await expect(page).toHaveTitle(new RegExp(`^.+ · ${BRAND}$`));
			titles.push(await page.title());
		};
		for (const path of [...guest, ...admin]) await collect(path);
		await page.context().clearCookies({ name: /session/ });
		await collect('/admin/login');
		await expect(page).toHaveURL(/\/admin\/login$/);
		expect(new Set(titles).size).toBe(titles.length);
	});
}

test('pages show the logo, the favicons and the Manrope font, all from the own origin', async ({ app, page }) => {
	const fonts: string[] = [];
	page.on('response', (response) => {
		if (response.request().resourceType() === 'font') fonts.push(`${response.status()} ${new URL(response.url()).origin}`);
	});
	const expectBrand = async () => {
		const brand = page.getByRole('banner').getByRole('link', { name: BRAND, exact: true });
		await expect(brand).toBeVisible();
		const logo = brand.locator('img');
		// Decorative: the name beside it is the link's only name.
		await expect(logo).toHaveAttribute('alt', '');
		await expect(logo).toBeVisible();
		expect(await logo.evaluate((img: HTMLImageElement) => new URL(img.src).origin)).toBe(app.url);
		await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(96);
	};

	await page.goto('/');
	await expectBrand();
	await page.evaluate(() => document.fonts.ready);
	const cdp = await cdpSession(page);
	for (const selector of ['.brand', 'h1']) {
		const drawn = await drawnFonts(cdp, selector);
		expect(drawn.length).toBeGreaterThan(0);
		// The file names itself by its thinnest weight ("Manrope ExtraLight"); each weight used is one entry.
		expect(drawn.filter((font) => !font.web || !/^Manrope\b/.test(font.name))).toEqual([]);
	}
	expect(new Set(fonts)).toEqual(new Set([`200 ${app.url}`]));
	// One variable file draws every weight of the design, none is made up by the browser.
	expect(await page.evaluate(() => [...document.fonts].map((face) => `${face.family.replace(/["']/g, '')} ${face.weight} ${face.status}`))).toEqual(['Manrope 200 800 loaded']);
	const widths = await page.evaluate(() =>
		[200, 300, 400, 500, 600, 700, 800].map((weight) => {
			const text = document.createElement('span');
			text.style.cssText = `position: absolute; white-space: nowrap; font: ${weight} 100px var(--font)`;
			text.textContent = 'Lueg i See Sauna';
			document.body.append(text);
			const { width } = text.getBoundingClientRect();
			text.remove();
			return width;
		})
	);
	expect(new Set(widths).size).toBe(widths.length);

	const icons = await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll((links) => links.map((link) => (link as HTMLLinkElement).href));
	expect(icons.map((href) => new URL(href).pathname)).toEqual(['/favicon.png', '/apple-touch-icon.png']);
	for (const href of [...icons, `${app.url}/favicon.ico`]) {
		expect(new URL(href).origin).toBe(app.url);
		const response = await page.request.get(href);
		expect(response.status()).toBe(200);
		expect(response.headers()['content-type']).toMatch(/^image\//);
	}

	await signIn(page, app, '/admin');
	await expectBrand();
});

test('without the font file the page uses the system font and still works', async ({ page }) => {
	let blocked = 0;
	await page.route(
		(url) => url.pathname.endsWith('.woff2'),
		(route) => {
			blocked += 1;
			return route.abort();
		}
	);
	await page.goto('/');
	await hydrated(page);
	await page.evaluate(() => document.fonts.ready);
	expect(blocked).toBeGreaterThan(0);
	const cdp = await cdpSession(page);
	const fonts = await drawnFonts(cdp, '.brand');
	expect(fonts.length).toBeGreaterThan(0);
	expect(fonts.filter((font) => font.web || font.name.startsWith('Manrope'))).toEqual([]);
	expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toMatch(/^Manrope, -apple-system, .*sans-serif$/);
	await expect(page.getByRole('link', { name: BRAND, exact: true })).toBeVisible();
	await expectNoSidewaysScroll(page);
	await page.getByRole('link', { name: TEXTS.de.day }).click();
	await page.getByRole('link', { name: TEXTS.de.row, exact: true }).click();
	await expect(page.getByRole('button', { name: TEXTS.de.submit })).toBeVisible();
	await expectNoSidewaysScroll(page);
});

/** Text-only zoom, as a browser setting does it: every text is drawn at twice its size, boxes are not. */
async function doubleText(page: Page): Promise<void> {
	await page.evaluate(() => {
		const sizes = [...document.querySelectorAll<HTMLElement>('body, body *')].map((element) => [element, parseFloat(getComputedStyle(element).fontSize)] as const);
		for (const [element, size] of sizes) element.style.fontSize = `${size * 2}px`;
	});
}

for (const colorScheme of ['light', 'dark'] as const) {
	for (const zoom of [100, 200]) {
		test(`the header fits at 320 px with ${zoom} % text (${colorScheme})`, async ({ app, page }) => {
			await page.setViewportSize({ width: 320, height: 640 });
			await page.emulateMedia({ colorScheme });
			const check = async () => {
				await hydrated(page);
				await page.evaluate(() => document.fonts.ready);
				if (zoom === 200) await doubleText(page);
				const banner = page.getByRole('banner');
				const brand = banner.getByRole('link', { name: BRAND, exact: true });
				const parts = [
					brand.locator('img'),
					brand,
					banner.getByRole('link', { name: 'Deutsch', exact: true }),
					banner.getByRole('link', { name: 'English', exact: true }),
					banner.getByRole('button')
				];
				for (const part of parts) {
					await expect(part).toBeVisible();
					// Nothing is cut off inside its box …
					expect(await part.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
				}
				// … and the boxes are inside the window and do not cover each other (the logo is in the brand).
				const boxes = await Promise.all(parts.map(async (part) => (await part.boundingBox())!));
				for (const box of boxes) {
					expect(box.x).toBeGreaterThanOrEqual(0);
					expect(box.x + box.width).toBeLessThanOrEqual(320);
				}
				// The smaller logo of narrow phones; never squeezed.
				expect(boxes[0].width).toBe(32);
				expect(boxes[0].height).toBe(32);
				const apart = boxes.slice(1);
				for (const [i, a] of apart.entries()) {
					for (const b of apart.slice(i + 1)) {
						const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
						expect(overlap).toBe(false);
					}
				}
				await expectNoSidewaysScroll(page);
			};
			await page.goto('/');
			await check();
			await page.goto('/admin/login');
			await check();
			await signIn(page, app, '/admin');
			await check();
		});
	}
}

for (const width of [360, 375, 390, 399, 400, 412]) {
	test(`the header is one row at ${width} px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 740 });
		for (const path of ['/', '/admin/login']) {
			await page.goto(path);
			await hydrated(page);
			await page.evaluate(() => document.fonts.ready);
			await expectNoSidewaysScroll(page);
			const brand = (await page.locator('.app-header .brand').boundingBox())!;
			const controls = (await page.locator('.app-header .controls').boundingBox())!;
			// One row: their middles agree, and the switches stay to the right of the name.
			expect(Math.abs(brand.y + brand.height / 2 - (controls.y + controls.height / 2))).toBeLessThan(6);
			expect(controls.x).toBeGreaterThanOrEqual(brand.x + brand.width);
			expect(controls.x + controls.width).toBeLessThanOrEqual(width);
		}
	});
}
