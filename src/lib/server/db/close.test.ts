// Story 5.1: `closeDb` leaves no WAL to replay, closes even when the checkpoint fails, and does
// nothing when no database is open.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../env.ts';
import { TEST_ENV } from '../test/env.ts';

const path = vi.hoisted(() => ({ value: '' }));
vi.mock('../env.ts', () => ({ getEnv: (): Env => ({ ...TEST_ENV, databasePath: path.value }) }));

const { closeDb, getDb } = await import('./index.ts');

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'sauna-close-'));
	path.value = join(dir, 'app.sqlite');
});

afterEach(() => {
	vi.restoreAllMocks();
	closeDb();
	rmSync(dir, { recursive: true, force: true });
});

const writeRow = () => {
	const sqlite = getDb().$client;
	sqlite.exec('create table t (n integer); insert into t values (7)');
	return sqlite;
};

describe('closeDb', () => {
	it('writes the WAL into the file and removes it', () => {
		const sqlite = writeRow();
		expect(existsSync(`${path.value}-wal`)).toBe(true);
		closeDb();
		expect(sqlite.open).toBe(false);
		expect(existsSync(`${path.value}-wal`)).toBe(false);
		expect(existsSync(`${path.value}-shm`)).toBe(false);
		const copy = new Database(path.value, { readonly: true });
		expect(copy.prepare('select n from t').get()).toEqual({ n: 7 });
		copy.close();
	});

	it('empties the WAL while another connection keeps the file open', () => {
		writeRow();
		const other = new Database(path.value);
		try {
			other.prepare('select n from t').get();
			closeDb();
			// The last connection removes the file; until then it must be empty.
			expect(other.pragma('wal_checkpoint(PASSIVE)')).toEqual([{ busy: 0, log: 0, checkpointed: 0 }]);
		} finally {
			other.close();
		}
	});

	it('reports a checkpoint that another reader keeps from finishing, and still closes', () => {
		const sqlite = writeRow();
		sqlite.pragma('busy_timeout = 50');
		const reader = new Database(path.value);
		try {
			reader.exec('begin');
			reader.prepare('select n from t').get();
			sqlite.exec('insert into t values (8)');
			expect(() => closeDb()).toThrow('did not finish');
			expect(sqlite.open).toBe(false);
			// Nothing is lost: the WAL is replayed by whoever opens the file next.
			const next = new Database(path.value);
			expect(next.prepare('select count(*) as n from t').get()).toEqual({ n: 2 });
			next.close();
		} finally {
			reader.close();
		}
	});

	it('closes even when the checkpoint fails', () => {
		const sqlite = writeRow();
		vi.spyOn(sqlite, 'pragma').mockImplementation(() => {
			throw new Error('disk I/O error');
		});
		expect(() => closeDb()).toThrow('disk I/O error');
		expect(sqlite.open).toBe(false);
	});

	it('does nothing without an open database, and a later use opens it again', () => {
		expect(() => closeDb()).not.toThrow();
		writeRow();
		closeDb();
		closeDb();
		expect(getDb().$client.prepare('select n from t').get()).toEqual({ n: 7 });
	});
});
