// `npm run deploy:check`: the deployment on the dev machine (Story 5.1), before anything goes to the VPS.
//   npm run deploy:check              → static checks, image for both platforms, then the matrix on compose
//   npm run deploy:check -- --static  → what needs no Docker daemon (reads docker-compose.yml only)
//   npm run deploy:check -- --native  → without the emulated other platform
// It builds from a clean checkout of HEAD, publishes no port, uses Caddy's own certificate authority
// (never installed anywhere), generates its secrets for the run, and removes its own containers, networks,
// volumes and images afterwards. The build cache and the two base images stay.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { ENV_VARIABLES } from '#lib/server/env-parse.ts';
import { book, clientProgram, ORIGIN, signInRequest, type Response, type Send } from './deploy-check/http.ts';

const ROOT = resolve(import.meta.dirname, '..');
const PROJECT = `sauna-deploy-check-${process.pid}`;
const IMAGE = `${PROJECT}-app`;
const VOLUME = `${PROJECT}-update`;
const NODE_IMAGE = 'node:26.13.0-alpine3.24';
/** Compose's `stop_grace_period`, checked below. */
const GRACE_S = 30;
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

// ---------------------------------------------------------------------------
// Processes
// ---------------------------------------------------------------------------

type Result = { code: number; out: string; stdout: string };

/** A small env: nothing of the developer's shell may stand in for a missing variable. */
const baseEnv = (): NodeJS.ProcessEnv => ({ PATH: process.env.PATH, HOME: process.env.HOME, DOCKER_HOST: process.env.DOCKER_HOST, DEPLOY_CHECK_IMAGE: `${IMAGE}:1` });

function docker(command: string[], { input = '', timeout = 120_000, env = {}, cwd = ROOT }: { input?: string; timeout?: number; env?: NodeJS.ProcessEnv; cwd?: string } = {}): Result {
	const r = spawnSync('docker', command, { cwd, input, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024, env: { ...baseEnv(), ...env } });
	if (r.error) return { code: -1, out: `${r.error.message}\n${r.stdout ?? ''}${r.stderr ?? ''}`, stdout: r.stdout ?? '' };
	return { code: r.status ?? -1, out: r.stdout + r.stderr, stdout: r.stdout };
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
	SMTP_USER: 'deploy-check',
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

const compose = (command: string[], options: Parameters<typeof docker>[1] = {}) =>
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
	stop_grace_period?: string;
};
type Config = { services: Record<string, Service>; volumes: Record<string, unknown> };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function staticChecks(): Config {
	const row = 'Compose file';
	writeEnv(envValues);
	const config = (env: string, extra: string[] = []) => docker(['compose', '-p', PROJECT, '--env-file', env, '-f', 'docker-compose.yml', ...extra, 'config', '--format', 'json']);
	const parsed = JSON.parse(must(config(ENV_FILE), 'docker compose config').stdout) as Config;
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
	check(row, 'app has a memory limit', Number(app.mem_limit) > 0, `${Number(app.mem_limit) / 1024 / 1024} MiB`);
	check(row, `app has ${GRACE_S} s to stop`, app.stop_grace_period === `${GRACE_S}s`, app.stop_grace_period);

	const names = readFileSync(join(ROOT, '.env.production.example'), 'utf8').split('\n').filter((l) => l !== '' && !l.startsWith('#'));
	check(row, '.env.production.example lists the names, without values', same([...names].sort(), Object.keys(envValues).map((n) => `${n}=`).sort()), names.join(' '));

	const withoutAcme = join(tmp, 'env-no-acme');
	writeFileSync(withoutAcme, 'SMTP_HOST=x\n');
	const refused = config(withoutAcme);
	check(row, 'compose stops when ACME_EMAIL is missing', refused.code !== 0 && refused.out.includes('ACME_EMAIL'));

	// The overlay of this check must never publish a port or mount the website's folders.
	const merged = JSON.parse(must(config(ENV_FILE, ['-f', 'scripts/deploy-check/compose.yml']), 'merged config').stdout) as Config;
	const services = Object.values(merged.services);
	if (services.some((s) => s.ports !== undefined || s.volumes?.some((v) => v.source.startsWith('/opt/')))) throw new Error('The test overlay would publish a port or mount /opt');
	return parsed;
}

// ---------------------------------------------------------------------------
// Image
// ---------------------------------------------------------------------------

const MARKER = `deploy-check-decoy-${randomBytes(8).toString('hex')}`;

/** A clean checkout of HEAD, plus decoys of everything that must stay out. */
function buildContext(): string {
	const dir = join(tmp, 'context');
	mkdirSync(dir);
	const tar = spawnSync('git', ['archive', '--format=tar', 'HEAD'], { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 });
	if (tar.status !== 0) throw new Error('git archive failed');
	if (spawnSync('tar', ['-x', '-C', dir], { input: tar.stdout }).status !== 0) throw new Error('tar failed');
	for (const path of ['.env', '.env.production', '.env.local', 'data/app.sqlite', '_bmad/x', '_bmad-output/x', '.git/x', 'node_modules/decoy', 'build/decoy', 'build-browser/x', 'browser/x']) {
		const file = join(dir, path);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, `${MARKER}\n`);
	}
	return dir;
}

function build(tag: string, context: string, extra: string[] = []): boolean {
	const started = Date.now();
	const r = docker(['buildx', 'build', '--load', '-t', tag, ...extra, context], { timeout: 1_500_000 });
	if (r.code !== 0) console.log(r.out.slice(-5000));
	note(`build ${tag} ${extra.join(' ')}: exit ${r.code}, ${Math.round((Date.now() - started) / 1000)} s`);
	return r.code === 0;
}

const runEnv = (values: Record<string, string>) => Object.entries(values).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
const fullEnv: Record<string, string> = { DATABASE_PATH: '/data/app.sqlite', ...appValues };

const inspect = <T>(name: string, format: string): T => JSON.parse(must(docker(['inspect', '--format', format, name]), `inspect ${name}`).stdout) as T;

function checkImage(tag: string, platform: string): void {
	const row = `Image ${platform}`;
	const sh = (script: string) => docker(['run', '--rm', '--network', 'none', '--platform', platform, '--entrypoint', 'sh', tag, '-c', script], { timeout: 300_000 });
	const arch = sh('uname -m; id -u; node -v');
	const want = platform.endsWith('amd64') ? 'x86_64' : 'aarch64';
	check(row, 'runs on its platform, not as root, on Node 26.13.0', same(arch.stdout.trim().split('\n'), [want, '1000', 'v26.13.0']), arch.stdout.trim().replaceAll('\n', ' '));
	const config = inspect<{ User: string; Env: string[]; ExposedPorts: Record<string, unknown> }>(tag, '{{json .Config}}');
	check(row, 'user node, NODE_ENV=production, port 3000', config.User === 'node' && config.Env.includes('NODE_ENV=production') && same(Object.keys(config.ExposedPorts), ['3000/tcp']));
	check(row, 'no secret in the image env', !config.Env.some((e) => /SMTP|SECRET|MAIL|ACME/.test(e)), config.Env.map((e) => e.split('=')[0]).join(' '));
	const tools = sh('for t in python3 make g++ gcc cc git; do command -v $t; done; for d in vite @playwright/test drizzle-kit eslint vitest svelte @sveltejs/kit; do [ -e /app/node_modules/$d/package.json ] && echo $d; done; true');
	check(row, 'no build tools and no development dependencies', tools.code === 0 && tools.stdout.trim() === '', tools.out.trim());
	const entries = sh('ls -A /app');
	check(row, 'holds build, src, scripts, package.json and node_modules only', same(entries.stdout.trim().split('\n').sort(), ['build', 'node_modules', 'package.json', 'scripts', 'src']), entries.stdout.trim().replaceAll('\n', ' '));
	const leaks = sh(`grep -rl ${MARKER} /app /data /home /root /tmp 2>/dev/null; find / -xdev -name '.env*' -not -path '/proc/*' 2>/dev/null; true`);
	check(row, 'no .env, data, _bmad, .git or local build in it', leaks.code === 0 && leaks.stdout.trim() === '', leaks.out.trim());
	const owner = sh(`stat -c '%U' /data /app /app/build; touch /data/x && echo writable; touch /app/x 2>/dev/null || echo read-only; ls /app/${MIGRATIONS}/meta/_journal.json`);
	check(row, '/data belongs to the app user, the code does not, the migrations are there', same(owner.stdout.trim().split('\n'), ['node', 'root', 'root', 'writable', 'read-only', `/app/${MIGRATIONS}/meta/_journal.json`]), owner.out.trim().replaceAll('\n', ' '));
	note(`${tag} (${platform}): ${Math.round(inspect<number>(tag, '{{json .Size}}') / 1024 / 1024)} MiB`);
}

/** The decoys against the build stage, which copies the whole context: what .dockerignore lets through is there. */
function checkContext(context: string, platform: string): void {
	const tag = `${IMAGE}:stage`;
	if (!build(tag, context, ['--platform', platform, '--target', 'build'])) throw new Error('The build stage did not build');
	const r = docker(['run', '--rm', '--network', 'none', '--entrypoint', 'sh', tag, '-c', `grep -rl ${MARKER} /app; [ -e /app/src/hooks.server.ts ] && echo context-is-there`]);
	check(`Image ${platform}`, '.dockerignore keeps .env*, data, _bmad*, .git, node_modules, build* and browser out of the build stage too', r.stdout.trim() === 'context-is-there', r.out.trim().replaceAll('\n', ' '));
}

/** The built image on its platform: both native modules, the password command, a page. */
async function checkRuns(tag: string, platform: string): Promise<void> {
	const row = `Image ${platform}`;
	const name = `${PROJECT}-run`;
	must(docker(['run', '-d', '--name', name, '--init', '--network', 'none', '--platform', platform, ...runEnv(fullEnv), tag]), 'docker run');
	try {
		await until('the app to listen', 90, () => docker(['logs', name]).out.includes('Listening on'));
		const page = docker(['exec', name, 'node', '-e', "fetch('http://127.0.0.1:3000/').then(async (r) => console.log(r.status, (await r.text()).length > 1000))"], { timeout: 60_000 });
		check(row, 'serves / (better-sqlite3 works)', page.stdout.trim() === '200 true', page.out.trim());
		const set = docker(['exec', '-i', name, 'npm', 'run', 'set-admin-password'], { input: 'a throwaway password\n', timeout: 90_000 });
		check(row, 'set-admin-password runs (argon2 works)', set.code === 0 && set.out.includes('Admin password set.'), set.out.trim().slice(-120));
	} finally {
		docker(['rm', '-f', '-v', name]);
	}
}

// ---------------------------------------------------------------------------
// Refusals at start
// ---------------------------------------------------------------------------

function checkRefusals(tag: string): void {
	const start = (values: Record<string, string>) => docker(['run', '--rm', '--network', 'none', '--init', ...runEnv(values), tag], { timeout: 30_000 });
	for (const name of ENV_VARIABLES) {
		for (const blank of [false, true]) {
			const values = { ...fullEnv };
			if (blank) values[name] = '  ';
			else delete values[name];
			const r = start(values);
			check('Missing variable', `${name} ${blank ? 'blank' : 'unset'}: exits with an error that names it`, r.code === 1 && r.out.includes(`Missing environment variable: ${name}.`) && !r.out.includes('Listening'), `exit ${r.code}`);
		}
	}
	const dev = start({ ...fullEnv, GUEST_KEY_SECRET: 'dev-only-not-for-production-0123456789' });
	check('Dev secret', 'exits with an error that names GUEST_KEY_SECRET, not its value', dev.code === 1 && dev.out.includes('GUEST_KEY_SECRET must be') && !dev.out.includes('not-for-production-0123') && !dev.out.includes('Listening'), `exit ${dev.code}`);
}

// ---------------------------------------------------------------------------
// New image on an old database
// ---------------------------------------------------------------------------

const DB_SCRIPT = (body: string) => `const D = require('better-sqlite3'); const d = new D('/data/app.sqlite'); d.pragma('busy_timeout = 5000'); ${body}`;
const DB_RUN = ['node', '--input-type=commonjs', '-'];

async function checkUpdate(oldTag: string, newTag: string): Promise<void> {
	const row = 'Restart';
	// The release before: the same code without the last migration.
	const old = join(tmp, 'migrations');
	cpSync(join(ROOT, MIGRATIONS), old, { recursive: true });
	const journal = join(old, 'meta', '_journal.json');
	const full = JSON.parse(readFileSync(journal, 'utf8')) as { entries: unknown[] };
	writeFileSync(journal, JSON.stringify({ ...full, entries: full.entries.slice(0, -1) }));
	const name = `${PROJECT}-update`;
	const run = async (tag: string, extra: string[]) => {
		must(docker(['run', '-d', '--name', name, '--init', '--network', 'none', '-v', `${VOLUME}:/data`, ...extra, ...runEnv(fullEnv), tag]), 'docker run');
		await until('the app to listen', 60, () => docker(['logs', name]).out.includes('Listening on'));
	};
	const query = (body: string) => JSON.parse(must(docker(['exec', '-i', name, ...DB_RUN], { input: DB_SCRIPT(body) }), 'query').stdout) as unknown;
	const migrations = 'd.prepare("select count(*) as n from __drizzle_migrations").get().n';
	try {
		await run(oldTag, ['-v', `${old}:/app/${MIGRATIONS}:ro`]);
		const before = query(`d.prepare("insert into block (start_at, end_at, reason) values ('2027-01-12T10:00:00Z', '2027-01-12T11:00:00Z', 'cleaning')").run(); console.log(${migrations})`);
		docker(['stop', name]);
		docker(['rm', name]);
		await run(newTag, []);
		const after = query(`console.log(JSON.stringify([${migrations}, d.prepare("select count(*) as n from block").get().n]))`);
		check(row, 'a new image applies the pending migration and keeps the data', before === full.entries.length - 1 && same(after, [full.entries.length, 1]), { before, after });
		const ids = [inspect<string>(oldTag, '{{json .Id}}'), inspect<string>(newTag, '{{json .Id}}')];
		check(row, 'the two images differ', ids[0] !== ids[1]);
	} finally {
		docker(['rm', '-f', name]);
		docker(['volume', 'rm', VOLUME]);
	}
}

// ---------------------------------------------------------------------------
// Compose: app behind Caddy
// ---------------------------------------------------------------------------

let ca: string | undefined;

const client = (service: string): Send => async (requests, options = {}) => {
	const r = must(compose(['exec', '-T', service, 'node', '--input-type=module', '-'], { input: clientProgram(requests, { ...options, ca }) }), `client ${service}`);
	return JSON.parse(r.stdout) as Response[];
};

const containerId = (service: string) => must(compose(['ps', '-a', '-q', service]), 'ps').stdout.trim();
const appDb = (body: string): unknown => JSON.parse(must(compose(['exec', '-T', 'app', ...DB_RUN], { input: DB_SCRIPT(body) }), 'app db').stdout);
const bookingCount = () => appDb('console.log(d.prepare("select count(*) as n from booking").get().n)');

/** The files on the data volume, seen from outside the app. */
const dataFiles = (): string[] =>
	must(docker(['run', '--rm', '--network', 'none', '-v', `${PROJECT}_app_data:/data:ro`, '--entrypoint', 'ls', NODE_IMAGE, '-A', '/data']), 'ls /data').stdout.trim().split('\n');

async function checkCompose(config: Config): Promise<void> {
	const a = client('client-a');
	const b = client('client-b');
	const up = (extra: string[] = [], env: NodeJS.ProcessEnv = {}) => must(compose(['up', '-d', '--no-build', ...extra], { env, timeout: 300_000 }), 'compose up');
	const appUp = () => until('the app behind Caddy', 60, async () => (await a([{ url: `${ORIGIN}/` }]))[0].status === 200);
	const status = (r: Response[]) => r.map((x) => x.status || x);

	up();
	await until("Caddy's certificate authority", 60, () => {
		const r = compose(['exec', '-T', 'caddy', 'cat', '/data/caddy/pki/authorities/local/root.crt']);
		if (r.code === 0) ca = r.stdout;
		return r.code === 0;
	});
	await appUp();

	// Fresh volume
	const total = (JSON.parse(readFileSync(join(ROOT, MIGRATIONS, 'meta/_journal.json'), 'utf8')) as { entries: unknown[] }).entries.length;
	const migrated = appDb('console.log(d.prepare("select count(*) as n from __drizzle_migrations").get().n)');
	const [home] = await a([{ url: `${ORIGIN}/` }]);
	check('Fresh volume', 'all migrations ran and / is served over HTTPS', migrated === total && home.status === 200 && home.body.includes('Lueg i See'), { migrated, status: home.status });
	check('Fresh volume', 'the process is not root', must(compose(['exec', '-T', 'app', 'id', '-u']), 'id').stdout.trim() === '1000');
	const env = JSON.parse(must(compose(['exec', '-T', 'app', 'node', '-p', 'JSON.stringify(process.env)']), 'env').stdout) as Record<string, string>;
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
	check('HTTP', 'no container of the check publishes a port', ['app', 'caddy'].every((s) => Object.values(inspect<Record<string, unknown>>(containerId(s), '{{json .NetworkSettings.Ports}}')).every((p) => p === null)));

	// Password
	const passwords = [`first ${randomBytes(6).toString('hex')}`, `second ${randomBytes(6).toString('hex')}`];
	const setPassword = (password: string, extra: string[] = []) => compose(['exec', '-T', 'app', 'npm', 'run', 'set-admin-password', ...extra], { input: `${password}\n` });
	const signs = async (send: Send, password: string) => (await send([signInRequest(password)]))[0];
	const first = setPassword(passwords[0]);
	check('Password', 'fresh: stored, and sign-in works over HTTPS', first.code === 0 && (await signs(b, passwords[0])).status === 303, first.out.trim().split('\n').at(-1));
	const again = setPassword(passwords[1]);
	check('Password', 'again: refused, the first one stays', again.code === 1 && again.out.includes('already set') && (await signs(b, passwords[0])).status === 303, `exit ${again.code}`);
	const reset = setPassword(passwords[1], ['--', '--reset']);
	const oldTry = await signs(b, passwords[0]);
	const session = await signs(b, passwords[1]);
	check('Password', '--reset: replaced', reset.code === 0 && oldTry.status === 400 && session.status === 303, reset.out.trim().split('\n').at(-1));
	check('Password', 'the password is not printed', ![first, again, reset].some((r) => passwords.some((p) => r.out.includes(p))));
	const cookie = String(session.headers['set-cookie'] ?? '');
	check('Password', 'the session cookie is Secure and HttpOnly', /Secure/i.test(cookie) && /HttpOnly/i.test(cookie));

	const sessionId = /admin_session=([^;,]+)/.exec(cookie)?.[1] ?? cookie;

	// Rate limit: every wrong try claims another address, the last one claims B's.
	const ip = (service: string) => Object.values(inspect<Record<string, { IPAddress: string }>>(containerId(service), '{{json .NetworkSettings.Networks}}'))[0].IPAddress;
	const ips = { a: ip('client-a'), b: ip('client-b'), caddy: ip('caddy') };
	const tries = await a([1, 2, 3, 4, 5].map((n) => signInRequest(`wrong password ${n}`, { headers: { 'x-forwarded-for': `203.0.113.${n}` } })));
	check('Rate limit', '5 wrong passwords from A are answered as wrong', tries.every((r) => r.status === 400), status(tries));
	const sixth = await a([signInRequest(passwords[1]), signInRequest(passwords[1], { headers: { 'x-forwarded-for': `203.0.113.77, ${ips.b}` } })]);
	check('Rate limit', 'A is limited, also with a spoofed X-Forwarded-For', sixth.every((r) => r.status === 429), status(sixth));
	const other = await signs(b, passwords[1]);
	check('Rate limit', 'B is not limited', other.status === 303, `${other.status}`);

	// Logs
	const contact = { name: 'Zacharias Pruefling', email: 'zacharias.pruefling@deploy-check.invalid', mobile: '+41791112233' };
	const keyboxCode = `KB${randomBytes(4).toString('hex')}`;
	const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
	appDb(`d.prepare('update season set start_date = ?, end_date = ?').run(${JSON.stringify(day(-2))}, ${JSON.stringify(day(60))}); d.prepare("update setting set keybox_code = ?, keybox_instructions_de = 'Tor', keybox_instructions_en = 'Gate', admin_contact = 'ops@deploy-check.invalid'").run(${JSON.stringify(keyboxCode)}); console.log(1)`);
	const booked = await book(a, contact);
	check('Logs', 'a booking works through Caddy', booked.startsWith('/booked/') && bookingCount() === 1);
	const publicId = /^\/booked\/([^/?]+)/.exec(booked)?.[1] ?? booked;
	const [malformed, missing, foreign, direct, cut] = await b([
		{ url: `${ORIGIN}/%E0%A4%A` },
		{ url: `${ORIGIN}/nope?email=${contact.email}` },
		signInRequest(passwords[1], { headers: { origin: 'https://evil.example' } }),
		signInRequest(passwords[1], { url: 'http://app:3000/admin/login' }),
		{ url: `${ORIGIN}${/^[^?]*/.exec(booked)?.[0]}`, form: contact, headers: { origin: ORIGIN } }
	]);
	check('Logs', 'the errors happened (400, 404, 403, 500, 405)', same(status([malformed, missing, foreign, direct, cut]), [400, 404, 403, 500, 405]), status([malformed, missing, foreign, direct, cut]));
	await until('a send attempt in the log', 100, () => /\[worker\] outbox \d+ confirmation/.test(compose(['logs', '--no-color', 'app']).out));
	const logs = { app: must(compose(['logs', '--no-color', 'app']), 'logs').out, caddy: must(compose(['logs', '--no-color', 'caddy']), 'logs').out };
	const private_ = [...Object.values(contact), 'Zacharias', '791112233', keyboxCode, ...passwords, 'wrong password', publicId, SMTP_PASS, appValues.GUEST_KEY_SECRET, sessionId];
	for (const [service, text] of Object.entries(logs)) {
		check('Logs', `${service}: no contact data, code, password, secret or booking id`, text.length > 0 && !private_.some((p) => text.includes(p)));
	}
	check('Logs', 'app: no request lines and no client address', ![ips.a, ips.b, '/book/', '/booked/'].some((p) => logs.app.includes(p)));
	// Caddy's error log is not an access log: it writes a line, with client address and URL, only when the
	// app cannot be reached (see the note after SIGTERM and deploy/README.md).
	const caddyLines = logs.caddy.split('\n').filter((l) => !l.includes('"logger":"http.log.error"'));
	const access = caddyLines.filter((l) => [ips.a, ips.b, '"request"', 'http.log.access', '/book', '/admin'].some((p) => l.includes(p)));
	check('Logs', 'caddy: no access log (no client address, no request)', caddyLines.length > 1 && access.length === 0, access.join('\n'));
	console.log(logs.app.split('\n').map((l) => `     ${l}`).join('\n'));

	// SIGTERM
	must(compose(['exec', '-T', 'app', 'sh', '-c', 'ls /data/app.sqlite-wal']), 'a WAL while running');
	const id = containerId('app');
	const from = Date.now();
	must(compose(['stop', 'app']), 'compose stop');
	const ms = Date.now() - from;
	const stopped = inspect<{ ExitCode: number; OOMKilled: boolean }>(id, '{{json .State}}');
	check('SIGTERM', 'ends by itself within the grace period', ms < GRACE_S * 1000 && stopped.ExitCode === 0, `${ms} ms, exit ${stopped.ExitCode}`);
	const files = dataFiles();
	check('SIGTERM', 'no WAL left to replay', files.includes('app.sqlite') && !files.some((f) => /-(wal|shm)$/.test(f)), files.join(' '));
	const [outage] = await a([{ url: `${ORIGIN}/book/2027-01-12/1800` }]);
	const outageLog = must(compose(['logs', '--no-color', 'caddy']), 'logs').out.slice(logs.caddy.length);
	note(`while the app is stopped Caddy answers ${outage.status} and its error log ${outageLog.includes(ips.a) ? 'NAMES' : 'does not name'} the client address, ${outageLog.includes('/book/2027-01-12') ? 'NAMES' : 'does not name'} the URL`);
	up(['app']);
	await appUp();
	check('SIGTERM', 'the booking is there after the start', bookingCount() === 1);

	const [second] = [await book(a, { ...contact, email: 'zwei@deploy-check.invalid' })];
	must(compose(['kill', 'app']), 'compose kill');
	const hard = dataFiles();
	up(['app']);
	await appUp();
	check('SIGTERM', 'a hard stop loses nothing (there was a WAL to replay)', hard.includes('app.sqlite-wal') && second.startsWith('/booked/') && bookingCount() === 2, hard.join(' '));

	// Restart with a new image
	const started = (service: string) => inspect<string>(containerId(service), '{{json .State.StartedAt}}');
	const before = { caddy: started('caddy'), caddyId: containerId('caddy'), appId: containerId('app') };
	up([], { DEPLOY_CHECK_IMAGE: `${IMAGE}:2` });
	await appUp();
	check('Restart', 'compose up with a new image restarts only app and keeps the bookings', started('caddy') === before.caddy && containerId('caddy') === before.caddyId && containerId('app') !== before.appId && bookingCount() === 2);
	const onNew = { DEPLOY_CHECK_IMAGE: `${IMAGE}:2` };

	// Memory: the peak with four argon2 checks at once (libuv's thread pool) and page loads beside them.
	const load = await Promise.all([
		b(Array.from({ length: 8 }, (_, n) => signInRequest(`wrong password ${n}`)), { parallel: true }),
		a(Array.from({ length: 100 }, () => ({ url: `${ORIGIN}/` })), { parallel: true })
	]);
	check('Memory', 'the load ran (5 password checks at once, 100 pages)', load[0].filter((r) => r.status === 400).length === 5 && load[1].every((r) => r.status === 200), status(load[0]));
	const cgroup = (file: string) => Number(must(compose(['exec', '-T', 'app', 'cat', `/sys/fs/cgroup/${file}`]), file).stdout.trim());
	const limit = Number(config.services.app.mem_limit);
	const peak = cgroup('memory.peak');
	const state = inspect<{ OOMKilled: boolean }>(containerId('app'), '{{json .State}}');
	const mib = (n: number) => `${Math.round(n / 1024 / 1024)} MiB`;
	check('Memory', 'the peak stays below 80 % of the limit, which is in force, and nothing was killed', cgroup('memory.max') === limit && peak < 0.8 * limit && !state.OOMKilled, `peak ${mib(peak)}, after the load ${mib(cgroup('memory.current'))}, limit ${mib(limit)}`);

	// A missing variable under the restart policy
	writeEnv({ ...envValues, SMTP_PASS: '' });
	must(compose(['up', '-d', '--no-build', 'app'], { env: onNew }), 'compose up');
	await until('a restart', 30, () => inspect<number>(containerId('app'), '{{json .RestartCount}}') >= 2);
	// For a moment during each try it is up.
	let ps = '';
	await until('ps to say Restarting', 30, () => (ps = compose(['ps', '-a', 'app']).stdout).includes('Restarting ('));
	const named = compose(['logs', '--no-color', 'app']).out.split('Missing environment variable: SMTP_PASS.').length - 1;
	const [website] = await a([{ url: 'https://luegiseesauna.ch/' }]);
	check('Missing variable', 'the restart policy does not hide it: every try is logged, ps says Restarting', named >= 2 && ps.includes('Restarting (1)'), `${named} log lines`);
	check('Missing variable', 'the website is served meanwhile', website.status === 200);
}

// ---------------------------------------------------------------------------

let cleaned = false;
function cleanUp(): void {
	if (cleaned) return;
	cleaned = true;
	if (!args.includes('--static')) {
		// Only what carries this run's own project name.
		writeEnv(envValues);
		docker(['rm', '-f', '-v', `${PROJECT}-run`, `${PROJECT}-update`]);
		compose(['down', '-v', '--remove-orphans', '--timeout', '1']);
		docker(['volume', 'rm', VOLUME]);
		docker(['image', 'rm', `${IMAGE}:1`, `${IMAGE}:2`, `${IMAGE}:other`, `${IMAGE}:stage`]);
	}
	rmSync(tmp, { recursive: true, force: true });
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
	process.on(signal, () => {
		cleanUp();
		process.exit(1);
	});
}

try {
	const config = staticChecks();
	if (!args.includes('--static')) {
		must(docker(['info']), 'Docker is not running: docker info');
		const status = spawnSync('git', ['status', '--porcelain', '--', ':!_bmad-output', ':!deploy'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
		if (status) note(`uncommitted changes are not in the image:\n${status}`);
		const native = must(docker(['version', '--format', '{{.Server.Arch}}']), 'docker version').stdout.trim();
		const platforms = [`linux/${native}`, ...(args.includes('--native') ? [] : [native === 'arm64' ? 'linux/amd64' : 'linux/arm64'])];
		const context = buildContext();
		for (const [i, platform] of platforms.entries()) {
			const tag = i === 0 ? `${IMAGE}:1` : `${IMAGE}:other`;
			const built = build(tag, context, ['--platform', platform]);
			check(`Image ${platform}`, 'builds from a clean checkout', built);
			if (!built) continue;
			checkImage(tag, platform);
			if (i === 0) checkContext(context, platform);
			await checkRuns(tag, platform);
		}
		if (!build(`${IMAGE}:2`, context, ['--platform', platforms[0], '--label', 'deploy-check=2'])) throw new Error('The second image did not build');
		checkRefusals(`${IMAGE}:1`);
		await checkUpdate(`${IMAGE}:1`, `${IMAGE}:2`);
		await checkCompose(config);
	}
} catch (error) {
	check('Run', 'ended early', false, error instanceof Error ? error.message : String(error));
	if (!args.includes('--static')) console.log(compose(['logs', '--no-color', '--tail', '30']).out);
} finally {
	cleanUp();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`);
for (const f of failed) console.log(`FAIL [${f.row}] ${f.name}`);
process.exitCode = failed.length > 0 ? 1 : 0;
