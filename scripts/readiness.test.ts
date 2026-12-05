// Story 5.5 matrix, CLI rows: `npm run readiness` as a child process on a temp database (fresh
// install, production env), and its work (`readinessRun`) for the clean case, which needs the
// content pages' placeholders filled.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDb, openDatabase } from '#lib/server/db/index.ts';
import { applyMigrations } from '#lib/server/db/migrate.ts';
import { readinessRun } from './readiness-run.ts';

let dir: string;
let path: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'sauna-ready-'));
	path = join(dir, 'app.sqlite');
	const sqlite = openDatabase(path);
	applyMigrations(createDb(sqlite));
	sqlite.close();
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

const DEV = { NODE_ENV: 'development', GUEST_KEY_SECRET: 'dev-only-test' };
const SECRET = 'dev-only-0123456789abcdefghijklmnopqrstuvwxyz';

const cli = (env: Record<string, string>) => {
	const result = spawnSync(process.execPath, ['scripts/readiness.ts'], {
		encoding: 'utf8',
		env: { PATH: process.env.PATH, DATABASE_PATH: path, ...env }
	});
	return { status: result.status, stdout: result.stdout, out: result.stdout + result.stderr };
};

const exec = (sql: string) => {
	const db = new Database(path);
	try {
		db.exec(sql);
	} finally {
		db.close();
	}
};

/** Every setting filled and confirmed; the content pages are the only thing left. */
const fillSettings = () =>
	exec(`update setting set keybox_code = '4711', keybox_instructions_de = 'Box beim Wagen.', keybox_instructions_en = 'Box by the wagon.',
		admin_contact = 'team@luegiseesauna.ch', hours_confirmed_at = '2026-12-20T10:00:00Z', admin_password_hash = '$argon2id$v=19$m=65536,t=3,p=4$x$y';
		update season set confirmed_at = '2026-12-20T10:00:00Z'`);

describe('npm run readiness', { timeout: 20_000 }, () => {
	it('Fresh install: one line per item, exit 1', () => {
		const result = cli(DEV);
		expect(result.status).toBe(1);
		const lines = result.stdout.trimEnd().split('\n');
		expect(lines.map((line) => line.split(/[:(]/)[0].trim())).toEqual([
			'Keybox code not set',
			'Instructions',
			'Instructions',
			'Contact address is still the placeholder',
			'Page texts still hold a placeholder',
			'Season dates are the seeded ones and not confirmed',
			'Operating hours are the seeded 10',
			'No admin password set'
		]);
		expect(lines[0]).toBe('Keybox code not set: /admin/settings#settings-keybox-title');
		expect(lines[7]).toBe('No admin password set: npm run set-admin-password');
	});

	it('Instructions with `[Code]`: one EN placeholder line, without the text', () => {
		fillSettings();
		exec("update setting set keybox_instructions_en = 'Open the box with [Code] and lock it.'");
		const result = cli(DEV);
		expect(result.stdout).toContain('Instructions (EN) still hold a placeholder: /admin/settings#settings-instructions-title\n');
		expect(result.stdout).not.toContain('Instructions (DE)');
		for (const value of ['[Code]', 'lock it', '4711', 'team@', '$argon2id']) expect(result.out).not.toContain(value);
	});

	it('Production env: dev secret and missing SMTP values are named, never their values; exit 1', () => {
		fillSettings();
		const result = cli({ NODE_ENV: 'production', GUEST_KEY_SECRET: SECRET, SMTP_HOST: 'mail.example.test', SMTP_PORT: '587', SMTP_USER: 'smtp-user-x' });
		expect(result.status).toBe(1);
		expect(result.stdout).toContain('SMTP_PASS missing from the production env\nMAIL_FROM missing from the production env\nGUEST_KEY_SECRET is still the development value\n');
		expect(result.stdout).not.toMatch(/SMTP_(HOST|PORT|USER) missing/);
		for (const value of [SECRET, 'mail.example.test', 'smtp-user-x', '4711']) expect(result.out).not.toContain(value);
	});

	it('names the env and exits 1 when DATABASE_PATH is missing', () => {
		const result = spawnSync(process.execPath, ['scripts/readiness.ts'], { encoding: 'utf8', env: { PATH: process.env.PATH, NODE_ENV: 'production' } });
		expect(result.status).toBe(1);
		expect(result.stdout).toContain('GUEST_KEY_SECRET missing from the production env\nDATABASE_PATH missing: the settings could not be read\n');
	});

	it('All set: "ready", status 0 (the page texts filled)', () => {
		fillSettings();
		expect(readinessRun({ ...DEV, DATABASE_PATH: path }, { slots: [] })).toEqual({ status: 0, stdout: 'ready\n' });
		expect(readinessRun({ ...DEV, DATABASE_PATH: path })).toMatchObject({ status: 1, stdout: expect.stringMatching(/^Page texts still hold a placeholder/) });
	});

	it('All set in production too: no env line with a complete env', () => {
		fillSettings();
		const env = { NODE_ENV: 'production', DATABASE_PATH: path, GUEST_KEY_SECRET: 'x'.repeat(40), SMTP_HOST: 'h', SMTP_PORT: '587', SMTP_USER: 'u', SMTP_PASS: 'p', MAIL_FROM: 'f' };
		expect(readinessRun(env, { slots: [] })).toEqual({ status: 0, stdout: 'ready\n' });
	});
});
