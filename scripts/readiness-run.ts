// The work of `npm run readiness` (Story 5.5; scripts/readiness.ts runs it): the open items' lines
// and the exit status, from the raw env and the existing database at DATABASE_PATH (migrated first,
// like `set-admin-password`; a path with no database behind it is reported, never created). Never
// throws and never prints a value, a path or a stack.
import { existsSync } from 'node:fs';
import { envItem } from '#lib/domain/index.ts';
import { envGaps } from '#lib/server/env-parse.ts';
import { createDb, openDatabase } from '#lib/server/db/index.ts';
import { applyMigrations } from '#lib/server/db/migrate.ts';
import { loadReadiness, readinessLine } from '#lib/server/readiness.ts';
import type { Instant } from '#lib/time/index.ts';

export type ReadinessRunResult = { status: 0 | 1; stdout: string };

/** An error's code for the line, never its message (which can carry the path). */
function errorCode(error: unknown): string {
	const code = (error as { code?: unknown } | null)?.code;
	return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,40}$/.test(code) ? code : 'error';
}

/**
 * One line per open item and status 1, or "ready" and status 0. A production env value that
 * `getEnv` would refuse is named, not a crash. `slots` replaces the content pages' placeholder
 * slots and `now` the clock (tests).
 */
export function readinessRun(
	source: Record<string, string | undefined>,
	options: { slots?: string[]; now?: Instant } = {}
): ReadinessRunResult {
	const env = envGaps(source, source.NODE_ENV);
	const envOnly = (reason: string) => [...env.map((gap) => readinessLine(envItem(gap))), reason];
	const path = source.DATABASE_PATH?.trim();
	const now = options.now ?? Temporal.Now.instant().toString({ smallestUnit: 'second' });
	let lines: string[];
	if (!path) {
		lines = envOnly('DATABASE_PATH missing: the settings could not be read');
	} else if (!existsSync(path)) {
		lines = envOnly('DATABASE_PATH points to no database: the settings could not be read');
	} else {
		try {
			const sqlite = openDatabase(path);
			try {
				const db = createDb(sqlite);
				applyMigrations(db);
				lines = loadReadiness(now, { db, env, slots: options.slots }).map(readinessLine);
			} finally {
				sqlite.close();
			}
		} catch (error) {
			// A fixed line with the code: never the message, the path or a stack trace.
			lines = envOnly(`The settings could not be read (${errorCode(error)}).`);
		}
	}
	if (lines.length === 0) return { status: 0, stdout: 'ready\n' };
	return { status: 1, stdout: lines.map((line) => `${line}\n`).join('') };
}
