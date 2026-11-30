// The SQLite connection. Importable only by src/lib/server/commands and src/lib/server/db/queries
// (AD-2); hooks.server.ts is the one other user: the boot-time migration, and `closeDb` at shutdown.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { getEnv } from '../env.ts';
import * as schema from './schema.ts';

/** How long a writer waits for the lock before SQLITE_BUSY (AD-18). */
export const BUSY_TIMEOUT_MS = 5000;

/** The drizzle database, with the raw connection for BEGIN IMMEDIATE transactions (AD-3). */
export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

/** Opens a SQLite file in WAL mode with a busy timeout and foreign keys on. */
export function openDatabase(path: string): Database.Database {
	if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
	const sqlite = new Database(path);
	const mode = sqlite.pragma('journal_mode = WAL', { simple: true });
	if (path !== ':memory:' && mode !== 'wal') {
		sqlite.close();
		throw new Error(`SQLite at ${path} could not switch to WAL mode (got "${mode}").`);
	}
	sqlite.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`);
	sqlite.pragma('foreign_keys = ON');
	// Erased contact data (FR-28, Story 4.2) is overwritten with zeros, not just unlinked.
	sqlite.pragma('secure_delete = ON');
	return sqlite;
}

export function createDb(sqlite: Database.Database): Db {
	// Same casing as drizzle.config.ts: camelCase keys in schema.ts map to snake_case columns.
	return drizzle(sqlite, { schema, casing: 'snake_case' });
}

let cached: Db | undefined;

/** The app's database, opened on first use at DATABASE_PATH. */
export function getDb(): Db {
	cached ??= createDb(openDatabase(getEnv().databasePath));
	return cached;
}

/**
 * Writes the WAL back into the database file and closes the connection, if one is open, so a clean
 * stop leaves nothing to replay (Story 5.1). Throws when the checkpoint fails or another connection kept
 * it from finishing, but closes first; the WAL then stays and the next start replays it.
 */
export function closeDb(): void {
	const db = cached;
	if (!db) return;
	cached = undefined;
	try {
		const [result] = db.$client.pragma('wal_checkpoint(TRUNCATE)') as { busy: number }[];
		if (result?.busy !== 0) throw new Error('The WAL checkpoint did not finish');
	} finally {
		db.$client.close();
	}
}
