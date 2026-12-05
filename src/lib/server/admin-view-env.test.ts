// Story 5.5 review: the admin home with a production env gap (the readiness item names the variable)
// and with a readiness lookup that throws (logged with its code; the rest of the home still loads).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EnvGap } from './env-parse.ts';
import { loadAdminHome } from './admin-view.ts';
import { memoryDb, type Db, type Sqlite } from '#lib/server/test/db.ts';

const env = vi.hoisted(() => ({ gaps: [] as { name: string; problem: string }[] }));
vi.mock('#lib/server/env.ts', async () => (await import('#lib/server/test/env.ts')).mockEnv(() => null, () => env.gaps as EnvGap[]));

const NOW = '2027-01-12T09:00:00Z';
let sqlite: Sqlite;
let db: Db;

beforeEach(() => {
	({ sqlite, db } = memoryDb());
	env.gaps = [];
});

afterEach(() => {
	sqlite.close();
	vi.restoreAllMocks();
});

describe('loadAdminHome: env and failures (Story 5.5)', () => {
	it('shows a production env gap as an item that names the variable, without a link', () => {
		env.gaps = [
			{ name: 'SMTP_PASS', problem: 'missing' },
			{ name: 'DEV_NOW', problem: 'not_allowed' }
		];
		const items = loadAdminHome('de', NOW, db).readiness?.items ?? [];
		expect(items.slice(-2)).toEqual([
			{ text: 'SMTP_PASS fehlt in der Server-Umgebung', href: null },
			{ text: 'DEV_NOW darf im Betrieb nicht gesetzt sein', href: null }
		]);
		expect(loadAdminHome('en', NOW, db).readiness?.items.at(-1)).toEqual({ text: 'DEV_NOW must not be set in production', href: null });
	});

	it('a readiness lookup that throws is logged with its code and leaves the message out; the home still loads', () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		sqlite.exec('alter table season rename column confirmed_at to gone');
		const home = loadAdminHome('de', NOW, db);
		expect(home.readiness).toBeNull();
		expect(home.warning).toBe('Der Versand läuft nicht.');
		expect(home.next.heading).toBe('Nächste Buchungen');
		expect(logged.mock.calls).toEqual([['[admin] readiness check failed: SQLITE_ERROR']]);
	});
});
