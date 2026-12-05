// The work of `npm run backup:db` (Story 5.3): an online copy of the live database, checked before it
// counts. scripts/backup.sh runs it in the app container, then takes the copy to the host.
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { BUSY_TIMEOUT_MS } from '#lib/server/db/index.ts';

/** `app-20261204T021500Z.sqlite`: the UTC time of the copy. */
export const COPY_NAME = /^app-\d{8}T\d{6}Z\.sqlite$/;
const PARTIAL = '.partial';
/** All remaining pages in one step: one read transaction, which in WAL mode never blocks a writer. */
const ALL_PAGES = 0x7fffffff;

export class IntegrityError extends Error {}

/** The backup folder of a database: `backups` next to it (`/data/backups` in the container). */
export const backupDir = (databasePath: string) => join(dirname(databasePath), 'backups');

/** `2026-12-04T02:15:00Z` → `app-20261204T021500Z.sqlite`. */
export function copyName(now: string): string {
	const stamp = Temporal.Instant.from(now).toString({ smallestUnit: 'second' }).replace(/[-:]/g, '');
	return `app-${stamp}.sqlite`;
}

function removeWithSidecars(path: string): void {
	for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(`${path}${suffix}`, { force: true });
}

async function sha256(path: string): Promise<string> {
	const hash = createHash('sha256');
	for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
	return hash.digest('hex');
}

export type Copy = { path: string; sha256: string; bytes: number };

/**
 * Copies `source` with SQLite's online backup API into `dir`, makes the copy one self-contained file
 * (no WAL) and runs `PRAGMA integrity_check` on it. Only a copy that passes gets its final name; on any
 * failure (a full disk included) nothing of this run is left. A plain copy never outlives its night:
 * every earlier copy and partial file in `dir` (a run that was killed, a host that never took its copy)
 * is removed first, and scripts/backup.sh deletes the new one once it is on the host.
 */
export async function backupDatabase(source: string, dir: string, now: string, digest: (path: string) => Promise<string> = sha256): Promise<Copy> {
	if (!existsSync(source)) throw new Error(`There is no database at ${source}.`);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	removeLeftovers(dir);
	const path = join(dir, copyName(now));
	const partial = `${path}${PARTIAL}`;
	try {
		// Read-only: the copy can never change the live database. Its locks wait at most the busy timeout.
		const live = new Database(source, { readonly: true, fileMustExist: true });
		try {
			live.pragma(`busy_timeout = ${BUSY_TIMEOUT_MS}`);
			await live.backup(partial, { progress: () => ALL_PAGES });
		} finally {
			live.close();
		}
		const copy = new Database(partial);
		try {
			// The copy says WAL like its source; as a backup it must be a single file.
			const mode = copy.pragma('journal_mode = DELETE', { simple: true });
			if (mode !== 'delete') throw new Error(`The copy could not leave WAL mode (got "${String(mode)}").`);
			const rows = copy.pragma('integrity_check') as { integrity_check: string }[];
			if (rows.length !== 1 || rows[0].integrity_check !== 'ok') {
				throw new IntegrityError(`The integrity check of the copy failed (${rows.length} problem${rows.length === 1 ? '' : 's'}).`);
			}
		} finally {
			copy.close();
		}
		renameSync(partial, path);
		return { path, sha256: await digest(path), bytes: statSync(path).size };
	} catch (error) {
		removeWithSidecars(partial);
		removeWithSidecars(path);
		throw error;
	}
}

/** Every copy and partial file of earlier runs; returns their names. */
export function removeLeftovers(dir: string): string[] {
	const left = readdirSync(dir).filter((f) => f.startsWith('app-') && (COPY_NAME.test(f.replace(/(\.partial)?(-wal|-shm|-journal)?$/, '')) || f.includes(PARTIAL)));
	for (const file of left) rmSync(join(dir, file), { force: true });
	return left;
}
