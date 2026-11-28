// Test only (Story 5.6): a migrated database for a test. Never imported by app code
// (fixtures.test.ts checks).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// Tests set up their own database; app code reaches the db only through commands and queries.
// eslint-disable-next-line no-restricted-imports
import { createDb, openDatabase, type Db } from '../db/index.ts';
// eslint-disable-next-line no-restricted-imports
import { applyMigrations, MIGRATIONS_FOLDER } from '../db/migrate.ts';

export type { Db };
export type Sqlite = ReturnType<typeof openDatabase>;
export type TestDb = { sqlite: Sqlite; db: Db };

function migrated(path: string): TestDb {
	const sqlite = openDatabase(path);
	const db = createDb(sqlite);
	applyMigrations(db, MIGRATIONS_FOLDER);
	return { sqlite, db };
}

/** A migrated in-memory database. */
export function memoryDb(): TestDb {
	return migrated(':memory:');
}

/** A migrated `app.sqlite` in a new temp folder, so a second connection can open the same file. */
export function fileDb(prefix: string): TestDb & { dir: string } {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	return { dir, ...migrated(join(dir, 'app.sqlite')) };
}

/** Closes a `fileDb` and removes its folder. */
export function removeFileDb({ dir, sqlite }: { dir: string; sqlite: Sqlite }): void {
	sqlite.close();
	rmSync(dir, { recursive: true, force: true });
}

/** A second connection to a `fileDb`, for races. */
export function secondConnection(dir: string): TestDb {
	const sqlite = openDatabase(join(dir, 'app.sqlite'));
	return { sqlite, db: createDb(sqlite) };
}
