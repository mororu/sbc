// Sends one test email in German and English (Story 5.2). Run from the app's root folder:
//   npm run mail:test -- <address>
// Production (in the container: `docker compose exec app npm run mail:test -- <address>`) sends over
// SMTP with the app's settings; everywhere else the email goes to the local mail sink. Prints
// `accepted`, `refused` or `transient` with the reason; exit 0 only for accepted. No outbox row, no
// booking, and never a value of the env.
import type { Env } from '#lib/server/env.ts';
import { getEnv } from '#lib/server/env.ts';
import { mailTest, type MailTestResult } from './mail-test-run.ts';

let env: Env;
try {
	env = getEnv();
} catch {
	// The message can name a value (DEV_NOW); the app's own start says what is wrong.
	process.stderr.write('The env is missing or invalid: the app would not start either. Nothing was sent.\n');
	process.exit(1);
}
let result: MailTestResult;
try {
	result = await mailTest(process.argv.slice(2), { env, now: Temporal.Now.instant().toString({ smallestUnit: 'second' }) });
} catch {
	// mailTest catches the send itself; this is the rest (rendering the email, say). No stack trace.
	result = { status: 1, stdout: 'transient error\n', stderr: 'The test email could not be sent. Nothing was sent.\n' };
}
process.stdout.write(result.stdout);
process.stderr.write(result.stderr);
process.exit(result.status);
