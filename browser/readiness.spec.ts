// Story 5.5 in the browser: the admin home's launch readiness message on a fresh database (links to
// the settings cards; saving the hours unchanged confirms them) and a failing job's warning.
import { expect, expectNoSidewaysScroll, signIn, test } from './test.ts';

test('the admin home lists the open launch items; saving the hours unchanged confirms them', async ({ app, page }) => {
	await signIn(page, app, '/admin');
	await expectNoSidewaysScroll(page);
	// The list takes the message's first line as its name; the message is no live alert.
	const message = page.getByRole('list', { name: 'Vor dem Start noch offen:' });
	await expect(message).toBeVisible();
	await expect(page.getByRole('alert').filter({ hasText: 'Vor dem Start' })).toHaveCount(0);
	await expect(message.getByRole('listitem')).toHaveText([
		'Schlüsselbox-Code fehlt',
		'Anleitung DE fehlt',
		'Anleitung EN fehlt',
		'Kontaktadresse ist noch der Platzhalter',
		/^Texte mit Platzhalter \(in messages\/de\.json und en\.json\): info_location, /,
		'Saisondaten noch nicht bestätigt: einmal speichern',
		'Betriebszeiten noch nicht bestätigt: einmal speichern'
	]);
	// The texts item names what to change; every other item links to its settings card.
	await expect(message.getByRole('link')).toHaveCount(6);

	await message.getByRole('link', { name: 'Betriebszeiten noch nicht bestätigt: einmal speichern' }).click();
	await expect(page).toHaveURL(/\/admin\/settings#settings-hours-title$/);
	const hours = page.getByRole('region', { name: 'Betriebszeiten' });
	await expect(hours.getByRole('heading', { level: 2 })).toBeInViewport();
	await hours.getByRole('button', { name: 'Speichern' }).click();
	await expect(hours.getByText('Gespeichert.')).toBeVisible();
	expect(app.query<{ open_minute: number; close_minute: number }>('select open_minute, close_minute from setting')).toEqual([{ open_minute: 600, close_minute: 1320 }]);

	await page.goto('/admin');
	await expect(message.getByRole('listitem')).toHaveCount(6);
	await expect(message).not.toContainText('Betriebszeiten');
	await expect(message).toContainText('Saisondaten noch nicht bestätigt');
});

test('a contact purge failing for 15 minutes shows its own warning until the next success', async ({ app, page }) => {
	// The worker's first tick has recorded both jobs; the next one is a minute away.
	await expect.poll(() => app.query('select job from job_health').length).toBe(2);
	const setPurge = (failingSince: string | null) =>
		app.query("update job_health set failing_since = ? where job = 'purge' returning job", failingSince);
	setPurge('2027-01-12T08:45:00Z');
	await signIn(page, app, '/admin');
	const warning = page.getByRole('alert').filter({ hasText: 'Seit 09:45 klappt das Löschen der Gästedaten nicht' });
	await expect(warning).toHaveText('Seit 09:45 klappt das Löschen der Gästedaten nicht: Sie bleiben länger gespeichert als versprochen.');
	await expect(page.getByRole('alert').filter({ hasText: 'Auswertung' })).toHaveCount(0);

	setPurge(null);
	await page.reload();
	await expect(page.getByRole('list', { name: 'Vor dem Start noch offen:' })).toBeVisible();
	await expect(warning).toHaveCount(0);
});
