// `npm run backup:check`: the nightly backup of Story 5.3 on the dev machine, end to end in Docker.
// It builds the app image from the working tree, starts `app` with the compose file, and runs
// scripts/backup.sh and scripts/backup-secrets.sh unchanged in a throwaway "host" container (Alpine with
// bash, docker-cli, rclone, age, sqlite) that reaches the app container through the Docker socket. The
// remote is an rclone `local` remote on a volume: nothing goes to Swiss Backup or any S3. The age keys and
// all secrets are made for the run; everything of its own is removed afterwards (also after Ctrl-C).
// The restore runs the block of deploy/README.md marked `backup-check: fetch`, and the restored app is
// started with deploy/restore.compose.yml.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
// Random and of fixed length: the clean-up finds everything of this run, and of no other, by this name.
const PROJECT = `sauna-backup-check-${randomBytes(5).toString('hex')}`;
const RESTORE_PROJECT = `${PROJECT}-restore`;
const APP_IMAGE = `${PROJECT}-app:1`;
const HOST_IMAGE = `${PROJECT}-host:1`;
const APP = `${PROJECT}-app-1`;
const HOST_BASE = 'alpine:3.24';
const REMOTE = 'swissbackup:/remote/bucket';
const RETENTION_DAYS = 30;
const BUSY_TIMEOUT_MS = 5000;
const TEST_EMAIL = 'restore.test@backup-check.invalid';
const ADMIN_PASSWORD = `backup check ${randomBytes(9).toString('hex')}`;
const DAY = 86_400_000;

const args = process.argv.slice(2);
if (args.length > 0) throw new Error(`Unknown argument: ${args.join(' ')}`);

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

const results: { row: string; name: string; ok: boolean }[] = [];

function check(row: string, name: string, ok: boolean, detail: unknown = ''): boolean {
	results.push({ row, name, ok });
	const text = typeof detail === 'string' ? detail : JSON.stringify(detail);
	console.log(`${ok ? 'ok  ' : 'FAIL'} [${row}] ${name}${text ? `: ${text.slice(0, 600)}` : ''}`);
	return ok;
}

const note = (text: string) => console.log(`note ${text}`);

// ---------------------------------------------------------------------------
// Processes
// ---------------------------------------------------------------------------

type Result = { code: number; out: string; stdout: string };
type Options = { input?: string; timeout?: number; env?: NodeJS.ProcessEnv; cleanup?: boolean };

class Interrupted extends Error {}
let interrupted = false;
const children = new Set<ChildProcess>();

/** A small env: nothing of the developer's shell may stand in for a missing variable. */
const baseEnv = (): NodeJS.ProcessEnv => ({ PATH: process.env.PATH, HOME: process.env.HOME, DOCKER_HOST: process.env.DOCKER_HOST, BACKUP_CHECK_IMAGE: APP_IMAGE });

/** Runs a command to its end. Not `spawnSync`: that would hold back Ctrl-C until the whole run is over. */
function run(file: string, command: string[], { input = '', timeout = 180_000, env = {}, cleanup = false }: Options = {}): Promise<Result> {
	if (interrupted && !cleanup) return Promise.reject(new Interrupted('interrupted'));
	return new Promise((done, reject) => {
		const child = spawn(file, command, { cwd: ROOT, env: { ...baseEnv(), ...env }, detached: cleanup });
		children.add(child);
		let out = '';
		let stdout = '';
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			child.kill('SIGKILL');
		}, timeout);
		for (const stream of [child.stdout, child.stderr]) {
			stream.setEncoding('utf8');
			stream.on('data', (chunk: string) => {
				out += chunk;
				if (stream === child.stdout) stdout += chunk;
			});
		}
		child.stdin.on('error', () => {});
		child.stdin.end(input);
		const end = (code: number, text = '') => {
			clearTimeout(timer);
			children.delete(child);
			if (interrupted && !cleanup) reject(new Interrupted('interrupted'));
			else done({ code, out: text + out, stdout });
		};
		child.once('error', (error) => end(-1, `${error.message}\n`));
		child.once('close', (code) => (timedOut ? end(-1, `timed out after ${timeout / 1000} s\n`) : end(code ?? -1)));
	});
}

const docker = (command: string[], options: Options = {}) => run('docker', command, options);

function must(result: Result, what: string): Result {
	if (result.code !== 0) throw new Error(`${what} failed (${result.code}):\n${result.out.slice(-4000)}`);
	return result;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function until(what: string, seconds: number, done: () => boolean | Promise<boolean>): Promise<void> {
	const end = Date.now() + seconds * 1000;
	for (;;) {
		if (await done()) return;
		if (Date.now() > end) throw new Error(`Gave up after ${seconds} s waiting for: ${what}`);
		await sleep(500);
	}
}

// ---------------------------------------------------------------------------
// The throwaway env and the compose project
// ---------------------------------------------------------------------------

const tmp = mkdtempSync(join(tmpdir(), 'sauna-backup-check-'));
const appValues: Record<string, string> = {
	// Never reached: the name does not resolve. The restored app must not even use it.
	SMTP_HOST: 'smtp.backup-check.invalid',
	SMTP_PORT: '587',
	SMTP_USER: `user-${randomBytes(6).toString('hex')}`,
	// No quote: .env holds a quote escaped, and the scan for secrets would miss that form.
	SMTP_PASS: `pa$$w#1 \\${randomBytes(8).toString('hex')}`,
	MAIL_FROM: 'noreply@backup-check.invalid',
	GUEST_KEY_SECRET: randomBytes(32).toString('hex')
};
const envValues: Record<string, string> = { ...appValues, ACME_EMAIL: 'ops@backup-check.invalid' };
const envText = (values: Record<string, string>) => `${Object.entries(values).map(([k, v]) => `${k}='${v.replaceAll("'", "\\'")}'`).join('\n')}\n`;
const ENV_FILE = join(tmp, 'env');
writeFileSync(ENV_FILE, envText(envValues), { mode: 0o600 });
/** What may never show in a log line, an output or the remote. */
/** A stand-in for the Swiss Backup secret in rclone's config: rclone ignores the unknown key. */
const RCLONE_DUMMY = `dummy-${randomBytes(16).toString('hex')}`;
const SECRETS = [appValues.SMTP_PASS, appValues.SMTP_USER, appValues.GUEST_KEY_SECRET, ADMIN_PASSWORD, RCLONE_DUMMY];

const composeFiles = ['-f', 'docker-compose.yml', '-f', 'scripts/backup-check/compose.yml'];
const compose = (command: string[], options: Options = {}) => docker(['compose', '-p', PROJECT, '--project-directory', ROOT, '--env-file', ENV_FILE, ...composeFiles, ...command], options);
const RESTORED_ENV = join(tmp, 'restored-env');
const restoreCompose = (command: string[], options: Options = {}) =>
	docker(['compose', '-p', RESTORE_PROJECT, '--project-directory', ROOT, '--env-file', RESTORED_ENV, '-f', 'docker-compose.yml', '-f', 'deploy/restore.compose.yml', '-f', 'scripts/backup-check/compose.yml', ...command], options);

/** Node in a container of the app image, with its modules. */
const nodeIn = (container: string, program: string, options: Options = {}) => docker(['exec', '-i', container, 'node', '--input-type=module', '-e', program], options);

// ---------------------------------------------------------------------------
// The host: the scripts as root, with docker, rclone and age
// ---------------------------------------------------------------------------

const vol = (name: string) => `${PROJECT}-${name}`;
type Host = { remote?: 'rw' | 'ro'; local?: string; env?: Record<string, string>; name?: string; detach?: boolean; keys?: boolean; work?: boolean; network?: string; shim?: 'rw' };
/** With the shims of /shim first: `SHIM=shrink|nodelete` for rclone, `SHIM_CLOCK=<seconds>` for `date -u +%s`. */
const SHIM_PATH = '/shim:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
let hostRuns = 0;
const outputs: string[] = [];

/** One run of a bash command on the "host", like cron runs the scripts. */
async function host(command: string, { remote = 'rw', local, env = {}, name, detach = false, keys = false, work = false, network, shim }: Host = {}, options: Options = {}): Promise<Result> {
	const mounts = [
		'-v', '/var/run/docker.sock:/var/run/docker.sock',
		'-v', `${vol('opt')}:/opt/sauna-booking`,
		'-v', `${join(ROOT, 'scripts')}:/opt/sauna-booking/scripts:ro`,
		'-v', `${vol('etc')}:/etc/sauna-booking`,
		'-v', `${vol('rclone')}:/root/.config/rclone`,
		'-v', `${vol('remote')}:/remote${remote === 'ro' ? ':ro' : ''}`,
		...(local ? ['--tmpfs', `/var/backups/sauna-booking:${local}`] : ['-v', `${vol('local')}:/var/backups/sauna-booking`]),
		// The private keys stand for the password manager: never on the host of the backups.
		...(keys ? ['-v', `${vol('keys')}:/keys`] : []),
		'-v', `${vol('shim')}:/shim${shim === 'rw' ? '' : ':ro'}`,
		// The "clean machine" of the restore test, with the repository's files it needs.
		...(work ? ['-v', `${vol('work')}:/work`, '-v', `${ROOT}:/src:ro`] : []),
		...(network ? ['--network', network] : [])
	];
	const environment = Object.entries({ BACKUP_REMOTE: REMOTE, APP_CONTAINER: APP, ...env }).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
	const runName = name ?? `${PROJECT}-host-${++hostRuns}`;
	const result = await docker(['run', ...(detach ? ['-d'] : ['--rm', '-i']), '--name', runName, ...mounts, ...environment, HOST_IMAGE, 'bash', '-c', command], options);
	if (result.code === -1) await docker(['rm', '-f', runName]);
	return result;
}

/** A run of a script; what it prints is kept for the scan for secrets at the end. */
const script = async (command: string, options: Host) => {
	const result = await host(command, options);
	outputs.push(result.out);
	return result;
};
const backup = (options: Host = {}) => script('bash /opt/sauna-booking/scripts/backup.sh', options);
const secrets = (flags = '', options: Host = {}) => script(`bash /opt/sauna-booking/scripts/backup-secrets.sh ${flags}`, options);

/** Every file under the remote as `path sha256`, sorted. */
async function remoteFiles(): Promise<Map<string, string>> {
	const result = must(await host('cd /remote/bucket && find . -type f -exec sha256sum {} + | sort -k 2'), 'remote listing');
	return new Map(result.stdout.trim().split('\n').filter(Boolean).map((line) => {
		const [sha, path] = line.split(/\s+/);
		return [path.replace(/^\.\//, ''), sha];
	}));
}
const dbCopies = (files: Map<string, string>) => [...files.keys()].filter((f) => /^db\/app-\d{8}T\d{6}Z\.sqlite\.age$/.test(f)).sort();
const sameFiles = (a: Map<string, string>, b: Map<string, string>) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const localFiles = async () => must(await host('ls -A /var/backups/sauna-booking'), 'local listing').stdout.trim().split('\n').filter(Boolean).sort();
const containerCopies = async (container = APP) => must(await docker(['exec', container, 'ls', '-A', '/data/backups']), 'container copies').stdout.trim().split('\n').filter(Boolean);

/** `20261204T021500Z` for a time `days` ago. */
const stampOf = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z').replace(/[-:]/g, '');
const timeOf = (stamp: string) => Date.parse(stamp.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z'));
const stampIn = (object: string) => /(\d{8}T\d{6}Z)/.exec(object)?.[1] ?? '';

/** One line of output, as cron would log it. */
const oneLine = (r: Result, pattern: RegExp) => r.out.split('\n').filter(Boolean).length === 1 && pattern.test(r.out.trim());
const FAILED = (step: string) => new RegExp(`^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ sauna-backup (db|secrets): FAILED: ${step}`);

function checkNoSecret(row: string, what: string, text: string): void {
	const found = SECRETS.findIndex((s) => text.includes(s));
	check(row, `${what}: no secret in it`, found === -1, found === -1 ? '' : `secret no. ${found}`);
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

async function buildImages(): Promise<void> {
	note('building the app image from the working tree (native platform)');
	must(await docker(['build', '-q', '-t', APP_IMAGE, '--build-arg', 'COMMIT=backup-check', '.'], { timeout: 900_000 }), 'app image build');
	const context = join(tmp, 'host');
	rmSync(context, { recursive: true, force: true });
	await run('mkdir', ['-p', context]);
	writeFileSync(join(context, 'Dockerfile'), `FROM ${HOST_BASE}\nRUN apk add --no-cache bash coreutils flock docker-cli docker-cli-compose curl rclone age sqlite\n`);
	must(await docker(['build', '-q', '-t', HOST_IMAGE, context], { timeout: 600_000 }), 'host image build');
	const versions = must(await docker(['run', '--rm', HOST_IMAGE, 'sh', '-c', 'rclone version | head -n 1; age --version']), 'versions').stdout.trim().replace(/\n/g, ', ');
	note(`host: ${HOST_BASE} with ${versions}`);
}

async function appUp(): Promise<void> {
	await until('the app to answer', 90, async () => (await appGet('/')).startsWith('200'));
}
const appGet = async (path: string, container = APP) =>
	(await nodeIn(container, `const r = await fetch('http://127.0.0.1:3000${path}', { headers: { 'x-forwarded-for': '203.0.113.7' } }).catch(() => null); console.log(r ? r.status : 0)`)).stdout.trim();

/** A season's bookings, a block, analytics records with the test email's guest key, the admin password. */
async function seed(container: string): Promise<void> {
	must(await nodeIn(container, `
		import Database from 'better-sqlite3';
		import { createHmac } from 'node:crypto';
		const db = new Database(process.env.DATABASE_PATH);
		db.pragma('busy_timeout = 5000');
		const season = db.prepare('select id from season order by id limit 1').get().id;
		const key = createHmac('sha256', process.env.GUEST_KEY_SECRET).update(${JSON.stringify(TEST_EMAIL)}, 'utf8').digest('hex');
		db.transaction(() => {
			const book = db.prepare("insert into booking (start_at, duration_min, changeover_min, created_at, season_id, party_size, locale, name, email, mobile, public_id, submit_token, deleted_at) values (?, 60, 15, '2027-01-10T09:00:00Z', ?, 2, 'de', 'Test', ?, '+41790000000', ?, ?, ?)");
			for (let i = 0; i < 3; i++) book.run('2027-01-1' + (2 + i) + 'T17:00:00Z', season, ${JSON.stringify(TEST_EMAIL)}, 'pub' + i, 'tok' + i, i === 2 ? '2027-01-11T09:00:00Z' : null);
			db.prepare("insert into block (start_at, end_at, reason) values ('2027-01-20T09:00:00Z', '2027-01-20T12:00:00Z', 'maintenance')").run();
			const record = db.prepare("insert into analytics_booking (booking_id, season_id, date, hhmm, weekday, iso_week, duration_min, party_size, heat, changeover_min, start_kind, guest_key) values (?, ?, ?, '18:00', 2, 2, 60, 2, 'hot', 15, 1, ?)");
			record.run(1, season, '2027-01-12', key);
			record.run(2, season, '2027-01-13', key);
			db.prepare("insert into analytics_day (date, season_id, open_minute, close_minute, blocks, unbooked) values ('2027-01-12', ?, 600, 1320, '[]', '[]')").run(season);
		})();
		db.close();`), 'seed');
	must(await docker(['exec', '-i', container, 'npm', 'run', '-s', 'set-admin-password'], { input: `${ADMIN_PASSWORD}\n` }), 'admin password');
}

/** The host's files: rclone's `local` remote as `swissbackup`, the age keys, the .env. */
async function setupHost(): Promise<void> {
	must(await host(`set -euo pipefail
		umask 077
		printf '[swissbackup]\\ntype = local\\nsecret_access_key = ${RCLONE_DUMMY}\\n' > /root/.config/rclone/rclone.conf
		chmod 600 /root/.config/rclone/rclone.conf
		age-keygen -o /keys/key.txt 2>/dev/null
		age-keygen -o /keys/wrong.txt 2>/dev/null
		age-keygen -y /keys/key.txt > /etc/sauna-booking/backup-recipient.txt
		chmod 644 /etc/sauna-booking/backup-recipient.txt
		cat > /opt/sauna-booking/.env
		chmod 600 /opt/sauna-booking/.env
		mkdir -p /remote/bucket
		cat > /shim/rclone <<'SHIM'
#!/bin/sh
case "\${SHIM:-}:$1" in
	shrink:moveto) /usr/bin/rclone "$@" || exit; dest=$3; truncate -s 10 "\${dest#*:}"; exit 0 ;;
	nodelete:deletefile) echo "shim: deletefile refused" >&2; exit 1 ;;
esac
exec /usr/bin/rclone "$@"
SHIM
		cat > /shim/date <<'SHIM'
#!/bin/sh
if [ -n "\${SHIM_CLOCK:-}" ] && [ "$*" = "-u +%s" ]; then echo $(( $(/bin/date -u +%s) + SHIM_CLOCK )); exit 0; fi
exec /bin/date "$@"
SHIM
		chmod 755 /shim/rclone /shim/date
		test -x /bin/date && test -x /usr/bin/rclone`, { keys: true, shim: 'rw' }, { input: envText(envValues) }), 'host setup');
}

// ---------------------------------------------------------------------------
// The matrix
// ---------------------------------------------------------------------------

async function credentials(): Promise<void> {
	const row = 'Credentials';
	const cases: [string, string, string][] = [
		['rclone config readable by others', 'chmod 644 /root/.config/rclone/rclone.conf', 'chmod 600 /root/.config/rclone/rclone.conf'],
		['recipient file of mode 600', 'chmod 600 /etc/sauna-booking/backup-recipient.txt', 'chmod 644 /etc/sauna-booking/backup-recipient.txt'],
		['the private key in the recipient file', 'cp /etc/sauna-booking/backup-recipient.txt /etc/sauna-booking/keep && cat /keys/key.txt >> /etc/sauna-booking/backup-recipient.txt', 'mv /etc/sauna-booking/keep /etc/sauna-booking/backup-recipient.txt'],
		['.env readable by others', 'chmod 644 /opt/sauna-booking/.env', 'chmod 600 /opt/sauna-booking/.env']
	];
	for (const [what, breakIt, repair] of cases) {
		must(await host(breakIt, { keys: true }), `breaking: ${what}`);
		const db = await backup();
		const env = await secrets();
		must(await host(repair), `repairing: ${what}`);
		const refused = (r: Result) => r.code !== 0 && oneLine(r, FAILED(''));
		// The database job does not read .env.
		const dbOk = what.startsWith('.env') ? db.code === 0 : refused(db);
		check(row, `${what}: refused with one line, nothing uploaded`, dbOk && refused(env), `${db.out.trim()} | ${env.out.trim()}`);
		// A test copy of the .env case went up: clear the remote for what follows.
		must(await host('rm -rf /remote/bucket/* /var/backups/sauna-booking/app-* /var/backups/sauna-booking/env.sha256'), 'clearing the remote');
	}
	const fine = await backup();
	check(row, 'with the right files the run is ok', fine.code === 0, fine.out.trim());
	must(await host('rm -rf /remote/bucket/* /var/backups/sauna-booking/*'), 'clearing the remote');
	check(row, 'a run as another user than root is refused', (await host('adduser -D someone && su someone -s /bin/bash -c "bash /opt/sauna-booking/scripts/backup.sh"')).out.includes('FAILED: run as root'));
	const leaks = must(await docker(['run', '--rm', '--entrypoint', 'sh', APP_IMAGE, '-c', 'grep -rlE "AGE-SECRET-KEY-1[0-9A-Z]{20}" /app/scripts /app/src 2>/dev/null; find / -xdev -name rclone.conf 2>/dev/null; true']), 'image scan').stdout.trim();
	check(row, 'the image holds no age private key and no rclone config', leaks === '', leaks);
	const tracked = await run('git', ['grep', '-lE', 'AGE-SECRET-KEY-1[0-9A-Z]{20}|secret_access_key *= *[A-Za-z0-9/+]{20}']);
	check(row, 'the repository holds no age private key and no S3 secret', tracked.code === 1 && tracked.stdout === '', tracked.stdout);
}

async function secretsCopy(): Promise<void> {
	const row = 'Secrets';
	const first = await secrets();
	let files = await remoteFiles();
	const secretObjects = () => [...files.keys()].filter((f) => /^secrets\/env-\d{8}T\d{6}Z\.age$/.test(f));
	check(row, 'first run: an encrypted copy is uploaded', first.code === 0 && oneLine(first, /secrets: ok: secrets\/env-/) && secretObjects().length === 1, first.out.trim());
	const scan = await host(`cd /remote/bucket && for f in secrets/*; do head -c 21 "$f"; echo; done; grep -rlF -e ${SECRETS.map((v) => `'${v.replaceAll("'", "'\\''")}'`).join(' -e ')} . || true`);
	const scanned = scan.stdout.trim().split('\n');
	check(row, 'the copy is age-encrypted; no secret of .env on the remote in plain text', scan.code === 0 && scanned.length === 1 && scanned[0] === 'age-encryption.org/v1', scanned.join(' | '));
	const again = await secrets();
	files = await remoteFiles();
	check(row, 'unchanged .env: nothing uploaded', again.code === 0 && oneLine(again, /unchanged since the last upload/) && secretObjects().length === 1, again.out.trim());
	must(await host("printf '# changed\\n' >> /opt/sauna-booking/.env"), 'changing .env');
	await sleep(1100);
	const changed = await secrets();
	files = await remoteFiles();
	check(row, 'changed .env: a new copy is uploaded', changed.code === 0 && secretObjects().length === 2, changed.out.trim());
	await sleep(1100);
	const forced = await secrets('--force');
	files = await remoteFiles();
	check(row, '--force uploads an unchanged .env', forced.code === 0 && secretObjects().length === 3, forced.out.trim());
	check(row, 'an unknown option is refused', oneLine(await secrets('--all'), FAILED('the only option is --force')));
	must(await host("printf '# changed again\\n' >> /opt/sauna-booking/.env"), 'changing .env');
	await sleep(1100);
	const down = await secrets('', { remote: 'ro' });
	const afterDown = await remoteFiles();
	check(row, 'remote down: exit ≠ 0, one line, the remote untouched', down.code !== 0 && oneLine(down, FAILED('upload of secrets/')) && sameFiles(afterDown, files), down.out.trim());
	const retried = await secrets();
	files = await remoteFiles();
	check(row, 'the next run uploads what the failed one could not', retried.code === 0 && secretObjects().length === 4, retried.out.trim());
	must(await host('rm /remote/bucket/secrets/*'), 'emptying secrets/');
	const empty = await secrets();
	files = await remoteFiles();
	check(row, 'no copy on the remote: an unchanged .env is uploaded all the same', empty.code === 0 && oneLine(empty, /secrets: ok: secrets\/env-/) && secretObjects().length === 1, empty.out.trim());
	const decrypted = must(await host(`age -d -i /keys/key.txt /remote/bucket/${secretObjects().sort().at(-1)} | sha256sum; sha256sum < /opt/sauna-booking/.env`, { keys: true }), 'decrypting').stdout.trim().split('\n');
	check(row, 'the newest copy decrypts to the .env as it is now', decrypted.length === 2 && decrypted[0] === decrypted[1]);
}

/** Pads the database to about 40 MB, so a copy takes a moment. */
async function pad(container: string): Promise<void> {
	must(await nodeIn(container, `
		import Database from 'better-sqlite3';
		const db = new Database(process.env.DATABASE_PATH);
		db.pragma('busy_timeout = 5000');
		db.exec('create table if not exists backup_check_load (id integer primary key, pad blob); create table if not exists backup_check_total (id integer primary key, n integer); insert or ignore into backup_check_total values (1, 0)');
		const add = db.prepare('insert into backup_check_load (pad) values (randomblob(4000))');
		db.transaction(() => { for (let i = 0; i < 10000; i++) add.run(); })();
		db.close();`), 'padding the database');
}

/** Writes for `ms` with the app's busy timeout, each transaction adding a row and counting it. */
const writer = (ms: number) => nodeIn(APP, `
	import Database from 'better-sqlite3';
	const db = new Database(process.env.DATABASE_PATH);
	db.pragma('busy_timeout = ${BUSY_TIMEOUT_MS}');
	const add = db.transaction(() => { db.prepare('insert into backup_check_load (pad) values (randomblob(100))').run(); db.prepare('update backup_check_total set n = n + 1').run(); });
	let max = 0, n = 0, errors = 0, pages = 0; const end = Date.now() + ${ms};
	while (Date.now() < end) {
		const t = performance.now();
		try { add(); n++; } catch { errors++; }
		max = Math.max(max, performance.now() - t);
		if (n % 50 === 0) { const r = await fetch('http://127.0.0.1:3000/', { headers: { 'x-forwarded-for': '203.0.113.8' } }).catch(() => null); if (r && r.status === 200) pages++; else errors++; }
	}
	db.close();
	console.log(JSON.stringify({ max: Math.round(max), n, errors, pages }));`, { timeout: ms + 60_000 });

async function nightly(): Promise<string> {
	const row = 'Nightly run';
	await pad(APP);
	const load = writer(15_000);
	await sleep(2000);
	const started = Date.now();
	const night = await backup();
	const took = Date.now() - started;
	const written = JSON.parse(must(await load, 'writer').stdout.trim()) as { max: number; n: number; errors: number; pages: number };
	const files = await remoteFiles();
	const copies = dbCopies(files);
	const copy = copies.at(-1) ?? '';
	check(row, 'the run ends ok with one line', night.code === 0 && oneLine(night, /sauna-backup db: ok: db\/app-\d{8}T\d{6}Z\.sqlite\.age \(\d+ bytes\), 1 copies on the remote, 0 older than 30 days deleted$/), night.out.trim());
	check(row, 'the copy is named with its UTC date and time', copies.length === 1 && Math.abs(timeOf(stampIn(copy)) - started) < 120_000, copy);
	check(row, `app writes were never held up ${BUSY_TIMEOUT_MS / 1000} s, none failed, pages were served`, written.max < BUSY_TIMEOUT_MS && written.errors === 0 && written.n > 100 && written.pages > 0, { ...written, backupMs: took });
	const head = must(await host(`head -c 21 /remote/bucket/${copy}; echo; grep -c 'SQLite format 3' /remote/bucket/${copy} || true`), 'reading the copy').stdout.split('\n');
	check(row, 'the remote copy is age-encrypted, never plain SQLite', head[0] === 'age-encryption.org/v1' && head[1] === '0', head.join(' | '));
	const checked = must(await host(`age -d -i /keys/key.txt -o /tmp/c.sqlite /remote/bucket/${copy} && sqlite3 /tmp/c.sqlite 'pragma integrity_check; pragma journal_mode; select (select count(*) from backup_check_load) - 10000 = (select n from backup_check_total);'`, { keys: true }), 'decrypting the copy').stdout.trim().split('\n');
	check(row, 'decrypted: integrity ok, one file, and consistent (each write whole or not at all)', checked.join(' ') === 'ok delete 1', checked.join(' '));
	check(row, 'no plain copy is left in the app container', (await containerCopies()).length === 0);
	const local = await localFiles();
	check(row, 'locally: the encrypted copy, no plain copy, no work folder', JSON.stringify(local.filter((f) => !['.lock', 'env.sha256', 'last-db.log', 'last-secrets.log'].includes(f))) === JSON.stringify([copy.slice(3)]), local.join(' '));
	return copy;
}

/** A second container of the app image on its own database: corrupt, or with a full backup folder. */
async function spare(name: string, extra: string[]): Promise<string> {
	const container = `${PROJECT}-${name}`;
	const env = Object.entries({ ...appValues, DATABASE_PATH: '/data/app.sqlite' }).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
	must(await docker(['run', '-d', '--name', container, '--init', ...env, ...extra, APP_IMAGE, 'sleep', 'infinity']), `starting ${name}`);
	return container;
}

async function corrupt(): Promise<void> {
	const row = 'Corrupt copy';
	const container = await spare('corrupt', ['-v', `${vol('corrupt')}:/data`]);
	// An index entry that no longer matches its row: the copy carries it, integrity_check finds it.
	must(await nodeIn(container, `
		import Database from 'better-sqlite3';
		import { readFileSync, writeFileSync } from 'node:fs';
		const file = process.env.DATABASE_PATH;
		const db = new Database(file);
		db.pragma('journal_mode = WAL');
		db.exec('create table t (id integer primary key, x text); create index t_x on t (x)');
		const add = db.prepare('insert into t (x) values (?)');
		for (let i = 0; i < 500; i++) add.run('value-' + String(i).padStart(5, '0'));
		const pages = db.prepare("select pageno from dbstat where name = 't_x'").all().map((r) => r.pageno);
		const size = db.pragma('page_size', { simple: true });
		db.pragma('wal_checkpoint(TRUNCATE)');
		db.close();
		const bytes = readFileSync(file);
		const at = pages.map((p) => bytes.indexOf('value-00250', (p - 1) * size)).find((i, n) => i >= 0 && i < pages[n] * size);
		if (at === undefined || at < 0) throw new Error('index entry not found');
		bytes.write('value-0025X', at);
		writeFileSync(file, bytes);`), 'corrupting');
	const before = await remoteFiles();
	const localBefore = await localFiles();
	const night = await backup({ env: { APP_CONTAINER: container } });
	const log = must(await host('cat /var/backups/sauna-booking/last-db.log'), 'log').stdout;
	check(row, 'exit ≠ 0 with one log line', night.code !== 0 && oneLine(night, FAILED('copy in the app container')), night.out.trim());
	check(row, 'the log names the failed integrity check', log.includes('The integrity check of the copy failed'), log.trim());
	check(row, 'nothing uploaded, nothing kept on either side', sameFiles(await remoteFiles(), before) && (await containerCopies(container)).length === 0 && JSON.stringify(await localFiles()) === JSON.stringify(localBefore));
}

async function diskFull(): Promise<void> {
	const row = 'Disk full';
	const before = await remoteFiles();
	const localBefore = await localFiles();
	// The live volume, with a backup folder too small for the copy.
	const container = await spare('full', ['-v', `${PROJECT}_app_data:/data`, '--tmpfs', '/data/backups:size=2m,uid=1000,gid=1000,mode=700']);
	const night = await backup({ env: { APP_CONTAINER: container } });
	const log = must(await host('cat /var/backups/sauna-booking/last-db.log'), 'log').stdout;
	check(row, 'in the container: exit ≠ 0 with one log line, the partial file removed', night.code !== 0 && oneLine(night, FAILED('copy in the app container')) && log.includes('disk is full') && (await containerCopies(container)).length === 0, `${night.out.trim()} | ${log.trim()}`);
	// On the host: the folder of the local copies is too small.
	const full = await host('bash /opt/sauna-booking/scripts/backup.sh; s=$?; echo "left: $(ls -A /var/backups/sauna-booking | tr "\\n" " ")"; exit $s', { local: 'size=4m,mode=700' });
	const lines = full.out.trim().split('\n');
	check(row, 'on the host: exit ≠ 0 with one log line, the partial copy removed on both sides', full.code !== 0 && lines.length === 2 && FAILED('copy to the host').test(lines[0]) && lines[1] === 'left: .lock last-db.log' && (await containerCopies()).length === 0, full.out.trim());
	check(row, 'nothing uploaded, the local copies untouched', sameFiles(await remoteFiles(), before) && JSON.stringify(await localFiles()) === JSON.stringify(localBefore));
}

async function uploadFails(): Promise<void> {
	const row = 'Upload fails';
	const before = await remoteFiles();
	const localBefore = await localFiles();
	const night = await backup({ remote: 'ro' });
	check(row, 'remote down: exit ≠ 0 with one log line', night.code !== 0 && oneLine(night, FAILED('upload of db\\/app-')), night.out.trim());
	check(row, 'no object under the final name, the old copies untouched', sameFiles(await remoteFiles(), before));
	check(row, 'nothing of tonight kept locally, no plain copy in the container', JSON.stringify(await localFiles()) === JSON.stringify(localBefore) && (await containerCopies()).length === 0);
}

/** The restore block of the notes, on the "clean machine": the restore volume and the keys. */
/** A block of deploy/README.md marked `<!-- backup-check: NAME -->`. */
function notesBlock(name: string): string {
	const notes = readFileSync(join(ROOT, 'deploy/README.md'), 'utf8');
	const block = new RegExp(`<!-- backup-check: ${name} -->\\n\`\`\`bash\\n([\\s\\S]*?)\`\`\``).exec(notes)?.[1];
	if (!block) throw new Error(`deploy/README.md has no block marked backup-check: ${name}`);
	return block;
}

/** The "clean machine" of the restore test: the folder R, as step 2 of the notes leaves it. */
const R = '/work/sauna-restore';
async function cleanMachine(): Promise<void> {
	// The checkout holds what the blocks use: the two compose files, and this run's image instead of a build.
	must(await host(`set -e; rm -rf ${R}; mkdir -p -m 700 ${R}; mkdir -p ${R}/code/deploy
		cp /src/docker-compose.yml ${R}/code/ && cp /src/deploy/restore.compose.yml ${R}/code/deploy/
		printf 'services:\\n  app:\\n    image: ${APP_IMAGE}\\n    build: !reset null\\n    ports: !reset []\\n' > ${R}/code/check.yml`, { work: true }), 'the clean machine');
}

/** Runs a block of the notes on the clean machine, after the variables and the shortcut `c` of the notes. */
function onCleanMachine(block: string, { key = '/keys/key.txt', input = '', network }: { key?: string; input?: string; network?: string } = {}): Promise<Result> {
	const prelude = `set -o pipefail\nREMOTE=${REMOTE}\nR=${R}\nKEY=${key}\nP=${RESTORE_PROJECT}\nc() { docker compose -p "$P" --env-file "$R/.env" -f docker-compose.yml -f deploy/restore.compose.yml -f check.yml "$@"; }\ncd "$R/code" 2> /dev/null || true\n`;
	return host(prelude + block, { keys: true, work: true, network }, { input, timeout: 300_000 });
}
const fetchBlock = async (key: string) => {
	await cleanMachine();
	return onCleanMachine(notesBlock('fetch'), { key });
};
const restoreFiles = async () => must(await host(`ls -A ${R}`, { work: true }), 'restore listing').stdout.trim().split('\n').filter((f) => f && f !== 'code').sort();

async function halfWritten(good: string): Promise<void> {
	const row = 'Half-written upload';
	const name = `${PROJECT}-killed`;
	// Slowed down, so the run can be cut off in the middle of its upload, as by a power cut.
	must(await host('bash /opt/sauna-booking/scripts/backup.sh', { name, detach: true, env: { RCLONE_BWLIMIT: '64k' } }), 'starting the slow run');
	const before = new Set((await remoteFiles()).keys());
	await until('the upload to start', 120, async () => [...(await remoteFiles()).keys()].some((f) => !before.has(f)));
	await sleep(1500);
	must(await docker(['kill', name]), 'killing the run');
	await docker(['rm', '-f', name]);
	const files = await remoteFiles();
	check(row, 'a cut-off upload leaves no object under a final name', JSON.stringify(dbCopies(files)) === JSON.stringify([good]) && [...files.keys()].some((f) => f.startsWith('incoming/')), [...files.keys()].join(' '));
	const restore = await fetchBlock('/keys/key.txt');
	check(row, 'the restore takes the last complete copy', restore.code === 0 && restore.out.includes(`restored ${good.slice(3)}`), restore.out.trim().split('\n').at(-1));
}

/** The host script killed while the app container makes its copy: the copy is left there, until the next run. */
async function killedDuringCopy(): Promise<void> {
	const row = 'Killed during the copy';
	const name = `${PROJECT}-killed-copy`;
	must(await host('bash /opt/sauna-booking/scripts/backup.sh', { name, detach: true }), 'starting the run');
	await until('the copy to start in the container', 60, async () => (await containerCopies()).length > 0);
	must(await docker(['kill', name]), 'killing the run');
	await docker(['rm', '-f', name]);
	// The copy in the container goes on without its host script.
	await until('the orphaned copy to finish', 60, async () => (await docker(['exec', APP, 'sh', '-c', 'ps -o args | grep -v grep | grep -q backup-db'])).code !== 0);
	const left = await containerCopies();
	check(row, 'a killed host run leaves a plain copy in the container (the case to clean up)', left.some((f) => /^app-\d{8}T\d{6}Z\.sqlite(\.partial)?$/.test(f)), left.join(' '));
}

async function nextNight(): Promise<void> {
	const row = 'Next night';
	const night = await backup();
	let files = await remoteFiles();
	const newest = dbCopies(files).at(-1) ?? '';
	check(row, 'the run is ok and the newest remote copy is at most 1 day old', night.code === 0 && Date.now() - timeOf(stampIn(newest)) < DAY, night.out.trim());
	check('Killed during the copy', 'the next run removes what the killed one left in the container', (await containerCopies()).length === 0);
	const leftover = [...files.keys()].filter((f) => f.startsWith('incoming/'));
	check(row, 'a leftover in incoming/ younger than a day stays (it may be another upload)', leftover.length === 1, leftover.join(' '));
	must(await host(`touch -d '2 days ago' /remote/bucket/${leftover[0]}`), 'ageing the leftover');
	const again = await backup();
	files = await remoteFiles();
	check(row, 'a leftover in incoming/ older than a day is removed by the next good run', again.code === 0 && ![...files.keys()].some((f) => f.startsWith('incoming/')), again.out.trim());
}

async function sizeCheck(): Promise<void> {
	const row = 'Upload fails';
	const before = await remoteFiles();
	const night = await backup({ env: { PATH: SHIM_PATH, SHIM: 'shrink' } });
	check(row, 'an object that arrives with the wrong size: exit ≠ 0, one line, the object deleted again', night.code !== 0 && oneLine(night, FAILED('db\\/app-\\S+ had 10 bytes on the remote, not \\d+; it was deleted')) && sameFiles(await remoteFiles(), before), night.out.trim());
}

async function retention(): Promise<void> {
	const row = 'Retention';
	const now = Date.now();
	// Forty nights of copies, one per day, 1 to 40 days ago.
	const old = Array.from({ length: 40 }, (_, i) => `db/app-${stampOf(now - (i + 1) * DAY - 3600_000)}.sqlite.age`);
	must(await host(`set -e; cd /remote/bucket; for f in ${old.join(' ')}; do head -c 64 /dev/urandom | age -R /etc/sauna-booking/backup-recipient.txt -o "$f"; done`), 'forty old copies');
	const kept = async () => old.filter((f) => [...dbCopies(remoteFiles_)].includes(f)).length;
	let remoteFiles_ = await remoteFiles();
	const warns = async (what: string, options: Host, pattern: RegExp, prepare = () => '', undo = '') => {
		const command = prepare();
		if (command) must(await host(command), `preparing: ${what}`);
		const night = await backup(options);
		remoteFiles_ = await remoteFiles();
		if (undo) must(await host(undo), `undoing: ${what}`);
		check(row, `${what}: the night is ok with a WARNING, no old copy deleted`, night.code === 0 && oneLine(night, pattern) && (await kept()) === 40, night.out.trim());
	};
	await warns('the host clock 2 hours off', { env: { PATH: SHIM_PATH, SHIM_CLOCK: '7200' } }, /ok: db\/app-.*WARNING: retention skipped: the copy's time \d{8}T\d{6}Z is not the host's time/);
	const future = `db/app-${stampOf(now + 2 * DAY)}.sqlite.age`;
	await warns('a copy from the future on the remote', {}, /ok: db\/app-.*WARNING: retention skipped: tonight's copy is not the newest/, () => `head -c 64 /dev/urandom > /remote/bucket/${future}`);
	const fetched = await fetchBlock('/keys/key.txt');
	const newestReal = dbCopies(remoteFiles_).filter((f) => f !== future).at(-1) ?? '';
	check('Restore', 'the fetch block skips a copy named in the future', fetched.code === 0 && fetched.out.includes(`restored ${newestReal.slice(3)}`), fetched.out.trim().split('\n').at(-1));
	must(await host(`rm /remote/bucket/${future}`), 'removing the future copy');
	// The copy before tonight's: named a moment before the run, after every earlier copy.
	let big = '';
	const makeBig = () => {
		big = `db/app-${stampOf(Date.now() - 1000)}.sqlite.age`;
		return `truncate -s 2000M /remote/bucket/${big}`;
	};
	await warns('tonight\'s copy less than half the one before', {}, /ok: db\/app-.*WARNING: retention skipped: tonight's copy has \d+ bytes, less than half of the one before/, makeBig);
	must(await host(`rm /remote/bucket/${big}`), 'removing the big copy');
	await warns('a delete that fails', { env: { PATH: SHIM_PATH, SHIM: 'nodelete' } }, /ok: db\/app-.*WARNING: retention failed, nothing more deleted/);
	const before = dbCopies(await remoteFiles());
	const night = await backup();
	const after = dbCopies(await remoteFiles());
	const tonight = after.at(-1) ?? '';
	const ages = after.map((f) => (now - timeOf(stampIn(f))) / DAY);
	check(row, `copies older than ${RETENTION_DAYS} days are deleted, the younger ones and tonight's stay`, night.code === 0 && Math.max(...ages) <= RETENTION_DAYS && before.filter((f) => (now - timeOf(stampIn(f))) / DAY < RETENTION_DAYS - 0.01).every((f) => after.includes(f)) && !before.includes(tonight), `${before.length} → ${after.length}: ${night.out.trim()}`);
	// A server that was off for two months: every copy on the remote is old.
	must(await host(`set -e; mkdir -p /remote/old/db; cd /remote/old; for d in 60 61 70; do f="db/app-$(date -u -d "@$(( $(date +%s) - d * 86400 ))" +%Y%m%dT%H%M%SZ).sqlite.age"; head -c 64 /dev/urandom > "$f"; done`), 'old bucket');
	const lone = await backup({ env: { BACKUP_REMOTE: 'swissbackup:/remote/old' } });
	const left = must(await host('ls /remote/old/db'), 'old bucket listing').stdout.trim().split('\n');
	check(row, 'only old copies on the remote: they go, tonight\'s (the newest) stays', lone.code === 0 && left.length === 1 && Date.now() - timeOf(stampIn(left[0])) < DAY, `${left.join(' ')}: ${lone.out.trim()}`);
	must(await host('rm -rf /remote/old'), 'removing the old bucket');
	const local = await localFiles();
	check(row, '2 local copies after many good nights, no plain copy or work folder on the host or in the container', local.filter((f) => f.endsWith('.age')).length === 2 && local.every((f) => !f.startsWith('work.') && !f.endsWith('.sqlite')) && (await containerCopies()).length === 0, local.join(' '));
}

const SUMMARY_LINE = /^(season|setting|booking|block|analytics_booking|analytics_day): |^admin password: |^guest key of the email: /;
const summaryLines = (text: string) => text.split('\n').filter((l) => SUMMARY_LINE.test(l)).join('\n');

async function restore(): Promise<void> {
	const row = 'Restore';
	// A quiet moment: the summary before and after the run must agree, then the copy must too.
	const prod = async () => must(await docker(['exec', '-i', APP, 'node', 'scripts/backup-summary.ts', '--guest-key'], { input: `${TEST_EMAIL}\n` }), 'backup:summary').stdout.trim();
	let summary: string;
	for (let attempt = 1; ; attempt++) {
		const before = await prod();
		must(await backup(), 'backup for the restore');
		if (before === (await prod())) {
			summary = before;
			break;
		}
		if (attempt === 3) throw new Error('The data kept changing during the backup');
	}
	const fetched = await fetchBlock('/keys/key.txt');
	const newest = dbCopies(await remoteFiles()).at(-1) ?? '';
	check(row, 'the notes\' block fetches and decrypts the newest copy and secrets', fetched.code === 0 && fetched.out.includes(`restored ${newest.slice(3)}`) && JSON.stringify(await restoreFiles()) === JSON.stringify(['.env', 'app.sqlite', newest.slice(3), (fetched.out.match(/env-\d{8}T\d{6}Z\.age/) ?? [''])[0]].sort()), fetched.out.trim());
	const envBack = must(await host(`cat ${R}/.env`, { work: true }), 'reading .env').stdout;
	check(row, 'the .env comes back as it is on the server', envBack === must(await host('cat /opt/sauna-booking/.env'), 'reading .env').stdout);
	// Step 4 of the notes: the copy into the volume and its summary, before the app starts.
	const copied = await onCleanMachine(notesBlock('restore-copy').replaceAll('TEST-EMAIL', TEST_EMAIL));
	const restored = summaryLines(copied.stdout);
	check(row, 'step 4: same bookings, blocks, settings, seasons and analytics as production', copied.code === 0 && restored === summary, `\n${restored || copied.out}\n--- production\n${summary}`);
	check(row, 'step 4: the guest key of the test email matches its analytics records', /guest key of the email: [0-9a-f]{12}…, in 2 analytics records/.test(restored));
	// Step 5: start it, then the sign-in block, as a visitor on that machine.
	const started = await onCleanMachine(notesBlock('restore-start'));
	check(row, 'step 5: the restored app starts', started.code === 0, started.out.trim().split('\n').at(-1));
	const restoredApp = `${RESTORE_PROJECT}-app-1`;
	await until('the restored app to answer', 90, async () => (await appGet('/', restoredApp)).startsWith('200'));
	const signIn = (password: string) => onCleanMachine(notesBlock('restore-sign-in'), { input: `${password}\n`, network: `container:${restoredApp}` });
	const good = (await signIn(ADMIN_PASSWORD)).out.trim();
	const bad = (await signIn('not the password at all')).out.trim();
	check(row, 'step 5: an admin signs in with the current password (and not with another)', /\n303 http:\/\/127\.0\.0\.1:3000\/admin$/.test(good) && /\n400\s*$/.test(bad), `${good} | ${bad}`);
	const env = must(await docker(['inspect', '-f', '{{range .Config.Env}}{{println .}}{{end}}', restoredApp]), 'inspect').stdout;
	check(row, 'the restored app sends no email (SMTP to a closed local port)', env.includes('SMTP_HOST=127.0.0.1\n') && env.includes('SMTP_PORT=9\n'));
	// Step 6: the test copy is destroyed.
	const destroyed = await onCleanMachine(notesBlock('restore-destroy'));
	const volumes = must(await docker(['volume', 'ls', '-q', '--filter', `name=${RESTORE_PROJECT}_`]), 'volumes').stdout.trim();
	const work = must(await host('ls -A /work', { work: true }), 'work listing').stdout.trim();
	check(row, 'step 6: the test copy is destroyed (volume, folder, key)', destroyed.code === 0 && destroyed.out.includes('destroyed') && volumes === '' && work === '', `${volumes} ${work}`);

	const wrong = await fetchBlock('/keys/wrong.txt');
	const left = (await restoreFiles()).filter((f) => !f.endsWith('.age'));
	check('Restore wrong key', 'refuses with a clear message, nothing written', wrong.out.includes('STOP') && wrong.out.includes('no identity matched any of the recipients') && left.length === 0, `${wrong.out.trim().split('\n').slice(-2).join(' | ')}; left: ${left.join(' ')}`);
}

// ---------------------------------------------------------------------------

async function staticChecks(): Promise<void> {
	const row = 'Scripts';
	for (const script of ['backup.sh', 'backup-secrets.sh', 'backup-lib.sh']) {
		const syntax = await run('bash', ['-n', join('scripts', script)]);
		check(row, `${script} passes bash -n`, syntax.code === 0, syntax.out);
	}
	for (const script of ['backup.sh', 'backup-secrets.sh']) {
		check(row, `${script} sets -euo pipefail`, readFileSync(join(ROOT, 'scripts', script), 'utf8').includes('\nset -euo pipefail\n'));
	}
	const de = (JSON.parse(readFileSync(join(ROOT, 'messages/de.json'), 'utf8')) as Record<string, string>).privacy_backups_body;
	const en = (JSON.parse(readFileSync(join(ROOT, 'messages/en.json'), 'utf8')) as Record<string, string>).privacy_backups_body;
	check(row, `the privacy statement names ${RETENTION_DAYS} days`, de.includes(`${RETENTION_DAYS} Tage`) && en.includes(`${RETENTION_DAYS} days`) && !de.includes('[Frist]') && !en.includes('[period]'));
	check(row, `backup.sh deletes after ${RETENTION_DAYS} days`, readFileSync(join(ROOT, 'scripts/backup-lib.sh'), 'utf8').includes(`readonly RETENTION_DAYS=${RETENTION_DAYS}\n`));
}

/** Everything of this run that Docker still has, by this run's own name. */
async function leftovers(): Promise<string[]> {
	const list = async (what: string, command: string[]) => {
		const r = await docker(command, { cleanup: true });
		return r.code === 0 ? r.stdout.split('\n').filter((l) => l.includes(PROJECT)).map((l) => `${what} ${l}`) : [`${what}: could not be listed`];
	};
	return [
		...(await list('container', ['ps', '-a', '--format', '{{.Names}}'])),
		...(await list('network', ['network', 'ls', '--format', '{{.Name}}'])),
		...(await list('volume', ['volume', 'ls', '--format', '{{.Name}}'])),
		...(await list('image', ['image', 'ls', '--format', '{{.Repository}}:{{.Tag}}']))
	];
}

async function cleanUp(): Promise<void> {
	writeFileSync(RESTORED_ENV, envText(envValues), { mode: 0o600 });
	await restoreCompose(['down', '-v', '--remove-orphans', '--timeout', '1'], { cleanup: true });
	await compose(['down', '-v', '--remove-orphans', '--timeout', '1'], { cleanup: true });
	for (const left of await leftovers()) {
		const [what, name] = left.split(' ');
		const command = { container: ['rm', '-f', '-v', name], network: ['network', 'rm', name], volume: ['volume', 'rm', '-f', name], image: ['image', 'rm', name] }[what];
		if (command) await docker(command, { cleanup: true });
	}
	const still = await leftovers();
	check('Clean up', 'nothing of this run is left in Docker', still.length === 0, still.join(', '));
	rmSync(tmp, { recursive: true, force: true });
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
	process.on(signal, () => {
		if (interrupted) return;
		interrupted = true;
		console.log(`${signal}: cleaning up`);
		for (const child of children) child.kill('SIGTERM');
	});
}

try {
	await staticChecks();
	must(await docker(['info']), 'Docker is not running: docker info');
	await buildImages();
	must(await compose(['up', '-d', '--no-build', 'app']), 'compose up');
	await appUp();
	await seed(APP);
	await setupHost();
	await credentials();
	await secretsCopy();
	const first = await nightly();
	await corrupt();
	await diskFull();
	await uploadFails();
	await halfWritten(first);
	await killedDuringCopy();
	await nextNight();
	await sizeCheck();
	await retention();
	await restore();
	const logs = must(await host('cat /var/backups/sauna-booking/last-*.log'), 'run logs').stdout;
	checkNoSecret('Credentials', 'every output of the scripts and their run logs', outputs.join('\n') + logs);
	checkNoSecret('Credentials', 'the app log', (await compose(['logs', '--no-color', 'app'])).out);
	const plain = must(await host(`grep -rlF -e ${SECRETS.map((s) => `'${s.replaceAll("'", "'\\''")}'`).join(' -e ')} /remote /var/backups/sauna-booking || true`), 'scanning the remote').stdout.trim();
	check('Secrets', 'no secret in plain text on the remote or in the local copies', plain === '', plain);
} catch (error) {
	check('Run', 'ended early', false, error instanceof Error ? error.message : String(error));
} finally {
	await cleanUp();
}
const failed = results.filter((r) => !r.ok);
console.log('');
for (const f of failed) console.log(`FAIL [${f.row}] ${f.name}`);
console.log(`${results.length - failed.length} of ${results.length} checks passed${interrupted ? ' (INTERRUPTED)' : ''}.`);
process.exitCode = interrupted ? 130 : failed.length > 0 ? 1 : 0;
