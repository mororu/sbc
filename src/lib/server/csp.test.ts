// The app's CSP as hooks.server.ts sends it with an error thrown in a hook (Story 5.4).
import { describe, expect, it } from 'vitest';
import { CSP_DIRECTIVES, cspHeader, THEME_SCRIPT_HASH } from './csp.ts';

describe('cspHeader', () => {
	it('writes the directives as SvelteKit does, without a nonce', () => {
		expect(cspHeader()).toBe(
			`default-src 'self'; script-src 'self' '${THEME_SCRIPT_HASH}'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`
		);
	});

	it('names only keywords and hashes, which it may quote, and no other origin', () => {
		const sources = Object.values(CSP_DIRECTIVES).flat();
		expect(sources.filter((s) => !/^(self|none|unsafe-inline|sha256-[A-Za-z0-9+/]+=*)$/.test(s))).toEqual([]);
	});
});
