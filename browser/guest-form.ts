// Fills in the guest's part of the booking form.
import type { Page } from '@playwright/test';

const LABELS = {
	de: { firstName: 'Vorname', lastName: 'Nachname', street: 'Adresse', postalCode: 'PLZ', city: 'Ort', email: 'E-Mail', mobile: 'Handy' },
	en: { firstName: 'First name', lastName: 'Last name', street: 'Address', postalCode: 'Postcode', city: 'Town', email: 'Email', mobile: 'Mobile' }
} as const;

/** Lena Muster, with every box ticked. The place lookup is answered here: a test asks no other host. */
export async function fillGuest(page: Page, email: string, locale: 'de' | 'en' = 'de'): Promise<void> {
	await page.route('**/places/*', (route) => route.fulfill({ json: { places: ['Sempach'] } }));
	const labels = LABELS[locale];
	const field = (name: keyof typeof labels) => page.locator('form.book').getByLabel(labels[name], { exact: true });
	await field('firstName').fill('Lena');
	await field('lastName').fill('Muster');
	await field('street').fill('Seestrasse 1');
	await field('postalCode').fill('6204');
	await field('city').fill('Sempach');
	await field('email').fill(email);
	await field('mobile').fill('079 123 45 67');
	for (const box of ['adult', 'privacy', 'terms']) await page.locator(`#book-${box}`).check();
}
