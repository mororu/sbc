import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { clientTimeGuard } from './scripts/client-time-guard.ts';
import { BOOKING_ORIGIN } from './src/lib/content/website.ts';
import { CSP_DIRECTIVES } from './src/lib/server/csp.ts';

/** `vite build --mode browser`: the build the browser tests run on localhost, never deployed (see README). */
const BROWSER_TEST_MODE = 'browser';

export default defineConfig(({ command, mode }) => ({
	build: {
		// Every asset as a file of the own origin, never a `data:` URL: the CSP allows images, fonts and
		// styles from 'self' only (Story 5.4).
		assetsInlineLimit: 0
	},
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// Its own folder, so a browser-test build never takes the place of the deployable one.
			adapter: adapter(command === 'build' && mode === BROWSER_TEST_MODE ? { out: 'build-browser' } : {}),
			paths: {
				// The production origin: the app lives on the subdomain buchen.luegiseesauna.ch,
				// the apex domain serves the static website. Only set for builds: in `vite dev` the request origin
				// is localhost, and a fixed origin would make SvelteKit's CSRF check reject forms. The same
				// holds for the browser-test build; every other build keeps the production origin.
				origin: command === 'build' && mode !== BROWSER_TEST_MODE ? BOOKING_ORIGIN : undefined
			},
			// The Content-Security-Policy of every page (Story 5.4), from src/lib/server/csp.ts. SvelteKit sends
			// it as a header and adds the nonce of its own inline hydration script per response ('auto':
			// nonces, as no page is prerendered).
			csp: { mode: 'auto', directives: CSP_DIRECTIVES }
		}),

		paraglideVitePlugin({
			project: './project.inlang',
			outdir: './src/lib/paraglide',
			emitTsDeclarations: true,
			// Cookie first, then the browser's preferred language, then German. No URL prefixes.
			// Keep in sync with the `i18n:types` script in package.json.
			strategy: ['cookie', 'preferredLanguage', 'baseLocale']
		}),

		// Fails the build if src/lib/time (Temporal) ends up in a client chunk (AD-9).
		clientTimeGuard()
	],
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}', 'scripts/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			}
		]
	}
}));
