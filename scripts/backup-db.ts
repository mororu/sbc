// An online copy of the database for the nightly backup (Story 5.3). Run from the app's root folder,
// in production in the container: `docker exec sauna-booking-app-1 npm run -s backup:db`
// (scripts/backup.sh does that). Writes `backups/app-<UTC time>.sqlite` next to DATABASE_PATH while the
// app keeps serving, checks it with `PRAGMA integrity_check`, and prints `<path> <sha256>`. Exit 1 with
// one line and nothing left behind when the copy cannot be made or fails the check.
import { getEnv } from '#lib/server/env.ts';
import { backupDatabase, backupDir } from './backup-db-run.ts';

function fail(message: string): never {
	process.stderr.write(`Backup failed: ${message} Nothing was kept.\n`);
	process.exit(1);
}

if (process.argv.length > 2) fail('backup:db takes no argument.');

let databasePath: string;
try {
	databasePath = getEnv().databasePath;
} catch {
	fail('The env is missing or invalid: the app would not start either.');
}

try {
	const copy = await backupDatabase(databasePath, backupDir(databasePath), Temporal.Now.instant().toString({ smallestUnit: 'second' }));
	process.stdout.write(`${copy.path} ${copy.sha256}\n`);
} catch (error) {
	// One short line, never a stack trace. SQLite's messages name no value of the data.
	const message = error instanceof Error ? error.message.split('\n')[0] : 'unknown error';
	fail(/[.!?]$/.test(message) ? message : `${message}.`);
}
