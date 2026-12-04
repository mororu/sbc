// The operator's test email (Story 5.2), sent by `npm run mail:test`: one email in German and
// English, through the same layout and transport as the guests' emails, so its From, DKIM and
// spam verdict are theirs. Never sent to a guest. Pure: the send instant comes in, which tells two
// test emails apart in the inbox.
import type { Instant } from '#lib/time/index.ts';
import { renderEmail, type RenderedEmail } from './layout.ts';

export function renderTestEmail(sentAt: Instant): RenderedEmail {
	return renderEmail({
		locale: 'de',
		subject: 'Testmail / Test email – Lueg i See Sauna',
		blocks: [
			{ type: 'heading', text: 'Testmail' },
			{
				type: 'paragraph',
				content: [
					'Diese E-Mail prüft den Versand von buchen.luegiseesauna.ch. Sie wurde mit «npm run mail:test» gesendet; es gibt keine Buchung dazu.'
				]
			},
			{ type: 'heading', text: 'Test email' },
			{
				type: 'paragraph',
				content: [
					'This email checks sending from buchen.luegiseesauna.ch. It was sent with “npm run mail:test”; there is no booking behind it.'
				]
			},
			{ type: 'details', items: [{ term: 'Gesendet / Sent (UTC)', value: sentAt }] }
		]
	});
}
