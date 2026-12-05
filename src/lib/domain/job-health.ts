// Scheduled-job health (Story 5.5, retro D3): whether the analytics snapshot or the contact purge
// has kept failing, from its `job_health.failing_since`. The admin home warns per job. Pure: `now`
// is always a parameter.
import { minutesBetween, type Instant } from '#lib/time/index.ts';

/** A job is failing once it has failed on every run for this many minutes. */
export const JOB_FAILING_MIN = 15;

/** `failing`: the first failure since the last success is at least 15 minutes old; else `ok`. */
export function jobHealth(failingSince: Instant | null, now: Instant): 'ok' | 'failing' {
	return failingSince !== null && minutesBetween(failingSince, now) >= JOB_FAILING_MIN ? 'failing' : 'ok';
}
