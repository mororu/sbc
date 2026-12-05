// recordJobOutcome (Story 5.5, retro D3): one BEGIN IMMEDIATE transaction of its own, run by the
// worker after each scheduled job. A failure sets the job's `failing_since` to `now` unless it is
// already set (so it keeps the first failure since the last success); a success clears it. It
// touches only that job's row: never the heartbeat or the other job.
import { sql } from 'drizzle-orm';
import type { Instant } from '#lib/time/index.ts';
import { now as clockNow } from '../clock.ts';
import { getDb, type Db } from '../db/index.ts';
import { jobHealth, type JOBS } from '../db/schema.ts';

export function recordJobOutcome(
	job: (typeof JOBS)[number],
	outcome: 'ok' | 'failed',
	options: { now?: Instant; db?: Db } = {}
): { ok: true } {
	const db = options.db ?? getDb();
	const now = options.now ?? clockNow();
	const failingSince = outcome === 'failed' ? now : null;
	const run = db.$client.transaction(() => {
		db.insert(jobHealth)
			.values({ job, failingSince })
			.onConflictDoUpdate({
				target: jobHealth.job,
				// A repeated failure keeps the first one.
				set: { failingSince: outcome === 'failed' ? sql`coalesce(${jobHealth.failingSince}, ${now})` : null }
			})
			.run();
		return { ok: true as const };
	});
	return run.immediate();
}
