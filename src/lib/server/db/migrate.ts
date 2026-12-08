// Applies the committed SQL migrations. Called once from hooks.server.ts `init`, before any request.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { getDb, type Db } from './index.ts';

/**
 * Relative to the app's working directory (the repo root in development). The production
 * image must ship this folder at the same path relative to where it starts the server.
 */
export const MIGRATIONS_FOLDER = 'src/lib/server/db/migrations';

export function applyMigrations(db: Db = getDb(), folder: string = MIGRATIONS_FOLDER): void {
	if (!existsSync(join(folder, 'meta', '_journal.json'))) {
		throw new Error(`No migrations found at ${resolve(folder)}. Start the app from its root folder.`);
	}
	// drizzle runs the pending migrations in one transaction, where `PRAGMA foreign_keys` is a no-op,
	// so a table rebuild (create, copy, drop, rename) of a table other tables reference would fail.
	// SQLite's own recipe: keys off around the change, then `foreign_key_check` before they go back on.
	const client = db.$client;
	const enforced = client.pragma('foreign_keys', { simple: true }) === 1;
	if (enforced) client.pragma('foreign_keys = OFF');
	try {
		migrate(db, { migrationsFolder: folder });
		const broken = client.pragma('foreign_key_check') as unknown[];
		if (broken.length > 0) throw new Error(`The migrations left ${broken.length} broken foreign key reference(s).`);
	} finally {
		if (enforced) client.pragma('foreign_keys = ON');
	}
}
