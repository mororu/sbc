// Story 5.6 matrix, "Port or build fails": a server that cannot start fails the run with its log and
// leaves no temp data behind. (A failing build stops `npm run test:browser` before any test; the
// script's shape is pinned in scripts/vite-config.test.ts.)
import { createServer, type AddressInfo } from 'node:net';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { startApp } from './app.ts';

test('a port in use fails the start with the server log and removes the temp data', async () => {
	const taken = createServer();
	await new Promise<void>((resolve) => taken.listen(0, '127.0.0.1', resolve));
	// A prefix of its own, so the folders of tests running beside this one do not count.
	const marker = mkdtempSync(join(tmpdir(), 'sauna-browser-fail-'));
	try {
		const prefix = `${basename(marker)}-run-`;
		const { port } = taken.address() as AddressInfo;
		await expect(startApp({ port, prefix })).rejects.toThrow(/Server log:[\s\S]*EADDRINUSE/);
		expect(readdirSync(tmpdir()).filter((f) => f.startsWith(prefix))).toEqual([]);
	} finally {
		taken.close();
		rmSync(marker, { recursive: true, force: true });
	}
});
