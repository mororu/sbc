// The stop of the built app (Story 5.1): on SIGTERM it ends by itself and leaves no WAL to replay.
// No page is needed; it runs here because only these tests have a built server process.
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { Agent, get } from 'node:http';
import { connect, createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { insertBookingRow } from '../src/lib/server/test/rows.ts';
import { NOW, startApp, type App } from './app.ts';
import { expect, test } from './test.ts';

// The window size makes no difference.
test.skip(({ viewport }) => viewport?.width !== 1280, 'once is enough');

const wal = (app: App) => join(app.dir, 'app.sqlite-wal');

/** Bookings in the file itself, read after the stop. */
function bookings(app: App): number {
	const db = new Database(join(app.dir, 'app.sqlite'), { readonly: true });
	try {
		return (db.prepare('select count(*) as n from booking').get() as { n: number }).n;
	} finally {
		db.close();
	}
}

const addBooking = (app: App) => app.addBooking({ start: '2027-01-13T17:00:00Z', createdAt: NOW });

test('SIGTERM with an idle kept-alive connection: ends at once, no WAL left', async ({ app }) => {
	addBooking(app);
	expect(existsSync(wal(app))).toBe(true);
	// As Caddy does: a connection that stays open after its response.
	const agent = new Agent({ keepAlive: true });
	const status = await new Promise((resolve, reject) =>
		get(app.url.replace('localhost', '127.0.0.1'), { agent }, (response) => response.resume().once('end', () => resolve(response.statusCode))).once('error', reject)
	);
	expect(status).toBe(200);

	const end = await app.terminate();
	agent.destroy();
	expect(end).toMatchObject({ code: 0, signal: null });
	expect(await app.terminate()).toMatchObject({ code: 0, signal: null });
	// Well before SHUTDOWN_TIMEOUT, which only a running request waits for.
	expect(end.ms).toBeLessThan(1500);
	expect(existsSync(wal(app))).toBe(false);
	expect(bookings(app)).toBe(1);
});

test('SIGTERM during a request that never ends: cut off after SHUTDOWN_TIMEOUT, no WAL left', async ({ app }) => {
	addBooking(app);
	const socket = connect(Number(new URL(app.url).port), '127.0.0.1');
	socket.on('error', () => {});
	// Announces a body that never comes.
	const head = 'POST /admin/login HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: 100\r\n\r\npassword=';
	await new Promise((resolve) => socket.write(head, resolve));
	await new Promise((resolve) => setTimeout(resolve, 200));

	const end = await app.terminate();
	socket.destroy();
	expect(end).toMatchObject({ code: 0, signal: null });
	expect(end.ms).toBeGreaterThan(1500);
	expect(end.ms).toBeLessThan(5000);
	expect(existsSync(wal(app))).toBe(false);
	expect(bookings(app)).toBe(1);
});

test('SIGTERM while a mail hangs: cut off after the wait, the row stays claimed, no WAL left', async () => {
	// A mail server on this machine that takes the connection and never says anything.
	const smtp = createServer((socket) => socket.on('error', () => {}));
	await new Promise<void>((resolve) => smtp.listen(0, '127.0.0.1', resolve));
	let app: App | undefined;
	try {
		const connected = new Promise((resolve) => smtp.once('connection', resolve));
		const instant = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().replace(/\.\d+Z$/, 'Z');
		app = await startApp({
			// The only way to real SMTP; the values exist for this run only.
			env: {
				NODE_ENV: 'production',
				DEV_NOW: '',
				GUEST_KEY_SECRET: randomBytes(32).toString('hex'),
				SMTP_HOST: '127.0.0.1',
				SMTP_PORT: String((smtp.address() as AddressInfo).port),
				SMTP_USER: 'test',
				SMTP_PASS: 'test',
				MAIL_FROM: 'test@example.ch'
			},
			prepare: (db) => {
				const id = insertBookingRow(db, { start: instant(7), createdAt: instant(-1), email: 'guest@example.ch' });
				db.prepare("insert into outbox (booking_id, kind, state, due_at) values (?, 'confirmation', 'pending', ?)").run(id, instant(-1));
			}
		});
		await connected;
		const end = await app.terminate();
		expect(end).toMatchObject({ code: 0, signal: null });
		// WORKER_STOP_DEADLINE_MS is 12 s; the mail itself would time out after 30 s.
		expect(end.ms).toBeGreaterThan(11_000);
		expect(end.ms).toBeLessThan(16_000);
		expect(existsSync(wal(app))).toBe(false);
		const db = new Database(join(app.dir, 'app.sqlite'), { readonly: true });
		expect(db.prepare("select state from outbox where kind = 'confirmation'").all()).toEqual([{ state: 'in_flight' }]);
		db.close();
	} finally {
		await app?.stop();
		smtp.close();
	}
});
