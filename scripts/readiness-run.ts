// The work of `npm run readiness` (Story 5.5; scripts/readiness.ts runs it): the open items' lines
// and the exit status, from the raw env and the database at DATABASE_PATH (migrated first, like
// `set-admin-password`). Never throws and never prints a value.
import { envItem } from '#lib/domain/index.ts';
import { envGaps } from '#lib/server/env-parse.ts';
import { createDb, openDatabase } from '#lib/server/db/index.ts';
import { applyMigrations } from '#lib/server/db/migrate.ts';
import { loadReadiness, readinessLine } from '#lib/server/readiness.ts';

export type ReadinessRunResult = { status: 0 | 1; stdout: string };

/**
 * One line per open item and status 1, or "ready" and status 0. A production env value that
 * `getEnv` would refuse is named, not a crash. `slots` replaces the content pages' placeholder
 * slots (tests).
 */
export function readinessRun(source: Record<string, string | undefined>, options: { slots?: string[] } = {}): ReadinessRunResult {
	const env = envGaps(source, source.NODE_ENV);
	const envOnly = (reason: string) => [...env.map((gap) => readinessLine(envItem(gap))), reason];
	const path = source.DATABASE_PATH?.trim();
	let lines: string[];
	if (!path) {
		lines = envOnly('DATABASE_PATH missing: the settings could not be read');
	} else {
		try {
			const sqlite = openDatabase(path);
			try {
				const db = createDb(sqlite);
				applyMigrations(db);
				lines = loadReadiness({ db, env, slots: options.slots }).map(readinessLine);
			} finally {
				sqlite.close();
			}
		} catch {
			// A short line, never a stack trace.
			lines = envOnly('The settings could not be read.');
		}
	}
	if (lines.length === 0) return { status: 0, stdout: 'ready\n' };
	return { status: 1, stdout: lines.map((line) => `${line}\n`).join('') };
}
