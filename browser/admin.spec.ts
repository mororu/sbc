// Story 5.6 matrix, "Admin deletes" and "Admin calls"; Story 5.4 matrix, "Heartbeat".
import { expect, expectNoSidewaysScroll, hydrated, signIn, test } from './test.ts';

const HOT = '{"heat":"hot","earliest":null,"latest":null}';

test('an admin signs in and deletes a booking through the impact dialog', async ({ app, page }) => {
	// Tomorrow: Anna 16:00–17:00, Tom right behind her, told "hot".
	const anna = app.addBooking({ start: '2027-01-13T15:00:00Z', name: 'Anna Meier', email: 'anna@example.ch', mobile: '+41791111111' });
	app.run('update setting set heat_notices = 1');
	const tom = app.addBooking({ start: '2027-01-13T16:15:00Z', name: 'Tom Brunner', email: 'tom@example.ch', mobile: '+41792222222', lastTold: HOT });
	await signIn(page, app, `/admin/booking/${anna}`);
	await expectNoSidewaysScroll(page);

	const open = page.getByRole('main').getByRole('button', { name: 'Buchung löschen' }).first();
	const dialog = page.getByRole('dialog', { name: 'Buchung löschen?' });
	const cancel = dialog.getByRole('button', { name: 'Abbrechen' });
	await open.click();
	await expect(dialog).toBeVisible();
	await expect(dialog).toContainText('Anna Meier');
	await expect(dialog).toContainText('Tom');
	// Focus starts on the harmless button.
	await expect(cancel).toBeFocused();

	// The browser itself returns the focus first; the page's own close handler runs after it. Check
	// the focus only once both are done.
	await dialog.evaluate((element) => {
		element.addEventListener('close', () => setTimeout(() => element.setAttribute('data-closed', ''), 100), { once: true });
	});
	await page.keyboard.press('Escape');
	await expect(dialog).toBeHidden();
	await expect(page.locator('dialog[data-closed]')).toBeAttached();
	await expect(open).toBeFocused();
	expect(app.query('select deleted_at from booking where id = ?', anna)).toEqual([{ deleted_at: null }]);

	await open.click();
	await expect(cancel).toBeFocused();
	await dialog.getByRole('button', { name: 'Buchung löschen' }).click();
	await expect(page).toHaveURL(/\/admin\/day\/2027-01-13$/);
	const main = page.getByRole('main');
	await expect(main.getByRole('heading', { level: 1 })).toBeFocused();
	await expect(main.locator(`a[href="/admin/booking/${tom}"]`).filter({ visible: true }).first()).toBeVisible();
	await expect(main.locator(`a[href="/admin/booking/${anna}"]`)).toHaveCount(0);
	expect(app.query('select deleted_at from booking where id = ?', anna)).toEqual([{ deleted_at: '2027-01-12T09:00:00Z' }]);
});

test('the admin day table fits at 1024 px', async ({ app, page }) => {
	await page.setViewportSize({ width: 1024, height: 768 });
	// Ordinary lengths: a long email address widens the table beyond the page (deferred work, Story 5.7).
	app.run('update setting set heat_notices = 1');
	const lena = app.addBooking({ start: '2027-01-13T10:00:00Z', name: 'Lena Huber', email: 'lena@example.ch', mobile: '+41791234567', lastTold: HOT });
	app.addOutbox(lena, 'keybox', 'accepted', '2027-01-12T10:00:00Z');
	app.addBooking({ start: '2027-01-13T15:00:00Z', name: 'Anna Meier', email: 'anna.meier@example.ch', mobile: '+41791111111' });
	app.addBooking({ start: '2027-01-13T16:15:00Z', name: 'Tom Brunner', email: 'tom@example.ch', mobile: '+41792222222', lastTold: HOT });
	await signIn(page, app, '/admin/day/2027-01-13');
	await page.evaluate(() => document.fonts.ready);
	expect(await page.evaluate(() => [...document.fonts].map((face) => face.status))).toEqual(['loaded']);
	const table = page.getByRole('table', { name: /^Buchungen am/ });
	await expect(table).toBeVisible();
	await expect(table.getByRole('row')).toHaveCount(4);
	await expectNoSidewaysScroll(page);
	// Not cut off or scrolling in a box of its own either.
	const box = (await table.boundingBox())!;
	expect(box.x).toBeGreaterThanOrEqual(0);
	expect(box.x + box.width).toBeLessThanOrEqual(1024);
	expect(await table.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
});

test('an admin works the call list with "Angerufen"', async ({ app, page }) => {
	// Today: Tom was told "hot" in an accepted keybox email; nobody is before him any more.
	app.run('update setting set heat_notices = 1');
	const tom = app.addBooking({ start: '2027-01-12T16:15:00Z', name: 'Tom Brunner', email: 'tom@example.ch', mobile: '+41794123581', lastTold: HOT });
	app.addOutbox(tom, 'keybox', 'accepted', '2027-01-11T16:15:00Z');
	const ben = app.addBooking({ start: '2027-01-12T18:00:00Z', name: 'Ben Arnold', email: 'ben@example.ch', mobile: '+41794123582', lastTold: HOT });
	app.addOutbox(ben, 'keybox', 'accepted', '2027-01-11T18:00:00Z');
	await signIn(page, app, '/admin');
	await expectNoSidewaysScroll(page);

	const calls = page.getByRole('region', { name: /^Anrufliste/ });
	const heading = calls.getByRole('heading', { level: 2 });
	const badge = page.getByRole('navigation', { name: 'Admin' }).getByRole('link', { name: /Übersicht/ });
	await expect(heading).toHaveText(/Anrufliste\s*2$/);
	await expect(badge).toContainText('2 Anrufe offen');
	const entry = (name: string) => calls.getByRole('article').filter({ hasText: name });
	await expect(entry('Tom Brunner')).toContainText('Anruf nötig');

	await entry('Tom Brunner').getByRole('button', { name: 'Angerufen' }).click();
	await expect(entry('Tom Brunner')).toHaveCount(0);
	await expect(calls.getByRole('heading', { level: 3, name: /Ben Arnold/ })).toBeFocused();
	await expect(heading).toHaveText(/Anrufliste\s*1$/);
	await expect(badge).toContainText('1 Anruf offen');
	await expect(page.getByRole('status').filter({ hasText: 'Tom angerufen. Anrufliste: 1.' })).toBeVisible();

	await entry('Ben Arnold').getByRole('button', { name: 'Angerufen' }).click();
	await expect(calls.getByText('Niemand muss angerufen werden.')).toBeVisible();
	await expect(heading).toBeFocused();
	await expect(heading).toHaveText(/Anrufliste\s*0$/);
});

// Story 5.4 matrix, "Heartbeat": the drill of the deploy notes, on the app's own database.
test('a stale heartbeat warns on admin home until the next tick', async ({ app, page }) => {
	// The ticks come about once a minute; the clock stands at NOW (DEV_NOW).
	test.setTimeout(240_000);
	const beat = () => app.query<{ beat_at: string }>('select beat_at from worker_heartbeat').map((row) => row.beat_at);
	await expect.poll(beat, { timeout: 20_000 }).toEqual(['2027-01-12T09:00:00Z']);
	await signIn(page, app, '/admin');
	const warning = page.getByRole('main').getByText(/^Der Versand läuft/);
	await expect(warning).toHaveCount(0);

	// Start right after a tick, so the next one cannot come between the update and the reload: with the
	// clock standing still, a tick shows as a marker (one minute old, still healthy) written over.
	app.run("update worker_heartbeat set beat_at = '2027-01-12T08:59:00Z' where id = 1");
	await expect.poll(beat, { timeout: 90_000, intervals: [200] }).toEqual(['2027-01-12T09:00:00Z']);
	app.run("update worker_heartbeat set beat_at = '2027-01-12T08:50:00Z' where id = 1");
	await page.reload();
	await expect(warning).toHaveText('Der Versand läuft seit 09:50 nicht.');

	await expect.poll(beat, { timeout: 90_000, intervals: [1000] }).toEqual(['2027-01-12T09:00:00Z']);
	await page.reload();
	await hydrated(page);
	await expect(warning).toHaveCount(0);
});
