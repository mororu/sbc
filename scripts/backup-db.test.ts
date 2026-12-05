// Story 5.3, the copy in the container: `backupDatabase` and `npm run backup:db` on temporary databases.
// The whole job (encryption, upload, retention, restore) is `npm run backup:check`.
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb, openDatabase } from '#lib/server/db/index.ts';
import { applyMigrations } from '#lib/server/db/migrate.ts';
import { backupDatabase, backupDir, copyName, IntegrityError } from './backup-db-run.ts';
import { backupSummary } from './backup-summary-run.ts';

const NOW = '2026-12-04T02:15:00Z';
const SECRET = 'guest-key-secret-of-forty-characters-5-3';
let dir: string;
let path: string;
let backups: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'sauna-backup-'));
	path = join(dir, 'app.sqlite');
	backups = backupDir(path);
	const sqlite = openDatabase(path);
	applyMigrations(createDb(sqlite));
	sqlite.exec(`insert into block (start_at, end_at, reason) values ('2027-01-12T09:00:00Z', '2027-01-12T11:00:00Z', 'cleaning')`);
	sqlite.close();
});

afterEach(() => {
	vi.restoreAllMocks();
	chmodSync(dir, 0o700);
	rmSync(dir, { recursive: true, force: true });
});

const files = () => (existsSync(backups) ? readdirSync(backups).sort() : []);

/** An index entry that no longer matches its row: `integrity_check` reports it, the copy carries it. */
function corruptIndex(file: string): void {
	const db = new Database(file);
	db.exec(`create table corrupt (id integer primary key, x text); create index corrupt_x on corrupt (x)`);
	const insert = db.prepare('insert into corrupt (x) values (?)');
	for (let i = 0; i < 500; i++) insert.run(`value-${String(i).padStart(5, '0')}`);
	const pages = (db.prepare(`select pageno from dbstat where name = 'corrupt_x'`).all() as { pageno: number }[]).map((r) => r.pageno);
	const size = db.pragma('page_size', { simple: true }) as number;
	db.pragma('wal_checkpoint(TRUNCATE)');
	db.close();
	const bytes = readFileSync(file);
	const at = pages.map((page) => bytes.indexOf('value-00250', (page - 1) * size)).find((i, n) => i >= 0 && i < pages[n] * size);
	if (at === undefined) throw new Error('index entry not found');
	bytes.write('value-0025X', at);
	writeFileSync(file, bytes);
}

describe('copyName', () => {
	it('names the copy with its UTC time', () => {
		expect(copyName(NOW)).toBe('app-20261204T021500Z.sqlite');
		expect(copyName('2027-03-28T01:30:59.900Z')).toBe('app-20270328T013059Z.sqlite');
	});
});

describe('backupDatabase', () => {
	it('makes a single-file copy that passes the check and holds the same data', async () => {
		const copy = await backupDatabase(path, backups, NOW);
		expect(copy.path).toBe(join(backups, 'app-20261204T021500Z.sqlite'));
		expect(files()).toEqual(['app-20261204T021500Z.sqlite']);
		expect(copy.sha256).toMatch(/^[0-9a-f]{64}$/);
		expect(copy.bytes).toBe(readFileSync(copy.path).length);
		const db = new Database(copy.path, { readonly: true });
		expect(db.pragma('journal_mode', { simple: true })).toBe('delete');
		db.close();
		expect(backupSummary(copy.path, SECRET, 'a@b.ch')).toEqual(backupSummary(path, SECRET, 'a@b.ch'));
	});

	it('refuses a copy that fails the integrity check, and keeps nothing', async () => {
		corruptIndex(path);
		await expect(backupDatabase(path, backups, NOW)).rejects.toThrow(IntegrityError);
		await expect(backupDatabase(path, backups, NOW)).rejects.toThrow('The integrity check of the copy failed (1 problem).');
		expect(files()).toEqual([]);
	});

	it('removes the partial file when writing fails after it was started (a full disk)', async () => {
		const pragma = Database.prototype.pragma;
		vi.spyOn(Database.prototype, 'pragma').mockImplementation(function (this: Database.Database, source: string, options?: Database.PragmaOptions) {
			if (source === 'journal_mode = DELETE') {
				expect(files().some((f) => f.endsWith('.partial'))).toBe(true);
				throw Object.assign(new Error('database or disk is full'), { code: 'SQLITE_FULL' });
			}
			return pragma.call(this, source, options);
		});
		await expect(backupDatabase(path, backups, NOW)).rejects.toThrow('database or disk is full');
		expect(files()).toEqual([]);
	});

	it('leaves nothing when the backup folder cannot be written', async () => {
		mkdirSync(backups);
		chmodSync(backups, 0o500);
		await expect(backupDatabase(path, backups, NOW)).rejects.toThrow();
		chmodSync(backups, 0o700);
		expect(files()).toEqual([]);
	});

	it('removes every copy and partial file of earlier runs first, nothing else', async () => {
		mkdirSync(backups);
		for (const f of ['app-20261203T021500Z.sqlite.partial', 'app-20261203T021500Z.sqlite.partial-wal', 'app-20261202T021500Z.sqlite', 'app-20261202T021500Z.sqlite-wal', 'other.txt']) {
			writeFileSync(join(backups, f), 'left');
		}
		await backupDatabase(path, backups, NOW);
		expect(files()).toEqual(['app-20261204T021500Z.sqlite', 'other.txt']);
		// A second run the same second replaces the first: one plain copy at most.
		await backupDatabase(path, backups, NOW);
		expect(files()).toEqual(['app-20261204T021500Z.sqlite', 'other.txt']);
	});

	it('fails, keeping nothing, when the copy does not leave WAL mode', async () => {
		const pragma = Database.prototype.pragma;
		vi.spyOn(Database.prototype, 'pragma').mockImplementation(function (this: Database.Database, source: string, options?: Database.PragmaOptions) {
			return source === 'journal_mode = DELETE' ? 'wal' : pragma.call(this, source, options);
		});
		await expect(backupDatabase(path, backups, NOW)).rejects.toThrow('The copy could not leave WAL mode (got "wal").');
		expect(files()).toEqual([]);
	});

	it('removes the copy when something fails after it got its name', async () => {
		await expect(backupDatabase(path, backups, NOW, () => Promise.reject(new Error('read error')))).rejects.toThrow('read error');
		expect(files()).toEqual([]);
	});

	it('refuses a database that does not exist, creating nothing', async () => {
		await expect(backupDatabase(join(dir, 'none.sqlite'), backups, NOW)).rejects.toThrow('There is no database');
		expect(existsSync(join(dir, 'none.sqlite'))).toBe(false);
	});

	it('copies a consistent state while another process writes, without holding up its writes', { timeout: 60_000 }, async () => {
		// About 40 MB, so the copy takes a while.
		const db = openDatabase(path);
		db.exec('create table load (id integer primary key, pad blob); create table total (id integer primary key, n integer); insert into total values (1, 0)');
		const pad = db.prepare('insert into load (pad) values (randomblob(4000))');
		db.transaction(() => {
			for (let i = 0; i < 10_000; i++) pad.run();
		})();
		db.close();
		// Each transaction adds a row and counts it: a consistent copy has as many rows as the count says.
		const writer = spawn(process.execPath, ['--input-type=module', '-e', `
			import Database from 'better-sqlite3';
			const db = new Database(${JSON.stringify(path)});
			db.pragma('busy_timeout = 5000');
			const add = db.transaction(() => { db.prepare('insert into load (pad) values (randomblob(100))').run(); db.prepare('update total set n = n + 1').run(); });
			let max = 0, n = 0; const end = Date.now() + 3000;
			while (Date.now() < end) { const t = performance.now(); add(); max = Math.max(max, performance.now() - t); n++; }
			console.log(JSON.stringify({ max, n }));`], { cwd: process.cwd() });
		let out = '';
		writer.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
		const exited = new Promise<number | null>((done) => writer.on('close', done));
		await new Promise((done) => setTimeout(done, 500));
		const copy = await backupDatabase(path, backups, NOW);
		expect(await exited).toBe(0);
		const { max, n } = JSON.parse(out) as { max: number; n: number };
		expect(n).toBeGreaterThan(100);
		expect(max).toBeLessThan(1000);
		const saved = new Database(copy.path, { readonly: true });
		const { rows, counted } = saved.prepare('select (select count(*) from load) - 10000 as rows, (select n from total) as counted').get() as { rows: number; counted: number };
		saved.close();
		expect(rows).toBe(counted);
	});
});

describe('npm run backup:db', { timeout: 20_000 }, () => {
	const cli = (args: string[] = []) => {
		const result = spawnSync(process.execPath, ['scripts/backup-db.ts', ...args], {
			encoding: 'utf8',
			env: { ...process.env, NODE_ENV: 'development', DATABASE_PATH: path, GUEST_KEY_SECRET: 'dev-only-test' }
		});
		return { status: result.status, stdout: result.stdout, stderr: result.stderr };
	};

	it('prints the path and the sha256 of the copy', () => {
		const result = cli();
		expect(result.status).toBe(0);
		expect(result.stderr).toBe('');
		const [file, sha] = result.stdout.trim().split(' ');
		expect(file).toMatch(new RegExp(`^${backups}/app-\\d{8}T\\d{6}Z\\.sqlite$`));
		expect(sha).toMatch(/^[0-9a-f]{64}$/);
		expect(files()).toHaveLength(1);
	});

	it('fails with one line and keeps nothing when the check fails', () => {
		corruptIndex(path);
		const result = cli();
		expect(result.status).toBe(1);
		expect(result.stdout).toBe('');
		expect(result.stderr).toBe('Backup failed: The integrity check of the copy failed (1 problem). Nothing was kept.\n');
		expect(files()).toEqual([]);
	});

	it('takes no argument', () => {
		const result = cli(['/somewhere']);
		expect(result.status).toBe(1);
		expect(result.stderr).toBe('Backup failed: backup:db takes no argument. Nothing was kept.\n');
	});
});
