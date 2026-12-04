// Test only (Story 5.2): a fake SMTP server on 127.0.0.1 that answers each step as told, so the
// transport's classification runs against real nodemailer over a real socket. No TLS: a test either
// lets the transport skip STARTTLS (`withoutStartTls`) or checks that STARTTLS fails.
import { createServer, type Socket } from 'node:net';
import nodemailer from 'nodemailer';
import { vi } from 'vitest';

/** The reply to each step; a step left out succeeds. Change its fields between sends. */
export type FakeSmtpReplies = {
	/** `garbage`: says 220 and then answers the TLS handshake with plain text. Default: 454. */
	starttls?: string;
	auth?: string;
	mailFrom?: string;
	rcptTo?: string;
	/** The reply to the DATA command itself (instead of 354). */
	data?: string;
	/** The reply after the message's final dot. */
	message?: string;
};

export type FakeSmtp = {
	port: number;
	replies: FakeSmtpReplies;
	/** Every command received, in order; the AUTH line without its credentials. */
	commands: string[];
	/** Every message received in full. */
	messages: string[];
	close(): Promise<void>;
};

export async function startFakeSmtp(replies: FakeSmtpReplies = {}, options: { pipelining?: boolean } = {}): Promise<FakeSmtp> {
	const sockets = new Set<Socket>();
	const fake: Omit<FakeSmtp, 'port' | 'close'> = { replies, commands: [], messages: [] };

	const server = createServer((socket) => {
		sockets.add(socket);
		socket.on('close', () => sockets.delete(socket));
		socket.on('error', () => socket.destroy());
		socket.setEncoding('utf8');
		let buffer = '';
		let inData = false;
		let message: string[] = [];
		let senderOk = false;
		let recipients = 0;
		/** After 220 to STARTTLS: the client's handshake is answered with plain text. */
		let startingTls = false;
		const say = (reply: string) => socket.write(`${reply}\r\n`);

		const onLine = (line: string) => {
			if (inData) {
				if (line !== '.') {
					message.push(line);
					return;
				}
				inData = false;
				fake.messages.push(message.join('\r\n'));
				message = [];
				return say(fake.replies.message ?? '250 2.0.0 Ok: queued as FAKE1');
			}
			const verb = line.split(' ')[0].toUpperCase();
			fake.commands.push(verb === 'AUTH' ? line.split(' ').slice(0, 2).join(' ') : line);
			switch (verb) {
				case 'EHLO':
					return say(['250-fake.invalid', '250-AUTH PLAIN', ...(options.pipelining ? ['250-PIPELINING'] : []), '250 8BITMIME'].join('\r\n'));
				case 'STARTTLS': {
					const reply = fake.replies.starttls ?? '454 4.7.0 TLS not available';
					if (reply !== 'garbage') return say(reply);
					startingTls = true;
					return say('220 2.0.0 Ready to start TLS');
				}
				case 'AUTH':
					return say(fake.replies.auth ?? '235 2.7.0 Authentication successful');
				case 'MAIL': {
					const reply = fake.replies.mailFrom ?? '250 2.1.0 Ok';
					senderOk = reply.startsWith('2');
					recipients = 0;
					return say(reply);
				}
				case 'RCPT': {
					const reply = fake.replies.rcptTo ?? '250 2.1.5 Ok';
					if (reply.startsWith('2')) recipients++;
					return say(reply);
				}
				case 'DATA': {
					if (!senderOk || recipients === 0) return say('503 5.5.1 Error: need RCPT command');
					const reply = fake.replies.data ?? '354 End data with <CR><LF>.<CR><LF>';
					inData = reply.startsWith('354');
					return say(reply);
				}
				case 'RSET':
					senderOk = false;
					recipients = 0;
					return say('250 2.0.0 Ok');
				case 'NOOP':
					return say('250 2.0.0 Ok');
				case 'QUIT':
					say('221 2.0.0 Bye');
					return socket.end();
				default:
					return say('502 5.5.2 Error: command not recognized');
			}
		};

		socket.on('data', (chunk: string) => {
			if (startingTls) {
				socket.end('this is not a TLS handshake\r\n');
				return;
			}
			buffer += chunk;
			let end: number;
			while ((end = buffer.indexOf('\r\n')) !== -1) {
				const line = buffer.slice(0, end);
				buffer = buffer.slice(end + 2);
				onLine(line);
			}
		});
		say('220 fake.invalid ESMTP');
	});

	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	if (address === null || typeof address === 'string') throw new Error('no port');
	return {
		...fake,
		port: address.port,
		close: () =>
			new Promise<void>((resolve) => {
				for (const socket of sockets) socket.destroy();
				server.close(() => resolve());
			})
	};
}

/** A port on 127.0.0.1 that nothing listens on (it was free a moment ago). */
export async function closedPort(): Promise<number> {
	const server = createServer();
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const { port } = server.address() as { port: number };
	await new Promise<void>((resolve) => server.close(() => resolve()));
	return port;
}

/**
 * Lets the SMTP transport skip STARTTLS (the fake server has no certificate); every other option
 * stays as the transport set it. Undo with `vi.restoreAllMocks()`.
 */
export function withoutStartTls(): void {
	const real = nodemailer.createTransport.bind(nodemailer) as (options: object) => ReturnType<typeof nodemailer.createTransport>;
	vi.spyOn(nodemailer, 'createTransport').mockImplementation(((options: object) =>
		real({ ...options, requireTLS: false, ignoreTLS: true })) as typeof nodemailer.createTransport);
}
