// Story 5.2 review: the fake SMTP server records what the client meant, and `closedPort` refuses.
import { connect } from 'node:net';
import nodemailer from 'nodemailer';
import { afterEach, describe, expect, it } from 'vitest';
import { closedPort, startFakeSmtp, type FakeSmtp } from './fake-smtp.ts';

let server: FakeSmtp | undefined;
afterEach(async () => {
	await server?.close();
	server = undefined;
});

describe('the fake SMTP server', () => {
	it('undoes dot-stuffing in the recorded message', async () => {
		server = await startFakeSmtp();
		const transport = nodemailer.createTransport({ host: '127.0.0.1', port: server.port, secure: false, ignoreTLS: true });
		const raw = ['From: a@example.ch', 'To: b@example.ch', 'Subject: dots', '', 'first', '.second', '..third', 'last', ''].join('\r\n');
		await transport.sendMail({ envelope: { from: 'a@example.ch', to: ['b@example.ch'] }, raw });
		expect(server.messages).toHaveLength(1);
		expect(server.messages[0].split('\r\n').slice(4, 8)).toEqual(['first', '.second', '..third', 'last']);
	});

	it('gives a port that refuses connections', async () => {
		const port = await closedPort();
		const code = await new Promise<string | undefined>((resolve) => {
			const socket = connect(port, '127.0.0.1');
			socket.once('connect', () => {
				socket.destroy();
				resolve('connected');
			});
			socket.once('error', (error: NodeJS.ErrnoException) => resolve(error.code));
		});
		expect(code).toBe('ECONNREFUSED');
	});
});
