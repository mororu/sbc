// The launch readiness check (Story 5.5). Run from the app's root folder:
//   npm run readiness    → one line per open item and exit 1, or "ready" and exit 0
// In production it runs in the container: `docker compose exec app npm run readiness`. The work is
// in scripts/readiness-run.ts. It prints what to fix, never a value.
import { existsSync } from 'node:fs';
import { readinessRun } from './readiness-run.ts';

// As the app does (src/lib/server/env.ts): .env only outside production, values already set win.
if (process.env.NODE_ENV !== 'production' && existsSync('.env')) process.loadEnvFile('.env');

const result = readinessRun(process.env);
process.stdout.write(result.stdout);
process.exitCode = result.status;
