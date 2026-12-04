// Story 5.2 matrix, `mail:test` rows: the outcome and reason against a fake SMTP server on 127.0.0.1
// (in-process, and as a child process in production mode), the sink outside production, and no
// value of the env in what it prints.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '#lib/server/env.ts';
import { createDb, openDatabase } from '#lib/server/db/index.ts';
import { applyMigrations } from '#lib/server/db/migrate.ts';
import { renderTestEmail, type SendResult } from '#lib/server/mail/index.ts';
import { closedPort, startFakeSmtp, withoutStartTls, type FakeSmtp } from '#lib/server/test/fake-smtp.ts';
import { mailTest, USAGE } from './mail-test-run.ts';

const NOW = '2026-12-04T15:00:00Z';
const ADDRESS = 'operator@example.ch';
const SMTP_USER = 'sauna-user-5-2@luegiseesauna.ch';
const SMTP_PASS = 'smtp-password-5-2-$#"';
const SECRET = 'guest-key-secret-of-forty-characters-5-2';

let dir: string;
let path: string;
let server: FakeSmtp | undefined;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'sauna-mail-test-'));
	path = join(dir, 'app.sqlite');
	const sqlite = openDatabase(path);
	applyMigrations(createDb(sqlite));
	sqlite.close();
});

afterEach(async () => {
	vi.restoreAllMocks();
	await server?.close();
	server = undefined;
	rmSync(dir, { recursive: true, force: true });
});

const counts = () => {
	const db = new Database(path, { readonly: true });
	try {
		return db.prepare('select (select count(*) from outbox) as outbox, (select count(*) from booking) as booking').get();
	} finally {
		db.close();
	}
};

const smtpEnv = (port: number): Env => ({
	production: true,
	databasePath: path,
	guestKeySecret: SECRET,
	mailTransport: 'smtp',
	smtp: { host: '127.0.0.1', port, user: SMTP_USER, pass: SMTP_PASS, from: 'sauna@luegiseesauna.ch' },
	devNow: null
});

const printed = (result: { stdout: string; stderr: string }) => result.stdout + result.stderr;
const expectNoSecret = (text: string) => {
	for (const value of [SMTP_USER, SMTP_PASS, SECRET, path, dir]) expect(text).not.toContain(value);
};

describe('the test email', () => {
	it('is one email in German and English, with the send time', () => {
		const email = renderTestEmail(NOW);
		expect(email.lang).toBe('de-CH');
		expect(email.subject).toBe('Testmail / Test email – Lueg i See Sauna');
		expect(email.text).toContain('Diese E-Mail prüft den Versand');
		expect(email.text).toContain('This email checks sending');
		expect(email.text).toContain(`Gesendet / Sent (UTC): ${NOW}`);
		expect(email.html).toContain('<h1>Test email</h1>');
	});
});

describe('mail:test over SMTP', () => {
	beforeEach(async () => {
		withoutStartTls();
		server = await startFakeSmtp();
	});
	const run = (args = [ADDRESS]) => mailTest(args, { env: smtpEnv(server!.port), now: NOW });

	it('prints accepted with the code and exits 0 for a valid address', async () => {
		const result = await run();
		expect(result).toMatchObject({ status: 0, stdout: 'accepted smtp 250\n' });
		expect(server!.messages).toHaveLength(1);
		expect(server!.messages[0]).toMatch(/^To: operator@example\.ch$/m);
		expect(server!.messages[0]).toMatch(/^Subject: =\?UTF-8\?Q\?Testmail/m);
		expect(server!.messages[0]).not.toMatch(/^Reply-To:/m);
		expect(counts()).toEqual({ outbox: 0, booking: 0 });
		expectNoSecret(printed(result));
	});

	it('prints refused with the code and exits 1 for a refused address, without the server text', async () => {
		server!.replies.rcptTo = `550 5.1.1 <${ADDRESS}>: Recipient address rejected: User unknown`;
		const result = await run();
		expect(result).toMatchObject({ status: 1, stdout: 'refused smtp 550\n' });
		expect(printed(result)).not.toContain(ADDRESS);
		expect(printed(result)).not.toContain('unknown');
	});

	it('prints transient with the code and exits 1 for a wrong password, naming the settings, not their values', async () => {
		server!.replies.auth = `535 5.7.8 Error: authentication failed for ${SMTP_USER}`;
		const result = await run();
		expect(result).toMatchObject({ status: 1, stdout: 'transient smtp 535\n' });
		expect(result.stderr).toContain('SMTP_PASS');
		expectNoSecret(printed(result));
	});

	it('prints transient with the error code for a server that is down', async () => {
		const result = await mailTest([ADDRESS], { env: smtpEnv(await closedPort()), now: NOW });
		expect(result).toMatchObject({ status: 1, stdout: 'transient ESOCKET\n' });
	});

	it('sends to the address as checked: trimmed', async () => {
		const to: string[] = [];
		const mailer = { send: async (message: { to: string }) => (to.push(message.to), { outcome: 'accepted', smtpCode: 250, reason: null }) as SendResult };
		expect(await mailTest([`  ${ADDRESS} `], { env: smtpEnv(server!.port), now: NOW, mailer })).toMatchObject({ status: 0 });
		expect(to).toEqual([ADDRESS]);
	});

	it.each([
		['no address', []],
		['two addresses', [ADDRESS, 'second@example.ch']],
		['something that is not an address', ['not-an-address']]
	])('refuses %s, sending nothing', async (_label, args) => {
		const result = await run(args);
		expect(result.status).toBe(1);
		expect(result.stderr).toContain(USAGE);
		expect(server!.commands).toEqual([]);
	});
});

describe('mail:test when the transport fails unexpectedly', () => {
	const INSTALLATION = /^The server could not be reached, the TLS start failed, or the login or the sender was refused: check SMTP_HOST/;

	it('reports a mailer that cannot be created (SMTP_CONFIG) as transient, exit 1', async () => {
		const result = await mailTest([ADDRESS], { env: { ...smtpEnv(1), smtp: null }, now: NOW });
		expect(result).toMatchObject({ status: 1, stdout: 'transient SMTP_CONFIG\n' });
		expect(result.stderr).toMatch(INSTALLATION);
	});

	it('reports a send that throws as transient, exit 1, without a stack trace', async () => {
		const mailer = { send: async () => Promise.reject(new Error(`boom for ${ADDRESS}`)) };
		const result = await mailTest([ADDRESS], { env: smtpEnv(1), now: NOW, mailer });
		expect(result).toMatchObject({ status: 1, stdout: 'transient error\n' });
		expect(result.stderr).toMatch(INSTALLATION);
		expect(printed(result)).not.toMatch(/boom|\n\s+at /);
	});

	it('reports an unexpected outcome with exit 1', async () => {
		const mailer = { send: async () => ({ outcome: 'bounced', smtpCode: null, reason: null }) as unknown as SendResult };
		const result = await mailTest([ADDRESS], { env: smtpEnv(1), now: NOW, mailer });
		expect(result).toMatchObject({ status: 1, stdout: 'unknown\n' });
	});
});

/** `npm run mail:test` as a child process; async, so the fake server in this process can answer. */
const cli = (args: string[], env: Record<string, string>) =>
	new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve, reject) => {
		const child = spawn(process.execPath, [join(import.meta.dirname, 'mail-test.ts'), ...args], {
			// Only what is given: run in the temp folder, so no .env of the developer is read.
			cwd: dir,
			env: { PATH: process.env.PATH ?? '', ...env },
			stdio: ['ignore', 'pipe', 'pipe']
		});
		let stdout = '';
		let stderr = '';
		child.stdout.on('data', (chunk) => (stdout += chunk));
		child.stderr.on('data', (chunk) => (stderr += chunk));
		child.on('error', reject);
		child.on('close', (status) => resolve({ status, stdout, stderr }));
	});

describe('mail:test as a command', { timeout: 20_000 }, () => {
	const cwdEnv = () => ({ DATABASE_PATH: path, GUEST_KEY_SECRET: SECRET });
	const smtpValues = (port: number) => ({
		SMTP_HOST: '127.0.0.1',
		SMTP_PORT: String(port),
		SMTP_USER,
		SMTP_PASS,
		MAIL_FROM: 'sauna@luegiseesauna.ch'
	});

	it('writes to the sink outside production, even with SMTP values, and exits 0', async () => {
		server = await startFakeSmtp();
		const result = await cli([ADDRESS], { NODE_ENV: 'development', ...cwdEnv(), ...smtpValues(server.port) });
		expect(result).toMatchObject({ status: 0, stdout: 'accepted\n' });
		expect(result.stderr).toContain('local mail sink');
		expect(server.commands).toEqual([]);
		const [file] = readdirSync(join(dir, 'mail-sink'));
		expect(file).toMatch(/^0-mail-test-\d{8}T\d{6}Z-[0-9a-f]{6}-1\.eml$/);
		expect(readFileSync(join(dir, 'mail-sink', file), 'utf8')).toMatch(/^To: operator@example\.ch$/m);
		// A second test email keeps the first.
		expect((await cli([ADDRESS], { NODE_ENV: 'development', ...cwdEnv() })).status).toBe(0);
		expect(readdirSync(join(dir, 'mail-sink'))).toHaveLength(2);
		expect(counts()).toEqual({ outbox: 0, booking: 0 });
		expectNoSecret(printed(result));
	});

	it('uses SMTP with STARTTLS required in production: a server without TLS is transient, exit 1, no secret printed', async () => {
		server = await startFakeSmtp();
		const result = await cli([ADDRESS], { NODE_ENV: 'production', ...cwdEnv(), ...smtpValues(server.port) });
		expect(result).toMatchObject({ status: 1, stdout: 'transient smtp 454\n' });
		expect(server.commands.map((c) => c.split(' ')[0])).toEqual(['EHLO', 'STARTTLS']);
		expect(existsSync(join(dir, 'mail-sink'))).toBe(false);
		expectNoSecret(printed(result));
	});

	it('says the env is invalid without printing a value of it, and sends nothing', async () => {
		const result = await cli([ADDRESS], { NODE_ENV: 'development', ...cwdEnv(), DEV_NOW: 'not-a-time-5-2' });
		expect(result.status).toBe(1);
		expect(result.stderr).toBe('The env is missing or invalid: the app would not start either. Nothing was sent.\n');
		expect(printed(result)).not.toContain('not-a-time-5-2');
		expect(existsSync(join(dir, 'mail-sink'))).toBe(false);
	});
});
