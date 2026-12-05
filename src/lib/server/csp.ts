// The Content-Security-Policy of the app (Story 5.4), in one place. vite.config.ts hands it to
// SvelteKit (`kit.csp`), which sends it with every page it renders and adds the nonce of its own inline
// script per response. hooks.server.ts sends the same policy, without a nonce, with the few responses
// SvelteKit does not render: an error thrown in a hook. HSTS, nosniff and Referrer-Policy come from
// Caddy only (the website's `(sicherheit)` snippet); Caddy sets no CSP for buchen.
import type { sveltekit } from '@sveltejs/kit/vite';
/**
 * The sha256 of the inline theme script in src/app.html (UX-DR10). When the script changes, this must
 * change with it, or the browser blocks the script: scripts/vite-config.test.ts fails until it does.
 */
export const THEME_SCRIPT_HASH = 'sha256-T2Mcg8DZ+ZtlP8Be/TnKVZmPykig5ki7TKMTpCnEoHM=';

/** SvelteKit's type of `kit.csp.directives`, which it does not export by name. */
type Directives = NonNullable<NonNullable<NonNullable<Parameters<typeof sveltekit>[0]>['csp']>['directives']>;

/** Only the app's own origin; nothing here names another one. */
export const CSP_DIRECTIVES = {
	'default-src': ['self'],
	// No 'unsafe-inline' for scripts: the theme script in app.html is allowed by its hash.
	'script-src': ['self', THEME_SCRIPT_HASH],
	// Style attributes need 'unsafe-inline': app.html's `<div style="display: contents">` and the style
	// attribute of SvelteKit's route announcer, which Svelte creates from an HTML template on the client.
	// A nonce or hash would turn 'unsafe-inline' off, and browsers without `style-src-attr` would then
	// block both. Styles cannot run code.
	'style-src': ['self', 'unsafe-inline'],
	'object-src': ['none'],
	'base-uri': ['self'],
	'form-action': ['self'],
	'frame-ancestors': ['none']
} satisfies Directives;

/** The policy as a header value, keywords and hashes quoted as SvelteKit writes them; no nonce. */
export function cspHeader(): string {
	return Object.entries(CSP_DIRECTIVES)
		.map(([name, sources]) => [name, ...sources.map((source) => `'${source}'`)].join(' '))
		.join('; ');
}
