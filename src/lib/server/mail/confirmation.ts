// The confirmation email (FR-7; Story 2.1). Pure: rendered only from the frozen snapshot (the notice
// at booking and the locale), the immutable booking facts and the admin contact read at send time,
// and the claim instant. The visit information (location, what to bring, rules outside) follows the
// keybox line: the admin's text in the booking's locale, read at send time (the confirmation card). "Past the keybox cutoff" is judged at booking and at the claim. The claim
// time is overwritten on every re-claim, so a retry claimed after the cutoff renders "the code
// follows right away" even though the first attempt named the cutoff time: by then that is true.
import { isPastKeyboxCutoff, keyboxCutoff, parseNotice } from '#lib/domain/index.ts';
import { m } from '#lib/paraglide/messages.js';
import { addMinutes, formatDateShort, formatTime, localDate, type Instant, type Locale } from '#lib/time/index.ts';
import { badgeText } from '../notice-text.ts';
import { calendarBlock, cancelBlock, whenItems } from './blocks.ts';
import { renderEmail, type Block, type RenderedEmail } from './layout.ts';

export type ConfirmationInput = {
	snapshot: {
		/** Canonical Notice JSON; null while the heat notices are off, or when none is stored: then the calendar hint stands in. */
		notice: string | null;
		locale: Locale;
	};
	booking: {
		start: Instant;
		durationMin: number;
		createdAt: Instant;
		/** The admin contact address, or null: then the cancel line is left out. */
		adminContact: string | null;
		/** The visit information in the booking's locale, or null: then it is left out. */
		info: string | null;
	};
	claimedAt: Instant;
};

/**
 * The visit information (the confirmation card, seeded with the operators' text of 2026-11-15) as
 * blocks: a blank line separates paragraphs, a line starting with "# " is a heading, other lines
 * are line breaks within their paragraph. The codes and the return rules are not here: they belong
 * to the keybox email, which is sent at the cutoff.
 */
export function infoBlocks(info: string): Block[] {
	const blocks: Block[] = [];
	for (const part of info.replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
		let lines: string[] = [];
		const flush = () => {
			if (lines.length > 0) blocks.push({ type: 'paragraph', content: [lines.join('\n')] });
			lines = [];
		};
		for (const raw of part.split('\n')) {
			const line = raw.trim();
			if (line === '') continue;
			const heading = /^#+\s*(.*)$/.exec(line);
			if (heading) {
				flush();
				if (heading[1] !== '') blocks.push({ type: 'heading', text: heading[1] });
			} else {
				lines.push(line);
			}
		}
		flush();
	}
	return blocks;
}

export function renderConfirmation(input: ConfirmationInput): RenderedEmail {
	const { locale } = input.snapshot;
	const { start, durationMin, createdAt, adminContact, info } = input.booking;
	const date = formatDateShort(localDate(start), locale);
	const time = formatTime(start);

	const blocks: Block[] = [
		{ type: 'heading', text: m.booked_heading({}, { locale }) },
		{ type: 'paragraph', content: [m.mail_confirmation_thanks({}, { locale })] },
		{
			type: 'details',
			items: [
				...whenItems(start, locale),
				{
					term: m.mail_detail_duration({}, { locale }),
					value: m.duration_option({ minutes: durationMin, time: formatTime(addMinutes(start, durationMin)) }, { locale })
				}
			]
		}
	];

	if (input.snapshot.notice !== null) {
		const notice = badgeText(parseNotice(input.snapshot.notice), start, createdAt, locale);
		blocks.push({ type: 'paragraph', content: [`${notice} ${m.mail_notice_may_change({}, { locale })}`] });
	} else {
		blocks.push(calendarBlock(start, locale));
	}

	const pastCutoff = isPastKeyboxCutoff(start, createdAt) || isPastKeyboxCutoff(start, input.claimedAt);
	if (pastCutoff) {
		blocks.push({ type: 'paragraph', content: [m.mail_keybox_now({}, { locale })] });
	} else {
		const cutoff = keyboxCutoff(start);
		const at = m.booked_keybox_at({ date: formatDateShort(localDate(cutoff), locale), time: formatTime(cutoff) }, { locale });
		blocks.push({ type: 'paragraph', content: [m.mail_keybox({ at }, { locale })] });
	}

	if (info?.trim()) blocks.push(...infoBlocks(info));

	const cancel = cancelBlock(adminContact, locale);
	if (cancel) blocks.push(cancel);

	return renderEmail({
		locale,
		subject: m.mail_confirmation_subject({ date, time }, { locale }),
		blocks
	});
}
