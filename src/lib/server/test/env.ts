// Test only (Story 5.6): the env module for `vi.mock('#lib/server/env.ts', …)`. Imports types only:
// the database module reads the mocked env, so importing it here would go in a circle.
import type { Env } from '../env.ts';
import type { EnvGap } from '../env-parse.ts';

export const TEST_ENV: Env = {
	production: false,
	databasePath: ':memory:',
	guestKeySecret: 'test-only',
	mailTransport: 'sink',
	smtp: null,
	devNow: null
};

/**
 * `getEnv` over an in-memory database, with `now` read on every call; `gaps` are the production env
 * gaps the readiness check sees (none by default), also read on every call.
 */
export function mockEnv(now: () => string | null, gaps: () => EnvGap[] = () => []): { getEnv: () => Env; readEnvGaps: () => EnvGap[] } {
	return { getEnv: () => ({ ...TEST_ENV, devNow: now() }), readEnvGaps: gaps };
}
