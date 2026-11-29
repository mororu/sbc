// The client time guard must stay registered: removing it from vite.config.ts fails this test. Only
// the explicit browser-test mode may drop the production origin (Story 5.6).
import { readFileSync } from 'node:fs';
import { resolveConfig } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

	/** `kit.paths.origin` as SvelteKit builds it into the server. */
	const origin = async (command: 'build' | 'serve', mode: string) => {
		const config = await resolveConfig({ configFile: 'vite.config.ts', mode }, command, mode);
		const setup = config.plugins.find((p) => p.name === 'vite-plugin-sveltekit-setup');
		const options = (setup?.api as { options?: { paths: { origin?: string } } } | undefined)?.options;
		if (!options) throw new Error('SvelteKit no longer exposes its options: adapt this test');
		return options.paths.origin;
	};

	it.each(['production', 'development', 'staging', 'test', 'browser-test', ''])('keeps the production origin in a build with mode %j', async (mode) => {
		expect(await origin('build', mode)).toBe('https://buchen.luegiseesauna.ch');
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
