// `npm run deploy:check`: the deployment on the dev machine (Story 5.1), before anything goes to the VPS.
//   npm run deploy:check              → static checks, image for both platforms, then the matrix on compose
//   npm run deploy:check -- --static  → what needs no Docker daemon (reads docker-compose.yml only)
//   npm run deploy:check -- --native  → without the emulated other platform
// It builds from a clean checkout of HEAD, publishes no port, uses Caddy's own certificate authority
// (never installed anywhere), generates its secrets for the run, and removes its own containers, networks,
// volumes and images afterwards (also after Ctrl-C). The build cache and the two base images stay.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { ENV_VARIABLES } from '#lib/server/env-parse.ts';
import { book, clientProgram, ORIGIN, signInRequest, type Response, type Send } from './deploy-check/http.ts';

const ROOT = resolve(import.meta.dirname, '..');
// Random and of fixed length: the clean-up finds everything of this run, and of no other, by this name.
const PROJECT = `sauna-deploy-check-${randomBytes(5).toString('hex')}`;
const IMAGE = `${PROJECT}-app`;
const VOLUME = `${PROJECT}-update`;
const NODE_IMAGE = 'node:26.13.0-alpine3.24';
/** Compose's `stop_grace_period`, checked below. */
const GRACE_S = 30;
/** Compose's `mem_limit` as measured (deploy/README.md). */
const MEMORY_MIB = 512;
/** Docker's log files per service (Story 5.4): rotated at 10 MB, three kept. */
const LOGGING = { driver: 'json-file', options: { 'max-file': '3', 'max-size': '10m' } };
const MIGRATIONS = 'src/lib/server/db/migrations';

const args = process.argv.slice(2);
const unknown = args.filter((a) => a !== '--static' && a !== '--native');
if (unknown.length > 0) throw new Error(`Unknown argument: ${unknown.join(' ')}`);

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

const results: { row: string; name: string; ok: boolean }[] = [];

function check(row: string, name: string, ok: boolean, detail: unknown = ''): void {
	results.push({ row, name, ok });
	const text = typeof detail === 'string' ? detail : JSON.stringify(detail);
	console.log(`${ok ? 'ok  ' : 'FAIL'} [${row}] ${name}${text ? `: ${text.slice(0, 600)}` : ''}`);
}

const note = (text: string) => console.log(`note ${text}`);

/** Not a pass or a failure: an open decision, or a limit of this run. Repeated at the end. */
const open: string[] = [];
function openPoint(text: string): void {
	open.push(text);
	console.log(`OPEN ${text}`);
}

// ---------------------------------------------------------------------------
// Processes
// ---------------------------------------------------------------------------

type Result = { code: number; out: string; stdout: string };

/** A small env: nothing of the developer's shell may stand in for a missing variable. */
const baseEnv = (): NodeJS.ProcessEnv => ({ PATH: process.env.PATH, HOME: process.env.HOME, DOCKER_HOST: process.env.DOCKER_HOST, DEPLOY_CHECK_IMAGE: `${IMAGE}:1` });

class Interrupted extends Error {}
let interrupted = false;
const children = new Set<ChildProcess>();

type Options = { input?: string; timeout?: number; env?: NodeJS.ProcessEnv; cwd?: string; cleanup?: boolean };

/** Runs a command to its end. Not `spawnSync`: that would hold back Ctrl-C until the whole run is over. */
function run(file: string, command: string[], { input = '', timeout = 120_000, env = {}, cwd = ROOT, cleanup = false }: Options = {}): Promise<Result> {
	if (interrupted && !cleanup) return Promise.reject(new Interrupted('interrupted'));
	return new Promise((done, reject) => {
		// The clean-up gets its own process group, so a second Ctrl-C does not end it.
		const child = spawn(file, command, { cwd, env: { ...baseEnv(), ...env }, detached: cleanup });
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

let onceCount = 0;
/** `docker run --rm` with a name, so a run that times out can be removed (killing the client does not stop the container). */
async function runOnce(command: string[], options: Options = {}): Promise<Result> {
	const name = `${PROJECT}-once-${++onceCount}`;
	const result = await docker(['run', '--rm', '--name', name, ...command], options);
	if (result.code === -1) must(await docker(['rm', '-f', name]), `removing ${name}`);
	return result;
}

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
// The throwaway env
// ---------------------------------------------------------------------------

const tmp = mkdtempSync(join(tmpdir(), 'sauna-deploy-check-'));
/** With every character that could go wrong on the way through compose. */
const SMTP_PASS = `pa$$w$HOME\${X}#1 'q" ${randomBytes(6).toString('hex')}`;
const appValues: Record<string, string> = {
	SMTP_HOST: '127.0.0.1',
	SMTP_PORT: '2525',
	SMTP_USER: `user-${randomBytes(6).toString('hex')}`,
	SMTP_PASS,
	MAIL_FROM: 'noreply@deploy-check.invalid',
	GUEST_KEY_SECRET: randomBytes(32).toString('hex')
};
const envValues: Record<string, string> = { ...appValues, ACME_EMAIL: 'ops@deploy-check.invalid' };
const ENV_FILE = join(tmp, 'env');

function writeEnv(values: Record<string, string>): void {
	const lines = Object.entries(values).map(([k, v]) => `${k}='${v.replaceAll("'", "\\'")}'`);
	writeFileSync(ENV_FILE, `${lines.join('\n')}\n`, { mode: 0o600 });
}

const compose = (command: string[], options: Options = {}) =>
	docker(['compose', '-p', PROJECT, '--project-directory', ROOT, '--env-file', ENV_FILE, '-f', 'docker-compose.yml', '-f', 'scripts/deploy-check/compose.yml', ...command], options);

// ---------------------------------------------------------------------------
// Without a daemon: the compose file as Compose reads it
// ---------------------------------------------------------------------------

type Service = {
	build?: unknown;
	image: string;
	environment: Record<string, string>;
	ports?: { published: string; target: number; protocol: string }[];
	volumes: { type: string; source: string; target: string; read_only?: boolean }[];
	restart: string;
	mem_limit?: string;
	init?: boolean;
	stop_grace_period?: string;
	logging?: { driver?: string; options?: Record<string, string> };
};
type Config = {
	services: Record<string, Service>;
	volumes: Record<string, unknown>;
	networks?: Record<string, { enable_ipv6?: boolean; ipam?: { config?: { subnet?: string }[] } }>;
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function staticChecks(): Promise<Config> {
	const row = 'Compose file';
	writeEnv(envValues);
	const config = (env: string, extra: string[] = []) => docker(['compose', '-p', PROJECT, '--env-file', env, '-f', 'docker-compose.yml', ...extra, 'config', '--format', 'json']);
	const parsed = JSON.parse(must(await config(ENV_FILE), 'docker compose config').stdout) as Config;
	const { app, caddy } = parsed.services;
	check(row, 'services are app and caddy', same(Object.keys(parsed.services).sort(), ['app', 'caddy']));
	check(row, 'app publishes no port', app.ports === undefined);
	const adapter = { ADDRESS_HEADER: 'x-forwarded-for', XFF_DEPTH: '1', SHUTDOWN_TIMEOUT: '10' };
	check(row, 'app gets its seven variables and the adapter settings, nothing else', same(Object.keys(app.environment).sort(), [...ENV_VARIABLES, ...Object.keys(adapter)].sort()), Object.keys(app.environment).join(' '));
	// `config` writes a literal `$` as `$$`.
	const plain = (text: string | undefined) => text?.replaceAll('$$', '$');
	const expected: Record<string, string> = { ...appValues, ...adapter, DATABASE_PATH: '/data/app.sqlite' };
	check(row, 'a single-quoted value with $, #, quotes and spaces arrives as it is', plain(app.environment.SMTP_PASS) === SMTP_PASS);
	check(row, 'every app value is as written', Object.entries(expected).every(([k, v]) => plain(app.environment[k]) === v));
	check(row, 'caddy gets ACME_EMAIL only', same(caddy.environment, { ACME_EMAIL: envValues.ACME_EMAIL }));
	check(row, 'caddy publishes 80 and 443', same(caddy.ports?.map((p) => `${p.published}:${p.target}/${p.protocol}`), ['80:80/tcp', '443:443/tcp']));
	check(row, 'caddy image is pinned', caddy.image === 'caddy:2.11.9-alpine', caddy.image);
	const binds = caddy.volumes.filter((v) => v.type === 'bind').map((v) => `${v.source}:${v.target}:${v.read_only ? 'ro' : 'rw'}`);
	check(row, 'caddy mounts the two website directories read-only', same(binds, ['/opt/sauna-luegisee/deploy:/etc/caddy:ro', '/opt/sauna-luegisee/site:/srv/site:ro']), binds.join(' '));
	check(row, 'caddy data and config are on volumes', same(caddy.volumes.filter((v) => v.type === 'volume').map((v) => v.target), ['/data', '/config']));
	check(row, 'the database is on a named volume', same(app.volumes.map((v) => `${v.type}:${v.source}:${v.target}`), ['volume:app_data:/data']));
	check(row, 'both restart', app.restart === 'unless-stopped' && caddy.restart === 'unless-stopped');
	check(row, `app may use ${MEMORY_MIB} MiB`, Number(app.mem_limit) === MEMORY_MIB * 1024 * 1024, `${Number(app.mem_limit) / 1024 / 1024} MiB`);
	check(row, 'app runs under a small init', app.init === true);
	const net = parsed.networks?.default;
	check(row, 'the network has IPv6, so IPv6 visitors keep their own address', net?.enable_ipv6 === true && (net.ipam?.config ?? []).some((c) => c.subnet?.includes(':')), JSON.stringify(net));
	check(row, `app has ${GRACE_S} s to stop`, app.stop_grace_period === `${GRACE_S}s`, app.stop_grace_period);
	check(row, 'app and caddy rotate their logs: json-file, 10 MB, 3 files', same(app.logging, LOGGING) && same(caddy.logging, LOGGING), JSON.stringify({ app: app.logging, caddy: caddy.logging }));

	const names = readFileSync(join(ROOT, '.env.production.example'), 'utf8').split('\n').filter((l) => l !== '' && !l.startsWith('#'));
	check(row, '.env.production.example lists the names, without values', same([...names].sort(), Object.keys(envValues).map((n) => `${n}=`).sort()), names.join(' '));

	const envFile = (name: string, text: string) => {
		const file = join(tmp, name);
		writeFileSync(file, text);
		return file;
	};
	for (const [what, text] of [['missing', 'SMTP_HOST=x\n'], ['empty', 'ACME_EMAIL=\n'], ['empty in quotes', "ACME_EMAIL=''\n"]]) {
		const refused = await config(envFile(`env-acme-${what.replaceAll(' ', '-')}`, text));
		check(row, `compose stops when ACME_EMAIL is ${what}`, refused.code !== 0 && refused.out.includes('ACME_EMAIL'));
	}
	const bare = JSON.parse(must(await config(envFile('env-bare', 'ACME_EMAIL=x@y.invalid\n')), 'config without values').stdout) as Config;
	const filled = Object.keys(appValues).filter((name) => bare.services.app.environment[name] !== '');
	check(row, 'none of the six values from .env has a default', filled.length === 0, filled.join(' '));
	const backslash = await config(envFile('env-backslash', "ACME_EMAIL='x@y.invalid'\nSMTP_PASS='ends\\'\nSMTP_HOST='h'\n"));
	const doubled = await config(envFile('env-double', 'ACME_EMAIL=x@y.invalid\nSMTP_PASS="ab\\$c\\\\"\n'));
	const doubledValue = doubled.code === 0 ? (JSON.parse(doubled.stdout) as Config).services.app.environment.SMTP_PASS : '';
	check(row, 'a value ending in a backslash: refused in single quotes, right in double quotes as in the notes', backslash.code !== 0 && plain(doubledValue) === 'ab$c\\', doubledValue);

	// The overlay of this check must never publish a port or mount the website's folders.
	const merged = JSON.parse(must(await config(ENV_FILE, ['-f', 'scripts/deploy-check/compose.yml']), 'merged config').stdout) as Config;
	const services = Object.values(merged.services);
	if (services.some((s) => s.ports !== undefined || s.volumes?.some((v) => v.source.startsWith('/opt/')))) throw new Error('The test overlay would publish a port or mount /opt');
	return parsed;
}

// ---------------------------------------------------------------------------
// Image
// ---------------------------------------------------------------------------

const MARKER = `deploy-check-decoy-${randomBytes(8).toString('hex')}`;

const DECOYS = ['.env', '.env.production', '.env.local', 'src/.env', 'scripts/deploy-check/.env.local', 'data/app.sqlite', '_bmad/x', '_bmad-output/x', '.git/x', 'node_modules/decoy', 'build/decoy', 'build-browser/x', 'browser/x'];

/** A clean checkout of HEAD, plus decoys of everything that must stay out. */
/** The commit that is checked. */
let head = '';

async function buildContext(): Promise<string> {
	const dir = join(tmp, 'context');
	mkdirSync(dir);
	const tar = spawnSync('git', ['archive', '--format=tar', 'HEAD'], { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 });
	if (tar.status !== 0) throw new Error('git archive failed');
	if (spawnSync('tar', ['-x', '-C', dir], { input: tar.stdout }).status !== 0) throw new Error('tar failed');
	for (const path of DECOYS) {
		const file = join(dir, path);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, `${MARKER}\n`);
	}
	// As checked out with umask 077: the image must not take over these modes.
	must(await run('chmod', ['-R', 'go-rwx', dir]), 'chmod');
	chmodSync(dir, 0o700);
	return dir;
}

async function build(tag: string, context: string, extra: string[] = []): Promise<boolean> {
	const started = Date.now();
	const r = await docker(['buildx', 'build', '--load', '-t', tag, '--build-arg', `COMMIT=${head}`, ...extra, context], { timeout: 1_500_000 });
	if (r.code !== 0) console.log(r.out.slice(-5000));
	note(`build ${tag} ${extra.join(' ')}: exit ${r.code}, ${Math.round((Date.now() - started) / 1000)} s`);
	return r.code === 0;
}

const runEnv = (values: Record<string, string>) => Object.entries(values).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
const fullEnv: Record<string, string> = { DATABASE_PATH: '/data/app.sqlite', ...appValues };

const inspect = async <T>(name: string, format: string): Promise<T> => JSON.parse(must(await docker(['inspect', '--format', format, name]), `inspect ${name}`).stdout) as T;

async function checkImage(tag: string, platform: string): Promise<void> {
	const row = `Image ${platform}`;
	const sh = (script: string) => runOnce(['--network', 'none', '--platform', platform, '--entrypoint', 'sh', tag, '-c', script], { timeout: 300_000 });
	const arch = await sh('uname -m; id -u; node -v');
	const want = platform.endsWith('amd64') ? 'x86_64' : 'aarch64';
	check(row, 'runs on its platform, not as root, on Node 26.13.0', same(arch.stdout.trim().split('\n'), [want, '1000', 'v26.13.0']), arch.stdout.trim().replaceAll('\n', ' '));
	const config = await inspect<{ User: string; Labels: Record<string, string>; Env: string[]; ExposedPorts: Record<string, unknown> }>(tag, '{{json .Config}}');
	check(row, 'user node, NODE_ENV=production, port 3000', config.User === 'node' && config.Env.includes('NODE_ENV=production') && same(Object.keys(config.ExposedPorts), ['3000/tcp']));
	check(row, 'is labelled with its commit', config.Labels['org.opencontainers.image.revision'] === head);
	check(row, 'no secret in the image env', !config.Env.some((e) => /SMTP|SECRET|MAIL|ACME/.test(e)), config.Env.map((e) => e.split('=')[0]).join(' '));
	const tools = await sh('for t in python3 make g++ gcc cc git; do command -v $t; done; for d in vite @playwright/test drizzle-kit eslint vitest svelte @sveltejs/kit; do [ -e /app/node_modules/$d/package.json ] && echo $d; done; true');
	check(row, 'no build tools and no development dependencies', tools.code === 0 && tools.stdout.trim() === '', tools.out.trim());
	const entries = await sh('ls -A /app');
	check(row, 'holds build, src, scripts, package.json and node_modules only', same(entries.stdout.trim().split('\n').sort(), ['build', 'node_modules', 'package.json', 'scripts', 'src']), entries.stdout.trim().replaceAll('\n', ' '));
	const leaks = await sh(`grep -rl ${MARKER} /app /data /home /root /tmp 2>/dev/null; find / -xdev -name '.env*' -not -path '/proc/*' 2>/dev/null; true`);
	check(row, 'no .env, data, _bmad, .git or local build in it', leaks.code === 0 && leaks.stdout.trim() === '', leaks.out.trim());
	const owner = await sh(`stat -c '%U' /data /app /app/build; touch /data/x && echo writable; touch /app/x 2>/dev/null || echo read-only; ls /app/${MIGRATIONS}/meta/_journal.json`);
	check(row, '/data belongs to the app user, the code does not, the migrations are there', same(owner.stdout.trim().split('\n'), ['node', 'root', 'root', 'writable', 'read-only', `/app/${MIGRATIONS}/meta/_journal.json`]), owner.out.trim().replaceAll('\n', ' '));
	const modes = await sh('find /app ! -type l \\( ! -perm -004 -o -perm /022 \\) | head -n 5; find /app -type d ! -perm -005 | head -n 5');
	check(row, 'all of it is readable for the app user and writable for nobody else, also from a checkout with umask 077', modes.code === 0 && modes.stdout.trim() === '', modes.out.trim());
	note(`${tag} (${platform}): ${Math.round(await inspect<number>(tag, '{{json .Size}}') / 1024 / 1024)} MiB`);
}

/** The decoys against .dockerignore alone: an image that is nothing but the context Docker sends. */
async function checkContext(context: string): Promise<void> {
	const tag = `${IMAGE}:context`;
	must(await docker(['buildx', 'build', '--load', '-t', tag, '-f', '-', context], { input: `FROM ${NODE_IMAGE}\nCOPY . /context\n` }), 'building the context image');
	const r = await runOnce(['--network', 'none', '--entrypoint', 'sh', tag, '-c', `grep -rl ${MARKER} /context; [ -e /context/src/hooks.server.ts ] && echo context-is-there`]);
	const inContext = DECOYS.filter((path) => readFileSync(join(context, path), 'utf8').includes(MARKER)).length;
	check('Image', `.dockerignore keeps all ${DECOYS.length} decoys out of the build (.env* at any depth, data, _bmad*, .git, node_modules, build*, browser)`, inContext === DECOYS.length && r.stdout.trim() === 'context-is-there', r.out.trim().replaceAll('\n', ' '));
}

/** The built image on its platform: both native modules, the password command, a page. */
async function checkRuns(tag: string, platform: string): Promise<void> {
	const row = `Image ${platform}`;
	const name = `${PROJECT}-run`;
	must(await docker(['run', '-d', '--name', name, '--init', '--network', 'none', '--platform', platform, ...runEnv(fullEnv), tag]), 'docker run');
	try {
		await until('the app to listen', 90, async () => (await docker(['logs', name])).out.includes('Listening on'));
		const page = await docker(['exec', name, 'node', '-e', "fetch('http://127.0.0.1:3000/').then(async (r) => console.log(r.status, (await r.text()).length > 1000))"], { timeout: 60_000 });
		check(row, 'serves / (better-sqlite3 works)', page.stdout.trim() === '200 true', page.out.trim());
		const set = await docker(['exec', '-i', name, 'npm', 'run', 'set-admin-password'], { input: 'a throwaway password\n', timeout: 90_000 });
		check(row, 'set-admin-password runs (argon2 works)', set.code === 0 && set.out.includes('Admin password set.'), set.out.trim().slice(-120));
	} finally {
		if (!interrupted) must(await docker(['rm', '-f', '-v', name]), `removing ${name}`);
	}
}

// ---------------------------------------------------------------------------
// Private data in logs
// ---------------------------------------------------------------------------

/** What no log may ever hold; grows as the run makes contacts, codes and sessions. */
const private_: string[] = [SMTP_PASS, appValues.GUEST_KEY_SECRET, appValues.SMTP_USER];
/** The index of the first private value in `text`, or -1. An empty value (a match that found nothing) is skipped: every text contains it. */
const privateIn = (text: string) => private_.findIndex((p) => p !== '' && text.includes(p));

/** `proof` must be in the text: an empty or wrong log proves nothing. */
function checkPrivate(stage: string, text: string, proof: string): void {
	const found = privateIn(text);
	check('Logs', `${stage}: no contact data, code, password, secret or booking id`, text.includes(proof) && found === -1, found === -1 ? (text.includes(proof) ? '' : `"${proof}" is not in the log`) : `private value no. ${found}`);
}

// ---------------------------------------------------------------------------
// Refusals at start
// ---------------------------------------------------------------------------

async function checkRefusals(tag: string): Promise<void> {
	const start = (values: Record<string, string>) => runOnce(['--network', 'none', '--init', ...runEnv(values), tag], { timeout: 30_000 });
	let all = '';
	for (const name of ENV_VARIABLES) {
		for (const blank of [false, true]) {
			const values = { ...fullEnv };
			if (blank) values[name] = '  ';
			else delete values[name];
			const r = await start(values);
			all += r.out;
			check('Missing variable', `${name} ${blank ? 'blank' : 'unset'}: exits with an error that names it`, r.code === 1 && r.out.includes(`Missing environment variable: ${name}.`) && !r.out.includes('Listening'), `exit ${r.code}`);
		}
	}
	const dev = await start({ ...fullEnv, GUEST_KEY_SECRET: 'dev-only-not-for-production-0123456789' });
	check('Dev secret', 'exits with an error that names GUEST_KEY_SECRET, not its value', dev.code === 1 && dev.out.includes('GUEST_KEY_SECRET must be') && !dev.out.includes('not-for-production-0123') && !dev.out.includes('Listening'), `exit ${dev.code}`);
	checkPrivate('refused starts', all + dev.out, 'Missing environment variable');
}

// ---------------------------------------------------------------------------
// New image on an old database
// ---------------------------------------------------------------------------

const DB_SCRIPT = (body: string) => `const D = require('better-sqlite3'); const d = new D('/data/app.sqlite'); d.pragma('busy_timeout = 5000'); ${body}`;
const DB_RUN = ['node', '--input-type=commonjs', '-'];

async function checkUpdate(oldTag: string, newTag: string, context: string): Promise<void> {
	const row = 'Restart';
	// The release before: the same code without the last migration, from the commit that was built.
	const old = join(tmp, 'migrations');
	cpSync(join(context, MIGRATIONS), old, { recursive: true });
	must(await run('chmod', ['-R', 'a+rX', old]), 'chmod');
	const journal = join(old, 'meta', '_journal.json');
	const full = JSON.parse(readFileSync(journal, 'utf8')) as { entries: unknown[] };
	writeFileSync(journal, JSON.stringify({ ...full, entries: full.entries.slice(0, -1) }));
	const name = `${PROJECT}-update`;
	const start = async (tag: string, extra: string[]) => {
		must(await docker(['run', '-d', '--name', name, '--init', '--network', 'none', '-v', `${VOLUME}:/data`, ...extra, ...runEnv(fullEnv), tag]), 'docker run');
		await until('the app to listen', 60, async () => (await docker(['logs', name])).out.includes('Listening on'));
	};
	const query = async (body: string) => JSON.parse(must(await docker(['exec', '-i', name, ...DB_RUN], { input: DB_SCRIPT(body) }), 'query').stdout) as unknown;
	const migrations = 'd.prepare("select count(*) as n from __drizzle_migrations").get().n';
	try {
		await start(oldTag, ['-v', `${old}:/app/${MIGRATIONS}:ro`]);
		const before = await query(`d.prepare("insert into block (start_at, end_at, reason) values ('2027-01-12T10:00:00Z', '2027-01-12T11:00:00Z', 'cleaning')").run(); console.log(${migrations})`);
		must(await docker(['stop', name]), 'docker stop');
		const stopped = await inspect<{ ExitCode: number }>(name, '{{json .State}}');
		check(row, 'the old container stops by itself', stopped.ExitCode === 0, `exit ${stopped.ExitCode}`);
		must(await docker(['rm', name]), 'docker rm');
		await start(newTag, []);
		const after = await query(`console.log(JSON.stringify([${migrations}, d.prepare("select count(*) as n from block").get().n]))`);
		check(row, 'a new image applies the pending migration and keeps the data', before === full.entries.length - 1 && same(after, [full.entries.length, 1]), { before, after });
		const ids = [await inspect<string>(oldTag, '{{json .Id}}'), await inspect<string>(newTag, '{{json .Id}}')];
		check(row, 'the two images differ', ids[0] !== ids[1]);
	} finally {
		if (!interrupted) {
			must(await docker(['rm', '-f', name]), `removing ${name}`);
			must(await docker(['volume', 'rm', '-f', VOLUME]), `removing ${VOLUME}`);
		}
	}
}

// ---------------------------------------------------------------------------
// Compose: app behind Caddy
// ---------------------------------------------------------------------------

let ca: string | undefined;

const client = (service: string): Send => async (requests, options = {}) => {
	const r = must(await compose(['exec', '-T', service, 'node', '--input-type=module', '-'], { input: clientProgram(requests, { ...options, ca }) }), `client ${service}`);
	return JSON.parse(r.stdout) as Response[];
};

const containerId = async (service: string) => must(await compose(['ps', '-a', '-q', service]), 'ps').stdout.trim();
const appDb = async (body: string): Promise<unknown> => JSON.parse(must(await compose(['exec', '-T', 'app', ...DB_RUN], { input: DB_SCRIPT(body) }), 'app db').stdout);
const bookingCount = () => appDb('console.log(d.prepare("select count(*) as n from booking").get().n)');
const logsOf = async (service: string) => must(await compose(['logs', '--no-color', service]), 'logs').out;

/** The files on the data volume, seen from outside the app. */
const dataFiles = async (): Promise<string[]> =>
	must(await runOnce(['--network', 'none', '-v', `${PROJECT}_app_data:/data:ro`, '--entrypoint', 'ls', NODE_IMAGE, '-A', '/data']), 'ls /data').stdout.trim().split('\n');

/** A block of deploy/README.md as it is written there, on this run's container and volume. */
async function notesBlock(name: 'copy' | 'remove' | 'restore', env: NodeJS.ProcessEnv): Promise<Result> {
	const block = new RegExp(`<!-- deploy-check: ${name} -->\\n\`\`\`bash\\n([\\s\\S]*?)\`\`\``).exec(readFileSync(join(ROOT, 'deploy/README.md'), 'utf8'))?.[1];
	if (!block) throw new Error(`deploy/README.md has no block "${name}"`);
	const own = block.replaceAll('sudo ', '').replaceAll('sauna-booking-app-1', `${PROJECT}-app-1`).replaceAll('sauna-booking_app_data', `${PROJECT}_app_data`);
	if (/sauna-booking|\/opt\//.test(own)) throw new Error(`The block "${name}" would reach outside this run`);
	return run('bash', ['-c', own], { env });
}

async function checkCompose(config: Config, context: string): Promise<void> {
	const a = client('client-a');
	const b = client('client-b');
	const up = async (extra: string[] = [], env: NodeJS.ProcessEnv = {}) => must(await compose(['up', '-d', '--no-build', ...extra], { env, timeout: 300_000 }), 'compose up');
	const appUp = () => until('the app behind Caddy', 60, async () => (await a([{ url: `${ORIGIN}/` }]))[0].status === 200);
	const status = (r: Response[]) => r.map((x) => x.status || x);

	// The notes' look at the Caddyfile before Caddy starts
	const valid = await compose(['run', '--rm', '--no-deps', '-T', 'caddy', 'caddy', 'validate', '--config', '/etc/caddy/Caddyfile']);
	check('Notes', 'the Caddyfile check reads the mounted directory, and nothing is left running', valid.code === 0 && valid.out.includes('Valid configuration') && (await compose(['ps', '-a', '-q'])).stdout.trim() === '', `exit ${valid.code}`);

	await up();
	await until("Caddy's certificate authority", 60, async () => {
		const r = await compose(['exec', '-T', 'caddy', 'cat', '/data/caddy/pki/authorities/local/root.crt']);
		if (r.code === 0) ca = r.stdout;
		return r.code === 0;
	});
	await appUp();

	// Fresh volume
	const total = (JSON.parse(readFileSync(join(context, MIGRATIONS, 'meta/_journal.json'), 'utf8')) as { entries: unknown[] }).entries.length;
	const migrated = await appDb('console.log(d.prepare("select count(*) as n from __drizzle_migrations").get().n)');
	const [home] = await a([{ url: `${ORIGIN}/` }]);
	check('Fresh volume', 'all migrations ran and / is served over HTTPS', migrated === total && home.status === 200 && home.body.includes('Lueg i See'), { migrated, status: home.status });
	check('Fresh volume', 'the process is not root', must(await compose(['exec', '-T', 'app', 'id', '-u']), 'id').stdout.trim() === '1000');
	const env = JSON.parse(must(await compose(['exec', '-T', 'app', 'node', '-p', 'JSON.stringify(process.env)']), 'env').stdout) as Record<string, string>;
	check('Fresh volume', 'the app has its values unchanged and not ACME_EMAIL', env.SMTP_PASS === SMTP_PASS && env.ACME_EMAIL === undefined && env.ORIGIN === undefined);

	// HTTP
	const [plain, wwwPage, apex, admin] = await a([
		{ url: 'http://buchen.luegiseesauna.ch/admin/login?x=1' },
		{ url: 'https://www.luegiseesauna.ch/a?b=c' },
		{ url: 'https://luegiseesauna.ch/' },
		{ url: `${ORIGIN}/admin` }
	]);
	check('HTTP', 'port 80 on buchen redirects to HTTPS', plain.status === 308 && plain.headers.location === `${ORIGIN}/admin/login?x=1`, `${plain.status} ${String(plain.headers.location)}`);
	check('HTTP', 'www redirects to the apex, which serves the website', wwwPage.headers.location === 'https://luegiseesauna.ch/a?b=c' && apex.status === 200 && apex.body.includes('deploy-check website'));
	check('HTTP', '/admin leads to sign-in', admin.status === 303 && String(admin.headers.location).startsWith('/admin/login'));
	const published = [];
	for (const s of ['app', 'caddy']) published.push(...Object.values(await inspect<Record<string, unknown>>(await containerId(s), '{{json .NetworkSettings.Ports}}')).filter((p) => p !== null));
	check('HTTP', 'no container of the check publishes a port', published.length === 0);

	// Headers (Story 5.4): the CSP comes from the app, through Caddy. HSTS, nosniff and Referrer-Policy
	// come from the website's Caddyfile only, which this check does not use: the app sends none of them.
	const csp = (r: Response) => String(r.headers['content-security-policy'] ?? '');
	const strict = (r: Response) =>
		[`default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`].every((d) => csp(r).includes(d)) &&
		/(^|; )script-src 'self' 'sha256-[A-Za-z0-9+/]+=*' 'nonce-[A-Za-z0-9+/]+=*'(;|$)/.test(csp(r)) &&
		!/https?:|\*/.test(csp(r));
	const caddyHeaders = (r: Response) => ['strict-transport-security', 'x-content-type-options', 'referrer-policy'].filter((h) => r.headers[h] !== undefined);
	const [notFound] = await a([{ url: `${ORIGIN}/nothing-here` }]);
	check('Headers', 'the app sends its CSP through Caddy, on a page and a 404', [home, notFound].every(strict) && notFound.status === 404, csp(home));
	check('Headers', 'the app sends no HSTS, nosniff or Referrer-Policy (Caddy sets them)', [home, notFound, admin].every((r) => caddyHeaders(r).length === 0), [home, notFound, admin].flatMap(caddyHeaders).join(' '));
	for (const s of ['app', 'caddy']) {
		const config = await inspect<{ Type: string; Config: Record<string, string> }>(await containerId(s), '{{json .HostConfig.LogConfig}}');
		check('Logs', `${s}: Docker rotates its log at 10 MB, 3 files`, same({ driver: config.Type, options: config.Config }, LOGGING), JSON.stringify(config));
	}

	// Readiness (Story 5.5): the check loads in the image and reads the app's database; the fresh seed is
	// not ready. It names what to fix, never a value.
	const readiness = () => compose(['exec', '-T', 'app', 'npm', 'run', '-s', 'readiness'], { timeout: 90_000 });
	const fresh = await readiness();
	check('Readiness', 'fresh: exit 1, the seed items and no password, no env line', fresh.code === 1 && fresh.stdout.startsWith('Keybox code not set') && fresh.stdout.includes('No admin password set') && !/production env|development value/.test(fresh.stdout), `exit ${fresh.code}`);
	check('Readiness', 'prints no secret', privateIn(fresh.out) === -1);

	// Password
	const passwords = [`first ${randomBytes(6).toString('hex')}`, `second ${randomBytes(6).toString('hex')}`];
	private_.push(...passwords, 'wrong password');
	const setPassword = (password: string, extra: string[] = []) => compose(['exec', '-T', 'app', 'npm', 'run', 'set-admin-password', ...extra], { input: `${password}\n` });
	const signs = async (send: Send, password: string) => (await send([signInRequest(password)]))[0];
	const first = await setPassword(passwords[0]);
	check('Password', 'fresh: stored, and sign-in works over HTTPS', first.code === 0 && (await signs(b, passwords[0])).status === 303, first.out.trim().split('\n').at(-1));
	const again = await setPassword(passwords[1]);
	check('Password', 'again: refused, the first one stays', again.code === 1 && again.out.includes('already set') && (await signs(b, passwords[0])).status === 303, `exit ${again.code}`);
	const reset = await setPassword(passwords[1], ['--', '--reset']);
	const oldTry = await signs(b, passwords[0]);
	const session = await signs(b, passwords[1]);
	check('Password', '--reset: replaced', reset.code === 0 && oldTry.status === 400 && session.status === 303, reset.out.trim().split('\n').at(-1));
	check('Password', 'the password is not printed', ![first, again, reset].some((r) => passwords.some((p) => r.out.includes(p))));
	const afterPassword = await readiness();
	check('Readiness', 'with a password: no password line, still exit 1', afterPassword.code === 1 && !afterPassword.stdout.includes('No admin password set') && privateIn(afterPassword.out) === -1, `exit ${afterPassword.code}`);
	const cookie = String(session.headers['set-cookie'] ?? '');
	check('Password', 'the session cookie is Secure and HttpOnly', /Secure/i.test(cookie) && /HttpOnly/i.test(cookie));
	private_.push(/admin_session=([^;,]+)/.exec(cookie)?.[1] ?? 'no session');

	// Mail (Story 5.2): the test email command loads in the image and sends over SMTP; nothing listens on
	// the run's SMTP host (the app container's own 127.0.0.1), so it reports an installation problem.
	const outboxRows = () => appDb('console.log(d.prepare("select count(*) as n from outbox").get().n)');
	const rowsBefore = await outboxRows();
	const mailTest = await compose(['exec', '-T', 'app', 'npm', 'run', '-s', 'mail:test', '--', 'probe@deploy-check.invalid'], { timeout: 90_000 });
	check('Mail', 'mail:test ends within 90 s', !mailTest.out.includes('timed out after'), mailTest.out.includes('timed out after') ? 'mail:test timed out' : '');
	check('Mail', 'mail:test runs: transient without a server, exit 1', mailTest.code === 1 && /^transient \S+$/.test(mailTest.stdout.trim()), `exit ${mailTest.code} ${mailTest.stdout.trim()}`);
	check('Mail', 'mail:test writes no outbox row and prints no secret', (await outboxRows()) === rowsBefore && privateIn(mailTest.out) === -1);

	// Rate limit: every wrong try claims another address, the last one claims B's.
	const ip = async (service: string) => Object.values(await inspect<Record<string, { IPAddress: string }>>(await containerId(service), '{{json .NetworkSettings.Networks}}'))[0].IPAddress;
	const ips = { a: await ip('client-a'), b: await ip('client-b') };
	const tries = await a([1, 2, 3, 4, 5].map((n) => signInRequest(`wrong password ${n}`, { headers: { 'x-forwarded-for': `203.0.113.${n}` } })));
	check('Rate limit', '5 wrong passwords from A are answered as wrong', tries.every((r) => r.status === 400), status(tries));
	const sixth = await a([signInRequest(passwords[1]), signInRequest(passwords[1], { headers: { 'x-forwarded-for': `203.0.113.77, ${ips.b}` } })]);
	check('Rate limit', 'A is limited, also with a spoofed X-Forwarded-For', sixth.every((r) => r.status === 429), status(sixth));
	const other = await signs(b, passwords[1]);
	check('Rate limit', 'B is not limited', other.status === 303, `${other.status}`);

	// Logs
	const contact = { firstName: 'Zacharias', lastName: 'Pruefling', street: 'Prueflingsweg 1', postalCode: '6204', city: 'Sempach', email: 'zacharias.pruefling@deploy-check.invalid', mobile: '+41791112233' };
	const keyboxCode = `KB${randomBytes(4).toString('hex')}`;
	private_.push(...Object.values(contact), 'Zacharias', '791112233', keyboxCode);
	const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
	await appDb(`d.prepare('update season set start_date = ?, end_date = ?').run(${JSON.stringify(day(-2))}, ${JSON.stringify(day(60))}); d.prepare("update setting set keybox_code = ?, lock_code = '2468', keybox_instructions_de = 'Tor', keybox_instructions_en = 'Gate', admin_contact = 'ops@deploy-check.invalid'").run(${JSON.stringify(keyboxCode)}); console.log(1)`);
	const bookAs = async (n: number) => {
		const path = await book(a, { ...contact, email: `gast${n}.pruefling@deploy-check.invalid` });
		private_.push(`gast${n}.pruefling`, /^\/booked\/([^/?]+)/.exec(path)?.[1] ?? path);
		return path;
	};
	const booked = await bookAs(1);
	check('Logs', 'a booking works through Caddy', booked.startsWith('/booked/') && (await bookingCount()) === 1);
	const [malformed, missing, foreign, direct, cut] = await b([
		{ url: `${ORIGIN}/%E0%A4%A` },
		{ url: `${ORIGIN}/nope?email=${contact.email}` },
		signInRequest(passwords[1], { headers: { origin: 'https://evil.example' } }),
		signInRequest(passwords[1], { url: 'http://app:3000/admin/login' }),
		{ url: `${ORIGIN}${/^[^?]*/.exec(booked)?.[0]}`, form: contact, headers: { origin: ORIGIN } }
	]);
	check('Logs', 'the errors happened (400, 404, 403, 500, 405)', same(status([malformed, missing, foreign, direct, cut]), [400, 404, 403, 500, 405]), status([malformed, missing, foreign, direct, cut]));
	check('Headers', 'the error pages of the 404 and the 500 carry the CSP', strict(missing) && strict(direct), `${csp(missing)} | ${csp(direct)}`);
	await until('a send attempt in the log', 100, async () => /\[worker\] outbox \d+ confirmation/.test(await logsOf('app')));
	const logs = { app: await logsOf('app'), caddy: await logsOf('caddy') };
	checkPrivate('app running', logs.app, '[worker] outbox');
	checkPrivate('caddy', logs.caddy, 'serving initial configuration');
	check('Logs', 'app: no request lines and no client address', ![ips.a, ips.b, '/book/', '/booked/'].some((p) => logs.app.includes(p)));
	// Caddy's error log is not an access log: it writes a line, with client address and URL, only when the
	// app cannot be reached (see the open point after SIGTERM and deploy/README.md).
	const caddyLines = logs.caddy.split('\n').filter((l) => !l.includes('"logger":"http.log.error"'));
	const access = caddyLines.filter((l) => [ips.a, ips.b, '"request"', 'http.log.access', '/book', '/admin'].some((p) => l.includes(p)));
	check('Logs', 'caddy: no access log (no client address, no request)', caddyLines.length > 1 && access.length === 0, access.join('\n'));
	console.log(logs.app.split('\n').map((l) => `     ${l}`).join('\n'));

	// SIGTERM
	must(await compose(['exec', '-T', 'app', 'sh', '-c', 'ls /data/app.sqlite-wal']), 'a WAL while running');
	const id = await containerId('app');
	const from = Date.now();
	must(await compose(['stop', 'app']), 'compose stop');
	const ms = Date.now() - from;
	const stopped = await inspect<{ ExitCode: number; Running: boolean }>(id, '{{json .State}}');
	check('SIGTERM', 'ends by itself within the grace period', !stopped.Running && ms < GRACE_S * 1000 && stopped.ExitCode === 0, `${ms} ms, exit ${stopped.ExitCode}`);
	const files = await dataFiles();
	check('SIGTERM', 'no WAL left to replay', files.includes('app.sqlite') && !files.some((f) => /-(wal|shm)$/.test(f)), files.join(' '));
	checkPrivate('app after the stop', await logsOf('app'), '[worker] outbox');
	const [outage] = await a([{ url: `${ORIGIN}/book/2027-01-12/1800` }]);
	const outageLog = (await logsOf('caddy')).slice(logs.caddy.length);
	check('Logs', 'caddy while the app is stopped: answers 502 and logs no contact data', outage.status === 502 && privateIn(outageLog) === -1, `${outage.status}`);
	const named = [outageLog.includes(ips.a) && 'the client address', outageLog.includes('/book/2027-01-12') && 'the URL'].filter(Boolean);
	if (named.length > 0) openPoint(`Caddy's error log names ${named.join(' and ')} of each request while the app is away (decision open, deploy/README.md "Known")`);
	else note("Caddy's error log names no client and no URL while the app is away");

	// The notes: copy before an update with a migration, after a clean stop
	const commit = { RUNNING: head, GOOD: head };
	const copy = await notesBlock('copy', commit);
	const copied = `before-update-${head}`;
	check('Notes', 'copy: made after a clean stop', copy.out.includes('copied to') && (await dataFiles()).includes(copied), copy.out.trim().split('\n').at(-1));
	const twice = await notesBlock('copy', commit);
	check('Notes', 'copy: a second one for the same commit is refused', twice.out.includes('STOP') && !twice.out.includes('copied to'));
	const nameless = await notesBlock('copy', {});
	check('Notes', 'copy: refused without the commit', nameless.out.includes('STOP') && !(await dataFiles()).some((f) => f === 'before-update-' || f === 'copying'));

	await up(['app']);
	await appUp();
	check('SIGTERM', 'the booking is there after the start', (await bookingCount()) === 1);
	const whileUp = [await notesBlock('restore', commit), await notesBlock('copy', { RUNNING: 'other' })];
	check('Notes', 'copy and restore: refused while the app runs', whileUp.every((r) => r.out.includes('STOP')) && !(await dataFiles()).some((f) => f.startsWith('replaced-') || f.endsWith('-other')));

	const second = await bookAs(2);
	must(await compose(['kill', 'app']), 'compose kill');
	const killed = await inspect<{ ExitCode: number; Running: boolean }>(await containerId('app'), '{{json .State}}');
	checkPrivate('app after the kill', await logsOf('app'), 'Listening on');
	const hard = await dataFiles();
	await up(['app']);
	await appUp();
	check('SIGTERM', 'a hard stop loses nothing (there was a WAL to replay)', !killed.Running && killed.ExitCode === 137 && hard.includes('app.sqlite-wal') && second.startsWith('/booked/') && (await bookingCount()) === 2, `exit ${killed.ExitCode}; ${hard.join(' ')}`);
	checkPrivate('app after the recovery', await logsOf('app'), 'Listening on');

	// The notes: restore over a database that was not closed, so its WAL must not stay
	must(await compose(['kill', 'app']), 'compose kill');
	const none = await notesBlock('restore', { GOOD: 'unknown' });
	check('Notes', 'restore: refused without a copy for the commit, and nothing moved', none.out.includes('STOP') && (await dataFiles()).includes('app.sqlite-wal'));
	const restore = await notesBlock('restore', commit);
	const restored = await dataFiles();
	check('Notes', 'restore: the files of before are back, the present ones are kept apart with their WAL', restore.out.includes('restored from') && restored.includes(`replaced-${head}`) && !restored.some((f) => /-(wal|shm)$/.test(f)), restored.join(' '));
	const restoreTwice = await notesBlock('restore', commit);
	check('Notes', 'restore: a second one is refused', restoreTwice.out.includes('STOP'));
	await up(['app']);
	await appUp();
	check('Notes', 'restore: the app runs on it, with the bookings of the copy', (await bookingCount()) === 1 && (await appDb('console.log(JSON.stringify(d.pragma("integrity_check")))') as { integrity_check: string }[])[0].integrity_check === 'ok');
	const removed = await notesBlock('remove', {});
	check('Notes', 'remove: the copy and the replaced files are gone, the database is not', removed.code === 0 && !(await dataFiles()).some((f) => /^(before-update|replaced|copying)/.test(f)) && (await bookingCount()) === 1);
	await bookAs(3);

	// Restart with a new image
	const started = async (service: string) => inspect<string>(await containerId(service), '{{json .State.StartedAt}}');
	const before = { caddy: await started('caddy'), caddyId: await containerId('caddy'), appId: await containerId('app') };
	const onNew = { DEPLOY_CHECK_IMAGE: `${IMAGE}:2` };
	await up([], onNew);
	await appUp();
	check('Restart', 'compose up with a new image restarts only app and keeps the bookings', (await started('caddy')) === before.caddy && (await containerId('caddy')) === before.caddyId && (await containerId('app')) !== before.appId && (await bookingCount()) === 2);

	// Memory: the peak with four argon2 checks at once (libuv's thread pool) and page loads beside them.
	const load = await Promise.all([
		b(Array.from({ length: 8 }, (_, n) => signInRequest(`wrong password ${n}`)), { parallel: true }),
		a(Array.from({ length: 100 }, () => ({ url: `${ORIGIN}/` })), { parallel: true })
	]);
	check('Memory', 'the load ran (5 password checks at once, 100 pages)', load[0].filter((r) => r.status === 400).length === 5 && load[1].every((r) => r.status === 200), status(load[0]));
	const cgroup = async (file: string) => Number(must(await compose(['exec', '-T', 'app', 'cat', `/sys/fs/cgroup/${file}`]), file).stdout.trim());
	const limit = Number(config.services.app.mem_limit);
	const peak = await cgroup('memory.peak');
	const state = await inspect<{ OOMKilled: boolean }>(await containerId('app'), '{{json .State}}');
	const mib = (n: number) => `${Math.round(n / 1024 / 1024)} MiB`;
	check('Memory', 'the peak stays below 80 % of the limit, which is in force, and nothing was killed', (await cgroup('memory.max')) === limit && peak < 0.8 * limit && !state.OOMKilled, `peak ${mib(peak)}, after the load ${mib(await cgroup('memory.current'))}, limit ${mib(limit)}`);
	checkPrivate('app after the update and the load', await logsOf('app'), 'Listening on');

	// A missing variable under the restart policy
	writeEnv({ ...envValues, SMTP_PASS: '' });
	must(await compose(['up', '-d', '--no-build', 'app'], { env: onNew }), 'compose up');
	await until('a restart', 30, async () => (await inspect<number>(await containerId('app'), '{{json .RestartCount}}')) >= 2);
	// For a moment during each try it is up.
	let ps = '';
	await until('ps to say Restarting', 30, async () => (ps = (await compose(['ps', '-a', 'app'])).stdout).includes('Restarting ('));
	const refused = await logsOf('app');
	const namedLines = refused.split('Missing environment variable: SMTP_PASS.').length - 1;
	const [website] = await a([{ url: 'https://luegiseesauna.ch/' }]);
	check('Missing variable', 'the restart policy does not hide it: every try is logged, ps says Restarting', namedLines >= 2 && ps.includes('Restarting (1)'), `${namedLines} log lines`);
	check('Missing variable', 'the website is served meanwhile', website.status === 200);
	checkPrivate('app that refuses to start', refused, 'Missing environment variable');
	checkPrivate('caddy at the end', await logsOf('caddy'), 'serving initial configuration');
}

// ---------------------------------------------------------------------------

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

let cleaning: Promise<void> | undefined;
const cleanUp = () => (cleaning ??= removeAll());

async function removeAll(): Promise<void> {
	if (!args.includes('--static')) {
		writeEnv(envValues);
		await compose(['down', '-v', '--remove-orphans', '--timeout', '1'], { cleanup: true });
		for (const left of await leftovers()) {
			const [what, name] = left.split(' ');
			const command = { container: ['rm', '-f', '-v', name], network: ['network', 'rm', name], volume: ['volume', 'rm', '-f', name], image: ['image', 'rm', name] }[what];
			if (command) await docker(command, { cleanup: true });
		}
		const still = await leftovers();
		check('Clean up', 'nothing of this run is left in Docker', still.length === 0, still.join(', '));
	}
	rmSync(tmp, { recursive: true, force: true });
}

function summary(): void {
	const failed = results.filter((r) => !r.ok);
	console.log('');
	for (const text of open) console.log(`OPEN ${text}`);
	for (const f of failed) console.log(`FAIL [${f.row}] ${f.name}`);
	// The last line says what it stands for.
	const limits = [
		args.includes('--static') && 'static checks only, no image was built',
		!args.includes('--static') && args.includes('--native') && 'NATIVE PLATFORM ONLY',
		dirty && 'UNCOMMITTED CHANGES are not in the image',
		interrupted && 'INTERRUPTED',
		open.length > 0 && `${open.length} open point${open.length > 1 ? 's' : ''} above`
	].filter(Boolean);
	console.log(`${results.length - failed.length} of ${results.length} checks passed${head ? ` for ${head.slice(0, 12)}` : ''}${limits.length > 0 ? ` (${limits.join('; ')})` : ''}.`);
	process.exitCode = interrupted ? 130 : failed.length > 0 ? 1 : 0;
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
	process.on(signal, () => {
		if (interrupted) return;
		interrupted = true;
		console.log(`${signal}: cleaning up`);
		// The run ends with the rejection of its present command, and cleans up in `finally`.
		for (const child of children) child.kill('SIGTERM');
	});
}

let dirty = false;
try {
	const config = await staticChecks();
	if (!args.includes('--static')) {
		must(await docker(['info']), 'Docker is not running: docker info');
		// _bmad-output never reaches the image.
		const status = must(await run('git', ['status', '--porcelain', '--', ':(exclude)_bmad-output']), 'git status').stdout.trim();
		dirty = status !== '';
		if (dirty) note(`uncommitted changes are not in the image:\n${status}`);
		head = must(await run('git', ['rev-parse', 'HEAD']), 'git rev-parse').stdout.trim();
		const native = must(await docker(['version', '--format', '{{.Server.Arch}}']), 'docker version').stdout.trim();
		const platforms = [`linux/${native}`, ...(args.includes('--native') ? [] : [native === 'arm64' ? 'linux/amd64' : 'linux/arm64'])];
		const context = await buildContext();
		await checkContext(context);
		for (const [i, platform] of platforms.entries()) {
			const tag = i === 0 ? `${IMAGE}:1` : `${IMAGE}:other`;
			const built = await build(tag, context, ['--platform', platform]);
			check(`Image ${platform}`, 'builds from a clean checkout', built);
			if (!built) continue;
			await checkImage(tag, platform);
			await checkRuns(tag, platform);
		}
		if (!(await build(`${IMAGE}:2`, context, ['--platform', platforms[0], '--label', 'deploy-check=2']))) throw new Error('The second image did not build');
		await checkRefusals(`${IMAGE}:1`);
		await checkUpdate(`${IMAGE}:1`, `${IMAGE}:2`, context);
		await checkCompose(config, context);
	}
} catch (error) {
	check('Run', 'ended early', false, error instanceof Error ? error.message : String(error));
	if (!args.includes('--static') && !interrupted) console.log((await compose(['logs', '--no-color', '--tail', '30']).catch(() => ({ out: '' }))).out);
} finally {
	await cleanUp();
}
summary();
