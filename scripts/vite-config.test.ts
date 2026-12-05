// The client time guard must stay registered: removing it from vite.config.ts fails this test. Only
// the explicit browser-test mode may drop the production origin (Story 5.6). The CSP is the same in
// every build and allows the theme script of app.html by its hash (Story 5.4).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolveConfig } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { THEME_SCRIPT_HASH } from '../src/lib/server/csp.ts';
import viteConfig from '../vite.config.ts';

/** The options each call of adapter-node got when `vite.config.ts` is evaluated in this test. */
const adapterOptions = vi.hoisted(() => [] as { out?: string }[]);
vi.mock('@sveltejs/adapter-node', () => ({
	default: (options: { out?: string } = {}) => {
		adapterOptions.push(options);
		return { name: 'mock-adapter', adapt: async () => {} };
	}
}));

afterEach(() => {
	adapterOptions.length = 0;
});

describe('vite.config.ts', () => {
	it('registers the client-time-guard plugin for builds', async () => {
		const config = await resolveConfig({ configFile: 'vite.config.ts' }, 'build', 'production');
		expect(config.plugins.map((p) => p.name)).toContain('client-time-guard');
	});

	type KitOptions = { paths: { origin?: string }; csp: { mode: string; directives: Record<string, string[] | boolean | undefined> } };
	/** The kit options as SvelteKit builds them into the server. */
	const kit = async (command: 'build' | 'serve', mode: string) => {
		const config = await resolveConfig({ configFile: 'vite.config.ts', mode }, command, mode);
		const setup = config.plugins.find((p) => p.name === 'vite-plugin-sveltekit-setup');
		const options = (setup?.api as { options?: KitOptions } | undefined)?.options;
		if (!options) throw new Error('SvelteKit no longer exposes its options: adapt this test');
		return options;
	};
	const origin = async (command: 'build' | 'serve', mode: string) => (await kit(command, mode)).paths.origin;

	it('knows the hash of the theme script in app.html', () => {
		const scripts = [...readFileSync('src/app.html', 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
		expect(scripts).toHaveLength(1);
		const hash = `sha256-${createHash('sha256').update(scripts[0]).digest('base64')}`;
		expect(THEME_SCRIPT_HASH, 'the theme script in src/app.html changed: put its new hash into src/lib/server/csp.ts').toBe(hash);
	});

	it.each([
		['build', 'production'],
		['build', 'browser'],
		['serve', 'development']
	] as const)('sends the strict CSP in %s with mode %j', async (command, mode) => {
		const { csp } = await kit(command, mode);
		expect(csp.mode).toBe('auto');
		// SvelteKit fills in every directive it knows; those left unset are undefined or false, and not sent.
		const set = Object.fromEntries(Object.entries(csp.directives).filter(([, value]) => value !== undefined && value !== false));
		expect(set).toEqual({
			'default-src': ['self'],
			'script-src': ['self', THEME_SCRIPT_HASH],
			'style-src': ['self', 'unsafe-inline'],
			'object-src': ['none'],
			'base-uri': ['self'],
			'form-action': ['self'],
			'frame-ancestors': ['none']
		});
	});

	it.each(['production', 'development', 'staging', 'test', 'browser-test', ''])('keeps the production origin in a build with mode %j', async (mode) => {
		expect(await origin('build', mode)).toBe('https://buchen.luegiseesauna.ch');
	});

	it.each(['production', 'browser'])('inlines no asset as a data: URL in a build with mode %j (the CSP allows only the own origin)', async (mode) => {
		const config = await resolveConfig({ configFile: 'vite.config.ts', mode }, 'build', mode);
		expect(config.build.assetsInlineLimit).toBe(0);
	});

	it('has no fixed origin in the browser-test build and in the dev server', async () => {
		expect(await origin('build', 'browser')).toBeUndefined();
		expect(await origin('serve', 'development')).toBeUndefined();
	});

	it.each([
		['browser', 'build-browser'],
		['production', 'build'],
		['development', 'build'],
		['staging', 'build'],
		['', 'build']
	])('writes a build with mode %j to %s', (mode, folder) => {
		(viteConfig as (env: { command: 'build'; mode: string }) => unknown)({ command: 'build', mode });
		// `build` is adapter-node's default.
		expect(adapterOptions.map((o) => o.out ?? 'build')).toEqual([folder]);
	});

	it('removes the old build, builds before the browser tests, stops on a failing build, and leaves them out of npm test', () => {
		const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };
		expect(scripts['test:browser']).toBe('rm -rf build-browser && vite build --mode browser && playwright test --config browser/playwright.config.ts');
		expect(scripts.build).toBe('vite build');
		expect(scripts.test).toBe('npm run test:unit -- --run');
		expect(scripts['test:unit']).toBe('vitest');
	});
});
