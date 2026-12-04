import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { clientTimeGuard } from './scripts/client-time-guard.ts';

/** `vite build --mode browser`: the build the browser tests run on localhost, never deployed (see README). */
const BROWSER_TEST_MODE = 'browser';

/**
 * The sha256 of the inline theme script in src/app.html (UX-DR10). When the script changes, this must
 * change with it, or the browser blocks the script: scripts/vite-config.test.ts fails until it does.
 */
export const THEME_SCRIPT_HASH = 'sha256-T2Mcg8DZ+ZtlP8Be/TnKVZmPykig5ki7TKMTpCnEoHM=';

export default defineConfig(({ command, mode }) => ({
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
				origin: command === 'build' && mode !== BROWSER_TEST_MODE ? 'https://buchen.luegiseesauna.ch' : undefined
			},
			// The Content-Security-Policy of every page (Story 5.4). SvelteKit sends it as a header and adds
			// the nonce of its own inline hydration script per response ('auto': nonces, as no page is
			// prerendered). HSTS, nosniff and Referrer-Policy come from Caddy only (the website's
			// `(sicherheit)` snippet); Caddy sets no CSP for buchen. Nothing here names another origin.
			csp: {
				mode: 'auto',
				directives: {
					'default-src': ['self'],
					// No 'unsafe-inline' for scripts: the theme script in app.html is allowed by its hash.
					'script-src': ['self', THEME_SCRIPT_HASH],
					// Style attributes need 'unsafe-inline': app.html's `<div style="display: contents">`
					// and the style attribute of SvelteKit's route announcer, which Svelte creates from an
					// HTML template on the client. A nonce or hash would turn 'unsafe-inline' off, and
					// browsers without `style-src-attr` would then block both. Styles cannot run code.
					'style-src': ['self', 'unsafe-inline'],
					'object-src': ['none'],
					'base-uri': ['self'],
					'form-action': ['self'],
					'frame-ancestors': ['none']
				}
			}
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
