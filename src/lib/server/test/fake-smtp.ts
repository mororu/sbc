// Test only (Story 5.2): a fake SMTP server on 127.0.0.1 that answers each step as told, so the
// transport's classification runs against real nodemailer over a real socket. No TLS: a test either
// lets the transport skip STARTTLS (`withoutStartTls`) or checks that STARTTLS fails.
import { connect, createServer, type Socket } from 'node:net';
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
	/** Every message received in full, as the client meant it (dot-stuffing undone). */
	messages: string[];
	close(): Promise<void>;
};

export type FakeSmtpOptions = {
	pipelining?: boolean;
	/** False: EHLO offers no AUTH, AUTH is answered 503, and RCPT TO is refused as relaying (554). */
	auth?: boolean;
};

export async function startFakeSmtp(replies: FakeSmtpReplies = {}, options: FakeSmtpOptions = {}): Promise<FakeSmtp> {
	const offersAuth = options.auth !== false;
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
					// Undo the client's dot-stuffing (RFC 5321 4.5.2): a line that starts with a dot was sent with two.
					message.push(line.startsWith('.') ? line.slice(1) : line);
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
					return say(['250-fake.invalid', ...(offersAuth ? ['250-AUTH PLAIN'] : []), ...(options.pipelining ? ['250-PIPELINING'] : []), '250 8BITMIME'].join('\r\n'));
				case 'STARTTLS': {
					const reply = fake.replies.starttls ?? '454 4.7.0 TLS not available';
					if (reply !== 'garbage') return say(reply);
					startingTls = true;
					return say('220 2.0.0 Ready to start TLS');
				}
				case 'AUTH':
					if (!offersAuth) return say('503 5.5.1 Error: authentication not enabled');
					return say(fake.replies.auth ?? '235 2.7.0 Authentication successful');
				case 'MAIL': {
					const reply = fake.replies.mailFrom ?? '250 2.1.0 Ok';
					senderOk = reply.startsWith('2');
					recipients = 0;
					return say(reply);
				}
				case 'RCPT': {
					const reply = fake.replies.rcptTo ?? (offersAuth ? '250 2.1.5 Ok' : '554 5.7.1 Relay access denied');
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

/** Whether a connection to the port on 127.0.0.1 is refused right now. */
const refuses = (port: number) =>
	new Promise<boolean>((resolve) => {
		const socket = connect(port, '127.0.0.1');
		socket.once('connect', () => {
			socket.destroy();
			resolve(false);
		});
		socket.once('error', (error: NodeJS.ErrnoException) => resolve(error.code === 'ECONNREFUSED'));
	});

/**
 * A port on 127.0.0.1 that nothing listens on: one that was free a moment ago and refuses a
 * connection now (checked, since another process could take it in between).
 */
export async function closedPort(): Promise<number> {
	for (let tries = 0; tries < 10; tries++) {
		const server = createServer();
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		const { port } = server.address() as { port: number };
		await new Promise<void>((resolve) => server.close(() => resolve()));
		if (await refuses(port)) return port;
	}
	throw new Error('no closed port found on 127.0.0.1');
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
