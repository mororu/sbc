// For the restore test (Story 5.3): rows and digests of the tables a restore must bring back, and the
// guest key of a known test email read from stdin. Run from the app's root folder, in production in the
// container (deploy notes, "Backup and restore"):
//   printf '%s\n' 'TEST-EMAIL' | sudo docker compose exec -T app npm run -s backup:summary
// Without input on stdin the guest key line is left out. Reads the database only.
import { getEnv } from '#lib/server/env.ts';
import { backupSummary } from './backup-summary-run.ts';

function fail(message: string): never {
	process.stderr.write(`${message}\n`);
	process.exit(1);
}

if (process.argv.length > 2) fail('backup:summary takes no argument; the email comes on stdin.');

async function readEmail(): Promise<string | null> {
	if (process.stdin.isTTY) return null;
	const chunks: Buffer[] = [];
	for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
	const text = Buffer.concat(chunks).toString('utf8').trim();
	return text === '' ? null : text;
}

let env;
try {
	env = getEnv();
} catch {
	fail('The env is missing or invalid: the app would not start either.');
}
const email = await readEmail();
try {
	process.stdout.write(`${backupSummary(env.databasePath, env.guestKeySecret, email).join('\n')}\n`);
} catch (error) {
	fail(`The summary could not be made: ${error instanceof Error ? error.message.split('\n')[0] : 'unknown error'}`);
}
