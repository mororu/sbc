// The work of `npm run mail:test` (Story 5.2), apart from the process so it can be tested in-process.
// Sends one test email to the address given, through the transport the app uses: SMTP in production,
// the local sink everywhere else. Writes no outbox row and no booking. Prints the outcome and the
// reason (`smtp <code>` or an error code), never the server's text or a value of the env.
import { randomBytes } from 'node:crypto';
import * as v from 'valibot';
import type { Env } from '#lib/server/env.ts';
import { emailSchema } from '#lib/schemas/index.ts';
import { classifySendError, createMailer, renderTestEmail, type Mailer, type SendResult } from '#lib/server/mail/index.ts';
import type { Instant } from '#lib/time/index.ts';

export const USAGE = 'Usage: npm run mail:test -- <address>   (one address of your own, never a guest)';

/** The env variables an installation problem points to: their names, never their values. */
const SETTINGS = 'SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM';

export type MailTestResult = { status: 0 | 1; stdout: string; stderr: string };

/** An installation problem: the fixed lines, with a reason that is an error code at most. */
function transient(reason: string): MailTestResult {
	return {
		status: 1,
		stdout: `transient ${reason}\n`,
		stderr: `The server could not be reached, the TLS start failed, or the login or the sender was refused: check ${SETTINGS} in .env.\n`
	};
}

/** The sink file's kind: the send time and a random part, so a second test email never overwrites the first. */
const sinkKind = (now: Instant) => `mail-test-${now.replace(/[^0-9TZ]/g, '')}-${randomBytes(3).toString('hex')}`;

export async function mailTest(args: string[], deps: { env: Env; now: Instant; mailer?: Mailer }): Promise<MailTestResult> {
	const fail = (stderr: string): MailTestResult => ({ status: 1, stdout: '', stderr: `${stderr}\n` });
	if (args.length !== 1) return fail(USAGE);
	const parsed = v.safeParse(emailSchema, args[0]);
	if (!parsed.success) return fail(`That is not an email address.\n${USAGE}`);

	let result: SendResult;
	try {
		const mailer = deps.mailer ?? createMailer(deps.env);
		result = await mailer.send({
			rowId: 0,
			kind: sinkKind(deps.now),
			attempt: 1,
			// Trimmed by the schema: the address that was checked is the one that is sent to.
			to: parsed.output,
			replyTo: null,
			email: renderTestEmail(deps.now)
		});
	} catch (error) {
		// createMailer without SMTP settings (SMTP_CONFIG) or anything unexpected: never a stack trace.
		return transient(classifySendError(error).reason ?? 'error');
	}
	const reason = result.reason ?? (result.smtpCode === null ? null : `smtp ${result.smtpCode}`);
	switch (result.outcome) {
		case 'accepted':
			return {
				status: 0,
				stdout: `accepted${reason ? ` ${reason}` : ''}\n`,
				stderr:
					deps.env.mailTransport === 'smtp'
						? 'The server took the email. Check that it arrived, and its Authentication-Results.\n'
						: 'Not production: written to the local mail sink, nothing was sent.\n'
			};
		case 'refused':
			return {
				status: 1,
				stdout: `refused ${reason}\n`,
				stderr:
					'The server refused this address or this message. If it is your own address, check MAIL_FROM, the mailbox and ' +
					'its login first: some servers refuse a wrong sender, a full quota or an outbound spam block only here.\n'
			};
		case 'transient_failure':
			return transient(reason ?? 'error');
		default:
			return { status: 1, stdout: 'unknown\n', stderr: 'The transport gave an unexpected result. Nothing more is known.\n' };
	}
}
