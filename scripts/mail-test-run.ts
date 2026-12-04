// The work of `npm run mail:test` (Story 5.2), apart from the process so it can be tested in-process.
// Sends one test email to the address given, through the transport the app uses: SMTP in production,
// the local sink everywhere else. Writes no outbox row and no booking. Prints the outcome and the
// reason (`smtp <code>` or an error code), never the server's text or a value of the env.
import * as v from 'valibot';
import type { Env } from '#lib/server/env.ts';
import { emailSchema } from '#lib/schemas/index.ts';
import { createMailer, renderTestEmail, type Mailer } from '#lib/server/mail/index.ts';
import type { Instant } from '#lib/time/index.ts';

export const USAGE = 'Usage: npm run mail:test -- <address>   (one address of your own, never a guest)';

/** The env variables an installation problem points to: their names, never their values. */
const SETTINGS = 'SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM';

export type MailTestResult = { status: 0 | 1; stdout: string; stderr: string };

export async function mailTest(args: string[], deps: { env: Env; now: Instant; mailer?: Mailer }): Promise<MailTestResult> {
	const fail = (stderr: string): MailTestResult => ({ status: 1, stdout: '', stderr: `${stderr}\n` });
	if (args.length !== 1) return fail(USAGE);
	const [address] = args;
	if (!v.is(emailSchema, address)) return fail(`That is not an email address.\n${USAGE}`);

	const mailer = deps.mailer ?? createMailer(deps.env);
	const result = await mailer.send({
		rowId: 0,
		kind: 'mail-test',
		attempt: 1,
		to: address,
		replyTo: null,
		email: renderTestEmail(deps.now)
	});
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
				stderr: 'The server refused this address or this message.\n'
			};
		case 'transient_failure':
			return {
				status: 1,
				stdout: `transient ${reason}\n`,
				stderr: `The server could not be reached, or refused the login or the sender: check ${SETTINGS} in .env.\n`
			};
	}
}
