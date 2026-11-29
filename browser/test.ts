// The test object of the browser tests: `app` is the running app, `page` is opened on it.
import { test as base, expect, type Page } from '@playwright/test';
import { startApp, type App } from './app.ts';

export { expect };

export const test = base.extend<{ app: App }>({
	// eslint-disable-next-line no-empty-pattern -- Playwright reads the fixture's dependencies from here
	app: async ({}, use, testInfo) => {
		const app = await startApp();
		try {
			await use(app);
			if (testInfo.status !== testInfo.expectedStatus) console.error(`Server log of "${testInfo.title}":\n${app.log()}`);
		} finally {
			await app.stop();
		}
	},
	// The pages must work with the app alone: a request to another host, from any page of the context,
	// is blocked and fails the test.
	context: async ({ app, context }, use) => {
		const foreign: string[] = [];
		await context.route(
			(url) => url.origin !== app.url,
			(route) => {
				foreign.push(route.request().url());
				return route.abort();
			}
		);
		await context.routeWebSocket(/.*/, (socket) => {
			foreign.push(socket.url());
			void socket.close();
		});
		await use(context);
		expect(foreign).toEqual([]);
	},
	serviceWorkers: 'block',
	baseURL: async ({ app }, use) => use(app.url),
	// The app takes its scheme from this header (PROTOCOL_HEADER), as behind a proxy.
	extraHTTPHeaders: { 'x-forwarded-proto': 'http' }
});

/** Waits until the page is hydrated: the theme switch stays hidden without JavaScript. */
export async function hydrated(page: Page): Promise<void> {
	await expect(page.getByRole('button', { name: /^(Dunkles Design|Dark mode)$/ })).toBeVisible();
}

/** Fails when the page is wider than the window (only the date strip may scroll sideways). */
export async function expectNoSidewaysScroll(page: Page): Promise<void> {
	const { content, width } = await page.evaluate(() => ({
		content: document.documentElement.scrollWidth,
		width: document.documentElement.clientWidth
	}));
	expect(content).toBeLessThanOrEqual(width);
}

export async function signIn(page: Page, app: App, to: string): Promise<void> {
	await page.goto(to);
	await page.getByLabel('Passwort').fill(app.adminPassword);
	await page.getByRole('button', { name: 'Anmelden' }).click();
	await page.waitForURL((url) => url.pathname === to);
	await hydrated(page);
}
