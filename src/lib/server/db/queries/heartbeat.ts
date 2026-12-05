// The worker heartbeat, for `workerHealth` (Story 2.5), and the per-job health, for `jobHealth`
// (Story 5.5): the admin home reads both.
import { eq } from 'drizzle-orm';
import type { Heartbeat } from '#lib/domain/index.ts';
import type { Instant } from '#lib/time/index.ts';
import { getDb, type Db } from '../index.ts';
import { jobHealth, JOBS, workerHeartbeat } from '../schema.ts';

/** The one heartbeat row, or null before the worker's first tick. */
export function getHeartbeat(db: Db = getDb()): Heartbeat | null {
	return (
		db
			.select({ beatAt: workerHeartbeat.beatAt, failingSince: workerHeartbeat.failingSince })
			.from(workerHeartbeat)
			.where(eq(workerHeartbeat.id, 1))
			.get() ?? null
	);
}

export type Job = (typeof JOBS)[number];

/** Each scheduled job's first failure since its last success, null while it succeeds or before it ran. */
export function getJobHealth(db: Db = getDb()): Record<Job, Instant | null> {
	const rows = db.select({ job: jobHealth.job, failingSince: jobHealth.failingSince }).from(jobHealth).all();
	const result: Record<Job, Instant | null> = { analytics: null, purge: null };
	for (const row of rows) result[row.job] = row.failingSince;
	return result;
}
