// For the restore test (Story 5.3): rows and digests of the tables a restore must bring back, and the
// guest key of a known test email. Run from the app's root folder, in production in the container
// (deploy notes, "Backup and restore"):
//   sudo docker compose exec -T app node scripts/backup-summary.ts
//   printf '%s\n' 'TEST-EMAIL' | sudo docker compose exec -T app node scripts/backup-summary.ts --guest-key
// Only with --guest-key is stdin read: one line, the email. Reads the database only.
import { getEnv } from '#lib/server/env.ts';
import { backupSummary } from './backup-summary-run.ts';

function fail(message: string): never {
	process.stderr.write(`${message}\n`);
	process.exit(1);
}

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--guest-key')) fail('The only option is --guest-key; the email then comes on stdin.');

/** One line from stdin, piped: never waits for a terminal. */
async function readEmail(): Promise<string> {
	if (process.stdin.isTTY) fail('--guest-key reads the email from a pipe: printf \'%s\\n\' \'TEST-EMAIL\' | …');
	const chunks: Buffer[] = [];
	for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
	const text = Buffer.concat(chunks).toString('utf8').trim();
	if (text === '' || /[\r\n]/.test(text)) fail('--guest-key needs exactly one email on stdin, on one line.');
	return text;
}

let env;
try {
	env = getEnv();
} catch {
	fail('The env is missing or invalid: the app would not start either.');
}
const email = args.length === 1 ? await readEmail() : null;
try {
	process.stdout.write(`${backupSummary(env.databasePath, env.guestKeySecret, email).join('\n')}\n`);
} catch (error) {
	fail(`The summary could not be made: ${error instanceof Error ? error.message.split('\n')[0] : 'unknown error'}`);
}
