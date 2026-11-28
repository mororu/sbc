// Browser tests (Story 5.6, retro P3): `npm run test:browser`. Chromium only, with the Google Chrome
// installed on the machine (`channel: 'chrome'`), so no browser is ever downloaded.
import { defineConfig } from '@playwright/test';

export default defineConfig({
	testDir: '.',
	outputDir: './results',
	// Every test starts its own server on its own database (see app.ts), so they can run side by side.
	fullyParallel: true,
	workers: 4,
	forbidOnly: true,
	retries: 0,
	reporter: 'list',
	timeout: 60_000,
	expect: { timeout: 10_000 },
	use: {
		actionTimeout: 15_000,
		channel: 'chrome',
		// The app listens on 127.0.0.1 only: `localhost` must never mean another address of this machine.
		launchOptions: { args: ['--host-resolver-rules=MAP localhost 127.0.0.1'] },
		locale: 'de-CH',
		timezoneId: 'Europe/Zurich',
		colorScheme: 'light',
		screenshot: 'only-on-failure',
		// No traces or videos: they would hold the generated admin password.
		trace: 'off',
		video: 'off'
	},
	projects: [
		{ name: 'phone-360', use: { viewport: { width: 360, height: 740 } } },
		{ name: 'desktop-1280', use: { viewport: { width: 1280, height: 800 } } }
	]
});
