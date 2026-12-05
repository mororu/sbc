// The built app for one browser test: its own temp folder (database and mail sink), a fixed clock and
// a free port on this machine. No production data, no real mail, no service outside the machine.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { insertBookingRow, type BookingRow } from '../src/lib/server/test/rows.ts';

/** Tue 12 January 2027, 10:00 Zurich. */
export const NOW = '2027-01-12T09:00:00Z';

/** `vite build --mode browser` writes here (vite.config.ts). */
const ENTRY = 'build-browser/index.js';
const START_TIMEOUT_MS = 20_000;

/** Temp folders still in use: removed even when the test process ends early. */
const leftovers = new Set<string>();
const running = new Set<ChildProcess>();
process.on('exit', () => {
	for (const server of running) server.kill('SIGKILL');
	for (const dir of leftovers) rmSync(dir, { recursive: true, force: true });
});

export type App = {
	url: string;
	dir: string;
	/** Generated for this run; never printed or stored in the repo. */
	adminPassword: string;
	/** The server's output so far. */
	log: () => string;
	/** Inserts a booking and returns its id. */
	addBooking: (row: BookingRow) => number;
	/** Inserts an outbox row. */
	addOutbox: (bookingId: number, kind: string, state: string, dueAt: string) => void;
	query: <T>(sql: string, ...values: unknown[]) => T[];
	/** Runs a statement that returns no rows. */
	run: (sql: string, ...values: unknown[]) => void;
	/** The emails in the sink, as they were written. */
	mails: () => string[];
	/** Sends SIGTERM, as `docker compose stop` does, and resolves with how the process ended. */
	terminate: () => Promise<{ code: number | null; signal: NodeJS.Signals | null; ms: number }>;
	stop: () => Promise<void>;
};

/** A fixed, small env: nothing of the developer's shell or .env decides what a test does. */
function appEnv(databasePath: string): NodeJS.ProcessEnv {
	return {
		PATH: process.env.PATH,
		HOME: process.env.HOME,
		TMPDIR: process.env.TMPDIR,
		// Not production: DEV_NOW works and mail can only go to the sink next to the database.
		NODE_ENV: 'development',
		DATABASE_PATH: databasePath,
		GUEST_KEY_SECRET: 'dev-only-browser-tests',
		DEV_NOW: NOW,
		// Set, so a local .env cannot fill them in.
		SMTP_HOST: '',
		SMTP_PORT: '',
		SMTP_USER: '',
		SMTP_PASS: '',
		MAIL_FROM: '',
		// adapter-node assumes https without a proxy; the tests send this header (see test.ts).
		PROTOCOL_HEADER: 'x-forwarded-proto',
		// Seconds for requests still running at SIGTERM (compose sets 10).
		SHUTDOWN_TIMEOUT: '2'
	};
}

function setPassword(env: NodeJS.ProcessEnv, password: string): void {
	const result = spawnSync(process.execPath, ['scripts/set-admin-password.ts'], { env, input: password, encoding: 'utf8', timeout: START_TIMEOUT_MS });
	if (result.error) throw new Error(`set-admin-password failed: ${result.error.message}\n${result.stdout ?? ''}${result.stderr ?? ''}`);
	if (result.status !== 0) throw new Error(`set-admin-password failed:\n${result.stdout}${result.stderr}`);
}

/** Resolves with the port the server listens on; rejects when it exits or stays silent. */
function listening(server: ChildProcess, log: () => string): Promise<number> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`The app did not start. Server log:\n${log()}`)), START_TIMEOUT_MS);
		const check = () => {
			// With the line break: a chunk may end inside the port number.
			const port = /^Listening on http:\/\/\S+:(\d+)\r?\n/m.exec(log())?.[1];
			if (!port) return;
			clearTimeout(timer);
			resolve(Number(port));
		};
		server.stdout?.on('data', check);
		server.once('error', (error) => {
			clearTimeout(timer);
			reject(new Error(`The app could not be started: ${error.message}. Server log:\n${log()}`));
		});
		server.once('close', (code) => {
			clearTimeout(timer);
			reject(new Error(`The app stopped with code ${code}. Server log:\n${log()}`));
		});
	});
}

type StartOptions = {
	port?: number;
	prefix?: string;
	/** Added to the fixed env. */
	env?: Record<string, string>;
	/** Runs on the migrated database before the server starts, so before the worker's first tick. */
	prepare?: (db: Database.Database) => void;
};

/** Starts the app. On any failure the temp folder is gone again and the error carries the server log. */
export async function startApp({ port = 0, prefix = 'sauna-browser-', env: extraEnv = {}, prepare }: StartOptions = {}): Promise<App> {
	if (!existsSync(ENTRY)) throw new Error(`${ENTRY} is missing: run the tests with npm run test:browser.`);
	const dir = mkdtempSync(join(tmpdir(), prefix));
	leftovers.add(dir);
	let server: ChildProcess | undefined;
	let db: Database.Database | undefined;
	let output = '';
	const log = () => output;

	const terminate = async () => {
		// The app's connection is the last one then, as in production.
		db?.close();
		const from = performance.now();
		// Already ended: no `close` would come.
		if (server && (server.exitCode !== null || server.signalCode !== null)) return { code: server.exitCode, signal: server.signalCode, ms: 0 };
		const ended = new Promise<{ code: number | null; signal: NodeJS.Signals | null; ms: number }>((resolve) =>
			server?.once('close', (code, signal) => resolve({ code, signal, ms: performance.now() - from }))
		);
		server?.kill('SIGTERM');
		return ended;
	};

	const stop = async () => {
		db?.close();
		// Without a pid it never started, and no `close` would come.
		if (server?.pid !== undefined && server.exitCode === null && server.signalCode === null) {
			const closed = new Promise((resolve) => server?.once('close', resolve));
			server.kill('SIGKILL');
			await closed;
		}
		if (server) running.delete(server);
		rmSync(dir, { recursive: true, force: true });
		leftovers.delete(dir);
	};

	try {
		const databasePath = join(dir, 'app.sqlite');
		const env = { ...appEnv(databasePath), ...extraEnv };
		const adminPassword = randomBytes(18).toString('base64url');
		// Also creates and migrates the database.
		setPassword(env, adminPassword);
		if (prepare) {
			const fresh = new Database(databasePath);
			try {
				prepare(fresh);
			} finally {
				fresh.close();
			}
		}

		server = spawn(process.execPath, [ENTRY], {
			env: { ...env, HOST: '127.0.0.1', PORT: String(port) },
			stdio: ['ignore', 'pipe', 'pipe']
		});
		running.add(server);
		for (const stream of [server.stdout, server.stderr]) {
			stream?.setEncoding('utf8');
			stream?.on('data', (chunk: string) => (output += chunk));
		}
		const actualPort = await listening(server, log);

		const sqlite = (db = new Database(databasePath, { timeout: 5000 }));
		const sink = join(dir, 'mail-sink');
		return {
			// localhost, not 127.0.0.1: the admin cookie is Secure, which Chromium accepts there over http.
			url: `http://localhost:${actualPort}`,
			dir,
			adminPassword,
			log,
			addBooking: (row) => insertBookingRow(sqlite, row),
			addOutbox: (bookingId, kind, state, dueAt) =>
				sqlite.prepare('insert into outbox (booking_id, kind, state, due_at) values (?, ?, ?, ?)').run(bookingId, kind, state, dueAt),
			query: <T>(sql: string, ...values: unknown[]) => sqlite.prepare(sql).all(...values) as T[],
			run: (sql, ...values) => void sqlite.prepare(sql).run(...values),
			mails: () => (existsSync(sink) ? readdirSync(sink).map((f) => readFileSync(join(sink, f), 'utf8')) : []),
			terminate,
			stop
		};
	} catch (error) {
		await stop();
		throw error;
	}
}
