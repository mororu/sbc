// Server render of the admin pages (Story 3.1 acceptance): the sign-in page (title, h1, hidden
// username, password field, the alert and autofocus after a wrong password, the disabled button
// after too many tries, the ended-session line), the admin shell (nav order, aria-current, badges)
// and the admin home (h1, worker warning). Story 3.2: the admin day view (skip link target, strip
// with aria-current, rows and the table, empty line), the booking detail, the home's next bookings
// and flags, and the admin 404. Story 3.3: the delete button and the impact dialog on the detail
// (title, what line, mini row, buttons, ids), the gone view and the started detail without a button.
// Story 3.4: the home's "Antworten" (list, count badge, empty line) and the day view's reminders at
// the top (mailto href, ids, headings, buttons). Story 3.5: the Blocks list (empty line and
// "Neuer Block", rows with the delete dialog, a running block), the block form (labels, 5-minute
// steps, the reason fieldset, inline errors with autofocus, the refusal) and the day view's block rows.
// Story 3.6: the home's "Anrufliste" above "Antworten" (entry markup, markers, tel link, the form,
// the empty line, the native-POST status, stale and failure lines).
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import LoginPage from './login/+page.svelte';
import Shell from './(portal)/+layout.svelte';
import HomePage from './(portal)/+page.svelte';
import AdminError from './(portal)/+error.svelte';
import DayPage from './(portal)/day/[date]/+page.svelte';
import BookingPage from './(portal)/booking/[id]/+page.svelte';
import BlocksPage from './(portal)/blocks/+page.svelte';
import NewBlockPage from './(portal)/blocks/new/+page.svelte';
import { buildBlockFormView, buildBlocksView } from '#lib/server/block-view.ts';
import {
	buildAdminBookingGoneView,
	buildAdminBookingView,
	buildAdminDayView,
	type AdminRowContext
} from '#lib/server/admin-day-view.ts';
import { buildHomeFlags, buildNextBookings, jobWarnings, readinessView } from '#lib/server/admin-view.ts';
import type { AdminBooking, DeletionImpact, ReplyReminderRow } from '#lib/server/db/queries/index.ts';
import { buildReplies } from '#lib/server/reply-view.ts';
import { buildCallItem, buildCalls, type CallItemInput } from '#lib/server/call-view.ts';

const state = vi.hoisted(() => ({
	locale: 'de' as 'de' | 'en',
	page: { data: {} as unknown, status: 200, url: new URL('http://localhost/admin') }
}));

vi.mock('$app/state', () => ({ page: state.page, navigating: { to: null } }));

vi.mock('$app/navigation', () => ({ afterNavigate: () => {}, invalidateAll: async () => {}, replaceState: () => {}, goto: async () => {} }));

vi.mock('#lib/paraglide/runtime.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/paraglide/runtime.js')>()),
	getLocale: () => state.locale
}));

const children = createRawSnippet(() => ({ render: () => '<p>Inhalt</p>' }));

const login = (form: unknown = null, data = { to: '/admin', expired: false }) =>
	render(LoginPage, { props: { data, form } as never });

const passwordInput = (body: string) => body.match(/<input[^>]*name="password"[^>]*>/)?.[0] ?? '';

describe('sign-in page', () => {
	it('has one h1, its title, a hidden username and a labelled password field', () => {
		const { head, body } = login();
		expect(head).toContain('<title>Anmelden · Lueg i See Sauna</title>');
		expect(body.match(/<h1[\s>]/g)).toHaveLength(1);
		expect(body).toMatch(/<h1[^>]*>Anmelden<\/h1>/);
		expect(body).toMatch(/<input[^>]*type="text"[^>]*name="username"[^>]*value="admin"[^>]*hidden[^>]*>/);
		const input = passwordInput(body);
		expect(input).toContain('type="password"');
		expect(input).toContain('autocomplete="current-password"');
		expect(input).toContain('id="password"');
		expect(input).not.toContain('autofocus');
		expect(input).not.toMatch(/value="[^"]/);
		expect(body).toMatch(/<label for="password"[^>]*>Passwort<\/label>/);
		expect(body).toMatch(/<input type="hidden" name="to" value="\/admin"/);
		expect(body).not.toContain('role="alert"');
		expect(body).not.toMatch(/<button[^>]*disabled/);
	});

	it('shows the alert and autofocuses the field after a wrong password', () => {
		const { body } = login({ error: 'password_wrong', values: { to: '/admin/settings' } });
		expect(body).toMatch(/role="alert"[^>]*>.*Das Passwort stimmt nicht\./s);
		const input = passwordInput(body);
		expect(input).toContain('autofocus');
		expect(input).toContain('aria-describedby="sign-in-error"');
		expect(body).toContain('id="sign-in-error"');
		expect(body).toMatch(/<input type="hidden" name="to" value="\/admin\/settings"/);
	});

	it('disables the button after too many tries', () => {
		const { body } = login({ error: 'rate_limited', retryAt: '2027-01-12T09:01:20Z', retryInSeconds: 50, values: { to: '/admin' } });
		expect(body).toContain('Zu viele Versuche. Versuch es in einer Minute wieder.');
		expect(body).toMatch(/<button[^>]*disabled/);
	});

	it('shows the action-failed alert after a lock timeout', () => {
		const { body } = login({ error: 'action_failed', values: { to: '/admin' } });
		expect(body).toMatch(/role="alert"[^>]*>.*Das hat nicht geklappt\. Nichts wurde geändert\. Versuch es bitte nochmal\./s);
		expect(body).not.toMatch(/<button[^>]*disabled/);
	});

	it('says to sign in again after a session ended', () => {
		const { body } = login(null, { to: '/admin', expired: true });
		expect(body).toMatch(/role="status"[^>]*>.*Bitte melde dich wieder an\./s);
	});

	it('renders in English', () => {
		state.locale = 'en';
		try {
			const { head, body } = login({ error: 'password_wrong', values: { to: '/admin' } });
			expect(head).toContain('<title>Sign in · Lueg i See Sauna</title>');
			expect(body).toContain("That password isn't right.");
		} finally {
			state.locale = 'de';
		}
	});
});

describe('admin shell', () => {
	const shell = (counts: { calls: number; replies: number }, path = '/admin') => {
		state.page.url = new URL(`http://localhost${path}`);
		return render(Shell, { props: { data: { counts }, children } as never }).body;
	};
	const tabs = (body: string) =>
		[...body.matchAll(/<(a|button) class="tab[^"]*"([^>]*)>(.*?)<\/\1>/gs)].map((t) => ({
			attrs: t[2],
			text: t[3].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
		}));

	it('lists the tabs in order, Übersicht current, with both badges at 0', () => {
		const body = shell({ calls: 0, replies: 0 });
		const list = tabs(body);
		expect(list.map((t) => t.text)).toEqual([
			'Übersicht 0 0 Anrufe offen 0 0 Antworten offen',
			'Buchungen',
			'Blocks',
			'Einstellungen',
			'Auswertung',
			'Abmelden'
		]);
		expect(list[0].attrs).toContain('aria-current="page"');
		expect(list.slice(1).some((t) => t.attrs.includes('aria-current'))).toBe(false);
		expect(body).toMatch(/<form method="POST" action="\/admin\/logout"/);
		expect(body).toContain('<p>Inhalt</p>');
		expect(body.match(/<svg/g)).toHaveLength(4);
	});

	it('uses the singular for one call and one reply', () => {
		const list = tabs(shell({ calls: 1, replies: 1 }));
		expect(list[0].text).toBe('Übersicht 1 1 Anruf offen 1 1 Antwort offen');
		expect(tabs(shell({ calls: 2, replies: 3 }))[0].text).toBe('Übersicht 2 2 Anrufe offen 3 3 Antworten offen');
	});

	it('marks the tab of the current page', () => {
		const list = tabs(shell({ calls: 0, replies: 0 }, '/admin/settings'));
		expect(list.filter((t) => t.attrs.includes('aria-current="page"')).map((t) => t.text)).toEqual(['Einstellungen']);
	});

	it('renders the nav in English', () => {
		state.locale = 'en';
		try {
			expect(tabs(shell({ calls: 1, replies: 2 })).map((t) => t.text)).toEqual([
				'Overview 1 1 call open 2 2 replies open',
				'Bookings',
				'Blocks',
				'Settings',
				'Analytics',
				'Sign out'
			]);
		} finally {
			state.locale = 'de';
		}
	});
});

const NOW = '2027-01-12T09:00:00Z';
const context: AdminRowContext = {
	now: NOW,
	locale: 'de',
	seasons: [{ startDate: '2027-01-09', endDate: '2027-03-31' }],
	settings: { openMinute: 960, closeMinute: 1320 },
	keyboxCode: '4711'
};
const COLD = { heat: 'cold', earliest: '2027-01-12T15:35:00Z', latest: '2027-01-12T15:45:00Z' } as const;
const booking = (over: Partial<AdminBooking> = {}): AdminBooking => ({
	id: 7,
	start: '2027-01-12T16:15:00Z',
	durationMin: 60,
	partySize: 2,
	locale: 'de',
	name: 'Tom Brunner',
	email: 'tom@example.ch',
	mobile: '+41791234567',
	current: COLD,
	lastTold: { heat: 'hot', earliest: null, latest: null },
	keybox: { state: 'accepted', dueAt: '2027-01-11T16:15:00Z', outcomeAt: '2027-01-11T15:00:00Z', reason: null, snapshotKeyboxCode: '4711' },
	refusals: [],
	...over
});
const emptyHome = {
	readiness: null,
	warning: null,
	jobs: [] as string[],
	next: buildNextBookings([], context),
	flags: [],
	calls: buildCalls([], 'de'),
	replies: buildReplies([], 0, 'de')
};
const reminder = (over: Partial<ReplyReminderRow> = {}): ReplyReminderRow => ({
	id: 21,
	name: 'Anna Meier',
	email: 'anna+sauna@example.ch',
	locale: 'de',
	start: '2027-01-12T15:00:00Z',
	durationMin: 60,
	...over
});
/** The text of an HTML fragment, tags dropped and whitespace collapsed. */
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

describe('admin home', () => {
	it('has the h1, its title, the warning and the grid', () => {
		const { head, body } = render(HomePage, { props: { data: { home: { ...emptyHome, warning: 'Der Versand läuft seit 09:55 nicht.' } } } as never });
		expect(head).toContain('<title>Übersicht · Lueg i See Sauna</title>');
		expect(body.match(/<h1[\s>]/g)).toHaveLength(1);
		expect(body).toMatch(/<h1[^>]*>Übersicht<\/h1>/);
		expect(body).toMatch(/role="alert"[^>]*>.*Der Versand läuft seit 09:55 nicht\./s);
		expect(body.match(/class="column/g)).toHaveLength(2);
	});

	it('shows no message while the worker is healthy', () => {
		const { body } = render(HomePage, { props: { data: { home: emptyHome } } as never });
		expect(body).not.toContain('role="alert"');
	});

	it('lists the next bookings under two h3 labels, the empty line, and the flags with links', () => {
		const home = {
			...emptyHome,
			next: buildNextBookings([booking()], context),
			flags: buildHomeFlags([{ id: 9, start: '2027-01-12T20:30:00Z', durationMin: 90, name: 'Mia Keller', refused: false }], context)
		};
		const { body } = render(HomePage, { props: { data: { home } } as never });
		expect(body).toMatch(/<h2[^>]*>Nächste Buchungen<\/h2>/);
		expect([...body.matchAll(/<h3[^>]*>(.*?)<\/h3>/g)].map((h) => h[1])).toEqual(['Heute · Di 12. Januar', 'Morgen · Mi 13. Januar']);
		const today = body.slice(body.indexOf('Heute · '), body.indexOf('Morgen · '));
		expect(today).toContain('href="/admin/booking/7"');
		expect(body.slice(body.indexOf('Morgen · '))).toContain('Keine Buchungen an diesem Tag.');
		expect(body).toContain('1 Buchung liegt ausserhalb der neuen Zeiten. Sie bleibt gültig.');
		expect(body).toMatch(/<a href="\/admin\/booking\/9"[^>]*>Di 12. Januar, 21:30 · Mia Keller<\/a>/);
	});
});

describe('admin home: readiness and job warnings (Story 5.5)', () => {
	const items = readinessView(
		[
			{ code: 'keybox_code_missing', target: { kind: 'card', card: 'keybox' } },
			{ code: 'instructions_placeholder', locale: 'en', target: { kind: 'card', card: 'instructions' } },
			{ code: 'texts_placeholder', target: { kind: 'texts', slots: ['info_location'] } },
			{ code: 'env_missing', target: { kind: 'env', name: 'SMTP_PASS' } }
		],
		'de'
	);

	it('lists the open items in an error inline message at the top, linking to the settings cards', () => {
		const { body } = render(HomePage, { props: { data: { home: { ...emptyHome, readiness: items, warning: 'Der Versand läuft nicht.' } } } as never });
		const top = body.slice(body.indexOf('</h1>'), body.indexOf('Der Versand läuft nicht.'));
		// A standing list, not an alert: the error look, no live role, the list named by the first line.
		expect(top.slice(0, top.indexOf('</ul>'))).not.toContain('role=');
		expect(top).toMatch(/class="inline-message error[^"]*"/);
		expect(top).toMatch(/<p id="readiness-heading"[^>]*>Vor dem Start noch offen:<\/p>/);
		expect(top).toMatch(/<ul class="readiness[^"]*" aria-labelledby="readiness-heading"/);
		expect(top).toContain('Vor dem Start noch offen:');
		expect(top).toMatch(/<a href="\/admin\/settings#settings-keybox-title"[^>]*>Schlüsselbox-Code fehlt<\/a>/);
		expect(top).toMatch(/<a href="\/admin\/settings#settings-instructions-title"[^>]*>In der Anleitung EN steht noch ein Platzhalter<\/a>/);
		expect(textOf(top)).toContain('Texte mit Platzhalter (in messages/de.json und en.json): info_location');
		expect(textOf(top)).toContain('SMTP_PASS fehlt in der Server-Umgebung');
		expect(top.match(/<a /g)).toHaveLength(2);
		expect(body.indexOf('Vor dem Start noch offen:')).toBeLessThan(body.indexOf('Der Versand läuft nicht.'));
	});

	it('shows the readiness message and the job warnings while the worker is healthy', () => {
		const jobs = ['Seit 14:45 klappt die Auswertung nicht: Die Zahlen der Saison haben Lücken.'];
		const { body } = render(HomePage, { props: { data: { home: { ...emptyHome, readiness: items, jobs } } } as never });
		expect(body.match(/role="alert"/g)).toHaveLength(1);
		expect(body).toContain('Vor dem Start noch offen:');
		expect(body).toContain(jobs[0]);
	});

	it('All set: no readiness message', () => {
		expect(readinessView([], 'de')).toBeNull();
		const { body } = render(HomePage, { props: { data: { home: emptyHome } } as never });
		expect(body).not.toContain('Vor dem Start');
	});

	it('Snapshot fails 15 min: one warning per failing job beside the worker warning, never instead of it', () => {
		const jobs = jobWarnings({ analytics: '2027-01-12T13:45:00Z', purge: '2027-01-12T13:50:00Z' }, '2027-01-12T14:00:00Z', 'de');
		expect(jobs).toEqual(['Seit 14:45 klappt die Auswertung nicht: Die Zahlen der Saison haben Lücken.']);
		const { body } = render(HomePage, { props: { data: { home: { ...emptyHome, warning: 'Der Versand läuft nicht.', jobs } } } as never });
		expect(body.match(/role="alert"/g)).toHaveLength(2);
		expect(body.indexOf('Der Versand läuft nicht.')).toBeLessThan(body.indexOf('Seit 14:45 klappt die Auswertung nicht'));
	});
});

describe('admin home: Antworten (Story 3.4)', () => {
	const home = (replies = buildReplies([reminder({ id: 22, name: 'Ben Arnold', locale: 'en' }), reminder()], 2, 'de')) =>
		render(HomePage, { props: { data: { home: { ...emptyHome, replies } } } as never }).body;

	it('lists the reminders in the left column under the h2 with the count badge', () => {
		const body = home();
		const left = body.slice(body.indexOf('class="column'), body.indexOf('next-heading'));
		expect(left).toMatch(/<section class="replies[^"]*" aria-labelledby="replies-heading">/);
		const h2 = left.match(/<h2 id="replies-heading"[^>]*>(.*?)<\/h2>/s);
		expect(h2?.[0]).toContain('tabindex="-1"');
		expect(textOf(h2?.[1] ?? '')).toBe('Antworten 2');
		expect(h2?.[1]).toMatch(/<span class="count[^"]*">2<\/span>/);
		expect([...left.matchAll(/<h3 id="(reply-\d+)"[^>]*tabindex="-1"[^>]*>(.*?)<\/h3>/g)].map((h) => [h[1], h[2]])).toEqual([
			['reply-22', 'Ben Arnold'],
			['reply-21', 'Anna Meier']
		]);
		expect(left).toContain('Di 12. Januar, 16:00–17:00 · gelöscht');
		expect(left).not.toContain('Keine offenen Antworten.');
	});

	it('links the address as text with the prefilled mailto and has both buttons and the form', () => {
		const body = home(buildReplies([reminder()], 1, 'de'));
		const link = body.match(/<a class="mail[^"]*" href="([^"]*)"[^>]*>(.*?)<\/a>/s);
		expect(link?.[1]).toBe(
			'mailto:anna%2Bsauna@example.ch?subject=Deine%20Sauna-Buchung%20ist%20gel%C3%B6scht&amp;body=Hallo%20Anna%2C%0D%0A%0D%0Awir%20haben%20deine%20Buchung%20vom%20Di%2012.%20Januar%2C%2016%3A00%20gel%C3%B6scht.%20Danke%20f%C3%BCr%20die%20Nachricht%2C%20bis%20bald%20an%20der%20Sauna!%0D%0A%0D%0ALueg%20i%20See%20Sauna'
		);
		expect(link?.[2]).toContain('aria-hidden="true"');
		expect(textOf(link?.[2] ?? '')).toBe('anna+sauna@example.ch');
		expect(body).toMatch(/<button class="secondary[^"]*" type="button"[^>]*>Text kopieren<\/button>/);
		expect(body).toMatch(/<form method="POST" action="\?\/replyDone"[^>]*>.*<input type="hidden" name="bookingId" value="21"[^>]*>.*<button class="secondary[^"]*" type="submit"[^>]*>Erledigt<\/button>/s);
		expect(body).not.toMatch(/aria-disabled="true"/);
		expect(body).toMatch(/role="status" aria-live="polite"/);
	});

	it('without JavaScript shows the failure at the reminder the form names, or the status line', () => {
		const render2 = (form: unknown) =>
			render(HomePage, {
				props: { data: { home: { ...emptyHome, replies: buildReplies([reminder({ id: 22 }), reminder()], 2, 'de') } }, form } as never
			}).body;
		const failed = render2({ code: 'failed', bookingId: 21 });
		const alerts = [...failed.matchAll(/role="alert"/g)];
		expect(alerts).toHaveLength(1);
		expect(failed.slice(failed.indexOf('id="reply-21"'))).toMatch(/role="alert"[^>]*autofocus[^>]*>.*Das hat nicht geklappt/s);
		expect(render2({ code: 'already_done', bookingId: 21 })).toMatch(/role="status" aria-live="polite"[^>]*>Schon erledigt\.<\/p>/);
		expect(render2({ done: true })).toMatch(/role="status" aria-live="polite"[^>]*>Erledigt\. Antworten: 2\.<\/p>/);
		expect(render2(null)).toMatch(/role="status" aria-live="polite"[^>]*><\/p>/);
	});

	it('makes the visually hidden home h1 focusable for the focus fallback', () => {
		expect(home()).toMatch(/<h1 class="visually-hidden[^"]*" tabindex="-1">Übersicht<\/h1>/);
	});

	it('keeps the section with "0" and the empty line when nothing is open (Empty)', () => {
		const body = home(buildReplies([], 0, 'de'));
		expect(textOf(body.match(/<h2 id="replies-heading"[^>]*>(.*?)<\/h2>/s)?.[1] ?? '')).toBe('Antworten 0');
		expect(body).toContain('Keine offenen Antworten.');
		expect(body).not.toContain('<h3 id="reply-');
	});
});

describe('admin home: Anrufliste (Story 3.6)', () => {
	const CALL_NOW = '2027-01-12T10:06:00Z';
	const HOT = { heat: 'hot', earliest: null, latest: null } as const;
	const callInput = (over: { bookingId?: number; marker?: 'call_required' | 'optional'; name?: string | null; mobile?: string | null } = {}): CallItemInput => ({
		entry: {
			bookingId: over.bookingId ?? 7,
			start: '2027-01-12T16:15:00Z',
			marker: over.marker ?? 'call_required',
			reasons: [],
			heatChange: over.marker === 'optional' ? 'good_news' : 'urgent'
		},
		feed: {
			start: '2027-01-12T16:15:00Z',
			createdAt: '2027-01-07T10:00:00Z',
			preheatMaxMin: 40,
			rows: [],
			lastTold: over.marker === 'optional' ? COLD : HOT,
			current: over.marker === 'optional' ? HOT : COLD
		},
		contact: { id: over.bookingId ?? 7, name: over.name === undefined ? 'Tom Brunner' : over.name, mobile: over.mobile === undefined ? '+41794123581' : over.mobile },
		keyboxCode: '4711'
	});
	const calls = (inputs: CallItemInput[]) => buildCalls(inputs.map((i) => buildCallItem(i, CALL_NOW, 'de')), 'de');
	const home = (view = calls([callInput()]), form: unknown = null) =>
		render(HomePage, { props: { data: { home: { ...emptyHome, calls: view, replies: buildReplies([reminder()], 1, 'de') } }, form } as never }).body;

	it('puts the call list in the left column above "Antworten", with the h2 and its count badge', () => {
		const body = home();
		const left = body.slice(body.indexOf('class="column'), body.indexOf('next-heading'));
		expect(left.indexOf('calls-heading')).toBeGreaterThan(-1);
		expect(left.indexOf('calls-heading')).toBeLessThan(left.indexOf('replies-heading'));
		expect(left).toMatch(/<section class="calls[^"]*" aria-labelledby="calls-heading">/);
		const h2 = left.match(/<h2 id="calls-heading"[^>]*>(.*?)<\/h2>/s);
		expect(h2?.[0]).toContain('tabindex="-1"');
		expect(textOf(h2?.[1] ?? '')).toBe('Anrufliste 1');
		expect(h2?.[1]).toMatch(/<span class="count[^"]*">1<\/span>/);
	});

	it("renders Tom's entry: marker, h3, date, heat-change line, new notice, last told, tel link and Angerufen (Tom)", () => {
		const body = home();
		const entry = body.slice(body.indexOf('<article class="entry'), body.indexOf('</article>'));
		expect(entry).toMatch(/<p class="marker[^"]*\burgent\b[^"]*">Anruf nötig<\/p>/);
		expect(entry).toMatch(/<h3 id="call-7" class="name[^"]*" tabindex="-1">17:15 · Tom Brunner<\/h3>/);
		expect(textOf(entry)).toContain(
			'Anruf nötig 17:15 · Tom Brunner Heute, Di 12. Januar heiss → wird zu Kaltstart Neuer Hinweis Kaltstart: komm zwischen 16:35 und 16:45 und heiz ein. zuletzt gesagt: Schon heiss um 17:15.'
		);
		const tel = entry.match(/<a class="tel[^"]*" href="([^"]*)"[^>]*>(.*?)<\/a>/s);
		expect(tel?.[1]).toBe('tel:+41794123581');
		expect(tel?.[2]).toContain('aria-hidden="true"');
		expect(textOf(tel?.[2] ?? '')).toBe('+41794123581');
		expect(entry).toMatch(
			/<form method="POST" action="\?\/called"[^>]*>.*<input type="hidden" name="bookingId" value="7"[^>]*>.*<input type="hidden" name="notice" value="\{&quot;heat&quot;:&quot;cold&quot;,&quot;earliest&quot;:&quot;2027-01-12T15:35:00Z&quot;,&quot;latest&quot;:&quot;2027-01-12T15:45:00Z&quot;\}"[^>]*>.*<button class="secondary[^"]*" type="submit"[^>]*>Angerufen<\/button>/s
		);
		expect(entry).not.toContain('aria-disabled="true"');
		expect(entry).not.toContain('role="alert"');
	});

	it('marks good news optional without the urgent style, and leaves out the tel link without a mobile (Optional)', () => {
		const body = home(calls([callInput(), callInput({ bookingId: 8, marker: 'optional', name: null, mobile: null })]));
		expect([...body.matchAll(/<h3 id="(call-\d+)"[^>]*>(.*?)<\/h3>/g)].map((h) => [h[1], h[2]])).toEqual([
			['call-7', '17:15 · Tom Brunner'],
			['call-8', '17:15 · (ohne Name)']
		]);
		const second = body.slice(body.indexOf('id="call-8"') - 200);
		expect(second).toMatch(/<p class="marker[^"]*">optional<\/p>/);
		expect(second.match(/<p class="marker[^"]*"/)?.[0]).not.toMatch(/\burgent\b/);
		expect(second.slice(0, second.indexOf('</article>'))).not.toContain('href="tel:');
	});

	it('shows the reasons and the code line of a refused keybox email (Refused)', () => {
		const input = callInput();
		const refused: CallItemInput = {
			...input,
			entry: { ...input.entry, reasons: ['keybox_refused'], heatChange: 'none' },
			feed: { ...input.feed, lastTold: COLD }
		};
		const entry = home(calls([refused]));
		expect(entry).toMatch(/<p class="reason[^"]*">Schlüsselmail abgelehnt<\/p>/);
		expect(entry).toMatch(/<p class="code[^"]*">Code durchgeben: 4711<\/p>/);
		expect(entry).not.toContain('wird zu');
	});

	it('keeps the section with "0" and the empty line when nobody needs a call (Empty)', () => {
		const body = home(calls([]));
		expect(textOf(body.match(/<h2 id="calls-heading"[^>]*>(.*?)<\/h2>/s)?.[1] ?? '')).toBe('Anrufliste 0');
		expect(body).toContain('Niemand muss angerufen werden.');
		expect(body).not.toContain('<h3 id="call-');
	});

	it('without JavaScript: the called status, "Schon erledigt.", the stale line and the failure at the entry', () => {
		const status = (body: string) => [...body.matchAll(/role="status" aria-live="polite"[^>]*>(.*?)<\/p>/g)].map((s) => s[1]);
		// Calls status first, then the replies status: each list gets only its own results.
		expect(status(home(calls([]), { action: 'called', called: true, bookingId: 7, firstName: 'Tom' }))).toEqual(['Tom angerufen. Anrufliste: 0.', '']);
		expect(status(home(calls([]), { action: 'called', called: true, bookingId: 7, firstName: null }))).toEqual(['Angerufen. Anrufliste: 0.', '']);
		expect(status(home(calls([]), { action: 'called', code: 'already_done' }))).toEqual(['Schon erledigt.', '']);
		expect(status(home(calls([]), { code: 'already_done', bookingId: 21 }))).toEqual(['', 'Schon erledigt.']);
		// A stale refusal whose entry has left meanwhile: nothing left to call.
		expect(status(home(calls([]), { action: 'called', code: 'stale', bookingId: 7 }))).toEqual(['Schon erledigt.', '']);
		const stale = home(calls([callInput()]), { action: 'called', code: 'stale', bookingId: 7 });
		expect(status(stale)[0]).toBe('');
		expect(stale.slice(stale.indexOf('id="call-7"'))).toMatch(
			/role="status"[^>]*autofocus[^>]*>.*Der Hinweis hat sich inzwischen geändert\. Gib bitte diesen neuen Hinweis durch\./s
		);
		const failed = home(calls([callInput()]), { action: 'called', code: 'failed', bookingId: 7 });
		expect([...failed.matchAll(/role="alert"/g)]).toHaveLength(1);
		const entry = failed.slice(failed.indexOf('id="call-7"'), failed.indexOf('</article>'));
		expect(entry).toMatch(/role="alert"[^>]*autofocus[^>]*>.*Das hat nicht geklappt/s);
		expect(entry).not.toContain('Der Hinweis hat sich inzwischen geändert');
	});

	it("hands a reply failure only to the replies, and a call failure only to the call list", () => {
		// A call entry and a reminder with the same id (cannot happen, but the discriminator decides).
		const body = (form: unknown) => home(calls([callInput({ bookingId: 21 })]), form);
		const reply = body({ code: 'failed', bookingId: 21 });
		expect(reply.slice(reply.indexOf('id="reply-21"'))).toMatch(/role="alert"/);
		expect(reply.slice(reply.indexOf('id="call-21"'), reply.indexOf('</article>'))).not.toContain('role="alert"');
		const call = body({ action: 'called', code: 'failed', bookingId: 21 });
		expect(call.slice(call.indexOf('id="call-21"'), call.indexOf('</article>'))).toMatch(/role="alert"/);
		expect(call.slice(call.indexOf('id="reply-21"'))).not.toContain('role="alert"');
	});
});

describe('admin day view', () => {
	const view = (bookings: AdminBooking[]) =>
		buildAdminDayView({
			date: '2027-01-12',
			bookings,
			stripDates: ['2027-01-11', '2027-01-12', '2027-04-05'],
			flaggedDates: new Set(['2027-04-05']),
			context,
			replies: buildReplies([], 0, 'de'),
			blocks: []
		});
	const page = (bookings: AdminBooking[] = [booking()]) => render(DayPage, { props: { data: { view: view(bookings) } } as never });

	it('has a unique title, the h1, the strip with aria-current on the day and a flagged cell', () => {
		const { head, body } = page();
		expect(head).toContain('<title>Di, 12. Januar · Buchungen · Lueg i See Sauna</title>');
		expect(body.match(/<h1[\s>]/g)).toHaveLength(1);
		const current = body.match(/<a[^>]*aria-current="date"[^>]*>(.*?)<\/a>/s)?.[0] ?? '';
		expect(current).toContain('href="/admin/day/2027-01-12"');
		expect(body.match(/aria-current="date"/g)).toHaveLength(1);
		expect(body).toContain('Montag, 5. April, ausserhalb der Zeiten');
		expect(body).toMatch(/class="flag[^"]*" aria-hidden="true"/);
	});

	it('renders the rows and the table with column headers, both linking to the detail', () => {
		const { body } = page();
		expect(body).toMatch(/id="bookings"[^>]*aria-busy="false"/);
		const row = body.match(/<a class="admin-row[^"]*" href="\/admin\/booking\/7">(.*?)<\/a>/s)?.[1] ?? '';
		const text = row.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
		expect(text).toBe('17:15–18:15 Kaltstart Tom Brunner · 2 Personen Hinweis geändert Code 4711');
		const headers = [...body.matchAll(/<th scope="col"[^>]*>(.*?)<\/th>/g)].map((h) => h[1]);
		expect(headers).toEqual(['Zeit', 'Name', 'Personen', 'E-Mail', 'Handy', 'Hinweis jetzt', 'Zuletzt gesagt', 'Code verschickt']);
		expect(body).toContain('tom@example.ch');
		expect(body).toMatch(/<td class="contact num[^"]*">\+41/);
	});

	it('shows "gelöscht" in the row, the table cells and the detail for a purged booking, without links (Story 4.2)', () => {
		const purged = booking({ name: null, email: null, mobile: null });
		const { body } = page([purged]);
		expect(body).toContain('gelöscht · 2 Personen');
		const cells = [...body.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((c) => c[1].trim());
		expect(cells.filter((c) => c === 'gelöscht')).toHaveLength(3);
		const detail = render(BookingPage, { props: { data: { view: buildAdminBookingView(purged, context) } } as never }).body;
		expect(detail.match(/gelöscht/g)).toHaveLength(3);
		for (const html of [body, detail]) expect(html).not.toMatch(/href="(mailto|tel):/);
	});

	it('shows the old-code tag instead of the code', () => {
		const old = booking({ keybox: { state: 'accepted', dueAt: NOW, outcomeAt: NOW, reason: null, snapshotKeyboxCode: '1234' } });
		const { body } = page([old]);
		expect(body).toContain('Alter Code 1234');
		expect(body).not.toContain('Code 4711');
	});

	it('shows only the empty line on a day without bookings', () => {
		const { body } = page([]);
		expect(body).toContain('<p class="empty');
		expect(body).toContain('Keine Buchungen an diesem Tag.');
		expect(body).not.toContain('<table');
	});

	it('puts the reply reminders of the day above the bookings, without a count badge (After delete)', () => {
		const v = { ...view([booking()]), replies: buildReplies([reminder()], 3, 'de') };
		const { body } = render(DayPage, { props: { data: { view: v } } as never });
		const section = body.indexOf('aria-labelledby="replies-heading"');
		expect(section).toBeGreaterThan(-1);
		expect(section).toBeLessThan(body.indexOf('id="bookings"'));
		expect(textOf(body.match(/<h2 id="replies-heading"[^>]*>(.*?)<\/h2>/s)?.[1] ?? '')).toBe('Antworten');
		expect(body).toMatch(/<h3 id="reply-21"[^>]*>Anna Meier<\/h3>/);
		expect(body.match(/<h1[\s>]/g)).toHaveLength(1);
	});

	it('has no reply section on a day without open reminders', () => {
		const { body } = page();
		expect(body).not.toContain('replies-heading');
		expect(body).not.toContain('Keine offenen Antworten.');
	});

	it('makes the skip link "Zu den Buchungen" the first focusable element of the admin shell', () => {
		state.page.data = { view: { kind: 'admin-day' } };
		state.page.url = new URL('http://localhost/admin/day/2027-01-12');
		try {
			const { body } = render(Shell, { props: { data: { counts: { calls: 0, replies: 0 } }, children } as never });
			const first = body.match(/<(a|button)\b[^>]*>.*?<\/\1>/s)?.[0] ?? '';
			expect(first).toMatch(/class="skip-link[^"]*" href="#bookings"/);
			expect(first).toContain('Zu den Buchungen');
		} finally {
			state.page.data = {};
			state.page.url = new URL('http://localhost/admin');
		}
	});

	it('uses the row header and shows the notice texts, with a hidden word behind a missing notice', () => {
		const { body } = page([booking({ lastTold: null })]);
		expect(body).toMatch(/<th class="time[^"]*" scope="row"><a class="stretch[^"]*" href="\/admin\/booking\/7">/);
		const table = body.slice(body.indexOf('<table'));
		expect(table).toContain('Kaltstart: komm zwischen 16:35 und 16:45 und heiz ein.');
		expect(table).toMatch(/<span aria-hidden="true">–<\/span><span class="visually-hidden">nicht gespeichert<\/span>/);
	});

	it('renders in English', () => {
		state.locale = 'en';
		try {
			const v = buildAdminDayView({
				date: '2027-01-13',
				bookings: [booking({ start: '2027-01-13T16:15:00Z', current: { heat: 'hot', earliest: null, latest: null } })],
				stripDates: ['2027-01-13'],
				flaggedDates: new Set(),
				context: { ...context, locale: 'en' },
				replies: buildReplies([], 0, 'en'),
				blocks: []
			});
			const { head, body } = render(DayPage, { props: { data: { view: v } } as never });
			expect(head).toContain('<title>Wed, 13 January · Bookings · Lueg i See Sauna</title>');
			expect(body).toMatch(/<h1[^>]*>.*Wednesday.*13 January.*<\/h1>/s);
			expect([...body.matchAll(/<th scope="col"[^>]*>(.*?)<\/th>/g)].map((h) => h[1])).toEqual([
				'Time',
				'Name',
				'People',
				'Email',
				'Mobile',
				'Notice now',
				'Last told',
				'Code sent'
			]);
			expect(body).toContain('Tom Brunner · 2 people');
		} finally {
			state.locale = 'de';
		}
	});
});

describe('booking detail', () => {
	it('renders in English', () => {
		state.locale = 'en';
		try {
			const view = buildAdminBookingView(booking({ start: '2027-01-12T20:30:00Z', durationMin: 90 }), { ...context, locale: 'en' });
			const { head, body } = render(BookingPage, { props: { data: { view } } as never });
			expect(head).toContain('<title>Booking Tue, 12 January, 21:30–23:00 · Lueg i See Sauna</title>');
			expect([...body.matchAll(/<dt[^>]*>(.*?)<\/dt>/g)].map((t) => t[1])).toEqual(['Name', 'Email', 'Mobile', 'People', 'Duration', 'Keybox email']);
			expect(body).toContain('sent Mon 16:00 · code 4711');
			expect(body).toContain('Notice now');
			expect(body).toContain('Last told');
			expect(body).toContain('This booking falls outside the new times. It stays valid.');
		} finally {
			state.locale = 'de';
		}
	});

	const detail = (b: AdminBooking) => render(BookingPage, { props: { data: { view: buildAdminBookingView(b, context) } } as never });

	it('has the back link, eyebrow, time-range h1, the term list with mailto/tel links and both notices', () => {
		const { head, body } = detail(booking());
		expect(head).toContain('<title>Buchung Di, 12. Januar, 17:15–18:15 · Lueg i See Sauna</title>');
		expect(body).toMatch(/<a class="back[^"]*" href="\/admin\/day\/2027-01-12">.*Di, 12. Januar<\/a>/s);
		expect(body).toMatch(/<h1[^>]*>.*17:15–18:15.*<\/h1>/s);
		const terms = [...body.matchAll(/<dt[^>]*>(.*?)<\/dt>/g)].map((t) => t[1]);
		expect(terms).toEqual(['Name', 'E-Mail', 'Handy', 'Personen', 'Dauer', 'Schlüsselmail']);
		expect(body).toMatch(/<a href="mailto:tom@example.ch"[^>]*>tom@example.ch<\/a>/);
		expect(body).toMatch(/<a href="tel:\+41791234567"[^>]*>\+41791234567<\/a>/);
		expect(body).toContain('verschickt Mo 16:00 · Code 4711');
		expect(body).toContain('Hinweis jetzt');
		expect(body).toContain('Zuletzt gesagt');
		expect(body).toContain('Schon heiss um 17:15.');
		expect(body).toContain('Hinweis geändert');
	});

	it('shows the flag and the refused emails when they apply', () => {
		const { body } = detail(
			booking({ start: '2027-01-12T20:30:00Z', durationMin: 90, refusals: [{ kind: 'confirmation', reason: 'smtp 550', outcomeAt: null }] })
		);
		expect(body).toContain('Diese Buchung liegt ausserhalb der neuen Zeiten. Sie bleibt gültig.');
		expect(body).toMatch(/<h2[^>]*>Abgelehnte Mails<\/h2>/);
		expect(body).toContain('Bestätigung abgelehnt: smtp 550');
	});
});

describe('booking detail: delete (Story 3.3)', () => {
	const HOT = { heat: 'hot', earliest: null, latest: null } as const;
	const anna = booking({ id: 1, name: 'Anna Meier', start: '2027-01-12T15:00:00Z' });
	const deletion = (over: Partial<DeletionImpact['impact']> = {}): DeletionImpact => ({
		bookingId: 1,
		start: anna.start,
		durationMin: 60,
		date: '2027-01-12',
		started: false,
		impact: {
			affected: { id: 2, start: '2027-01-12T16:15:00Z', durationMin: 60, changeoverMin: 15, createdAt: '2027-01-07T10:00:00Z' },
			told: HOT,
			current: COLD,
			class: 'urgent',
			consequence: 'call',
			...over
		},
		affectedFirstName: 'Tom'
	});
	const page = (d: DeletionImpact, b = anna) =>
		render(BookingPage, { props: { data: { view: buildAdminBookingView(b, context, d) } } as never }).body;

	it('renders the closed impact dialog (title, what line, mini row, confirm then Abbrechen); the trigger only after hydration', () => {
		const body = page(deletion());
		// No JavaScript, no dead control: the trigger is not in the server render.
		expect(body).not.toMatch(/<button class="destructive/);
		const dialog = body.match(/<dialog[^>]*>.*<\/dialog>/s)?.[0] ?? '';
		expect(dialog).toMatch(/aria-labelledby="delete-booking-title"/);
		expect(dialog).toMatch(/aria-describedby="delete-booking-consequence"/);
		expect(dialog).not.toMatch(/<dialog[^>]*\sopen/);
		expect(dialog).toMatch(/<h2 id="delete-booking-title" tabindex="-1"[^>]*>Buchung löschen\?<\/h2>/);
		expect(dialog).toContain('Anna Meier · Di 12. Januar, 16:00–17:00');
		expect(dialog).toContain('Tom, 17:15:');
		expect(dialog).toMatch(/heiss.*<span aria-hidden="true">→<\/span><span class="visually-hidden"> wird zu <\/span>.*Kaltstart/s);
		expect(dialog).toMatch(/id="delete-booking-consequence"[^>]*>.*weniger als 24 h\..*Anruf nötig/s);
		expect(dialog).toContain('Neuer Hinweis: komm zwischen 16:35 und 16:45.');
		expect(dialog).toMatch(/<form method="POST" action="\?\/delete"/);
		expect(dialog).toMatch(/<input type="hidden" name="impactToken" value="[^"]+"/);
		const buttons = [...dialog.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((b) => b[1]);
		expect(buttons).toEqual(['Buchung löschen', 'Abbrechen']);
		expect(dialog).toMatch(/<button class="secondary[^"]*" type="button" autofocus/);
	});

	it('shows "bekommt eine Mail." without a marker, "optional" for good news, and "Kein Effekt …" alone', () => {
		expect(page(deletion({ consequence: 'mail' }))).toContain('bekommt eine Mail.');
		expect(page(deletion({ told: COLD, current: HOT, class: 'good_news' }))).toMatch(/class="marker[^"]*">optional</);
		const none = page(deletion({ affected: null, told: null, current: null, class: 'none', consequence: 'none' }));
		expect(none).toContain('Kein Effekt auf andere Buchungen.');
		expect(none).not.toContain('Neuer Hinweis');
	});

	it('has no button and no dialog on a started booking', () => {
		const body = page({ ...deletion(), started: true }, booking({ id: 1, start: '2027-01-12T08:00:00Z' }));
		expect(body).toContain('Hat schon begonnen.');
		expect(body).not.toContain('<dialog');
		expect(body).not.toContain('Buchung löschen');
	});

	it('renders the dialog in English', () => {
		state.locale = 'en';
		try {
			const view = buildAdminBookingView(anna, { ...context, locale: 'en' }, deletion());
			const { body } = render(BookingPage, { props: { data: { view } } as never });
			expect(body).toContain('Delete booking?');
			expect(body).toContain('Anna Meier · Tue 12 January, 16:00–17:00');
			expect(body).toContain('Call needed');
			expect(body).toContain('>Cancel</button>');
		} finally {
			state.locale = 'de';
		}
	});

	it('shows the gone view with the link to the day', () => {
		const { head, body } = render(BookingPage, { props: { data: { view: buildAdminBookingGoneView('2027-01-12', 'de') } } as never });
		expect(head).toContain('<title>Gelöschte Buchung · Lueg i See Sauna</title>');
		expect(body).toMatch(/<h1[^>]*tabindex="-1"[^>]*>Diese Buchung gibt es nicht mehr\.<\/h1>/);
		expect(body).toMatch(/<a class="back[^"]*" href="\/admin\/day\/2027-01-12">.*Di, 12. Januar<\/a>/s);
		expect(body).not.toContain('<dialog');
	});
});

describe('Blocks (Story 3.5)', () => {
	const MON = '2027-01-11T07:00:00Z';
	const none = { affected: null, told: null, current: null, class: 'none', consequence: 'none' } as const;
	const cleaning = { id: 4, start: '2027-01-11T08:00:00Z', end: '2027-01-11T10:00:00Z', reason: 'cleaning' } as const;
	const list = (items: Parameters<typeof buildBlocksView>[0]['items'], status: 'saved' | null = null) =>
		render(BlocksPage, { props: { data: { view: buildBlocksView({ items, now: MON, locale: 'de', status }) } } as never });

	it('shows "Keine Blocks geplant." with the "Neuer Block" link, and the status', () => {
		const { head, body } = list([], 'saved');
		expect(head).toContain('<title>Blocks · Lueg i See Sauna</title>');
		expect(body).toMatch(/<h1[^>]*tabindex="-1"[^>]*>Blocks<\/h1>/);
		expect(body).toContain('Keine Blocks geplant.');
		expect(body).toMatch(/<a class="create[^"]*" href="\/admin\/blocks\/new">Neuer Block<\/a>/);
		expect(body).toMatch(/role="status" aria-live="polite"[^>]*>Gespeichert\.</);
	});

	it('lists a block with its closed delete dialog; the trigger only after hydration', () => {
		const { body } = list([{ block: cleaning, deletion: { block: cleaning, date: '2027-01-11', started: false, impact: none, affectedFirstName: null } }]);
		expect(body).toContain('Mo 11. Januar · 09:00–11:00 · Reinigung');
		expect(body).not.toMatch(/<button class="destructive/);
		const dialog = body.match(/<dialog[^>]*>.*<\/dialog>/s)?.[0] ?? '';
		expect(dialog).toMatch(/<h2 id="delete-block-4-title"[^>]*>Block löschen\?<\/h2>/);
		expect(dialog).toContain('Reinigung · Mo 11. Januar, 09:00–11:00');
		expect(dialog).toContain('Kein Effekt auf andere Buchungen.');
		expect(dialog).toMatch(/<form method="POST" action="\?\/delete"/);
		expect(dialog).toMatch(/<input type="hidden" name="blockId" value="4"/);
		expect(dialog).toMatch(/<input type="hidden" name="impactToken" value="[^"]+"/);
		expect([...dialog.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((b) => b[1])).toEqual(['Block löschen', 'Abbrechen']);
		expect(dialog).toMatch(/class="confirm[^"]*destructive/);
	});

	it('shows a running block without a dialog', () => {
		const { body } = list([{ block: { ...cleaning, start: '2027-01-11T06:30:00Z' }, deletion: null }]);
		expect(body).toContain('Hat schon begonnen.');
		expect(body).not.toContain('<dialog');
	});

	const formPage = (form: unknown = null) =>
		render(NewBlockPage, { props: { data: { view: buildBlockFormView({ now: MON, locale: 'de' }) }, form } as never });

	it('renders the form: labelled date and time fields in 5-minute steps, the reason fieldset, "Prüfen"', () => {
		const { head, body } = formPage();
		expect(head).toContain('<title>Neuer Block · Lueg i See Sauna</title>');
		expect(body).toMatch(/<form method="POST" action="\?\/check"/);
		expect(body).toMatch(/<label for="block-date"[^>]*>Datum<\/label>/);
		expect(body).toMatch(/<input id="block-date" value="2027-01-11" name="date" type="date"/);
		for (const [id, label] of [['block-start', 'Von'], ['block-end', 'Bis']]) {
			expect(body).toMatch(new RegExp(`<label for="${id}"[^>]*>${label}</label>`));
			expect(body).toMatch(new RegExp(`<input id="${id}"[^>]*type="time"[^>]*step="300"`));
		}
		const fieldset = body.match(/<fieldset[^>]*>.*<\/fieldset>/s)?.[0] ?? '';
		expect(fieldset).toMatch(/<legend[^>]*>Grund<\/legend>/);
		expect([...fieldset.matchAll(/<input[^>]*type="radio"[^>]*value="([^"]+)"/g)].map((r) => r[1])).toEqual(['cleaning', 'maintenance', 'private_use']);
		expect(fieldset).toMatch(/value="cleaning"[^>]*checked/);
		expect(textOf(fieldset)).toContain('Reinigung Wartung Privat');
		expect(body).toMatch(/<button class="primary[^"]*" type="submit"[^>]*>Prüfen<\/button>/);
		expect(body).not.toContain('<dialog');
	});

	it('without JavaScript shows the errors inline with the values kept and autofocus on the first, or the refusal', () => {
		const values = { date: '2027-01-11', start: '09:00', end: '08:00', reason: 'maintenance' };
		const { body } = formPage({ values, errors: { end: 'block_end_not_after_start' } });
		expect(body).toMatch(/<input id="block-end"[^>]*aria-invalid="true"[^>]*autofocus/);
		expect(body).toContain('Das Ende muss nach dem Beginn liegen.');
		expect(body).toMatch(/<input id="block-start"[^>]*value="09:00"/);
		expect(body).toMatch(/value="maintenance"[^>]*checked/);
		const refused = formPage({ values, refusal: 'Zwischen diesen zwei Buchungen ist kein Platz für einen Block.' }).body;
		expect(refused).toMatch(/role="alert"[^>]*>.*Zwischen diesen zwei Buchungen ist kein Platz für einen Block\./s);
	});

	it('shows the day’s blocks among the bookings on the admin day view, rows and table', () => {
		const view = buildAdminDayView({
			date: '2027-01-12',
			bookings: [booking()],
			stripDates: ['2027-01-12'],
			flaggedDates: new Set(),
			context,
			replies: buildReplies([], 0, 'de'),
			blocks: [{ id: 9, start: '2027-01-12T08:00:00Z', end: '2027-01-12T10:00:00Z', reason: 'cleaning' }]
		});
		const { body } = render(DayPage, { props: { data: { view } } as never });
		const rows = body.match(/<ul class="rows[^"]*">.*?<\/ul>/s)?.[0] ?? '';
		expect(textOf(rows)).toMatch(/^09:00–11:00 Block · Reinigung 17:15–18:15/);
		expect(rows).not.toMatch(/<a[^>]*>[^<]*09:00/);
		const table = body.match(/<tbody[^>]*>.*<\/tbody>/s)?.[0] ?? '';
		const blockRow = table.match(/<tr class="block[^"]*">.*?<\/tr>/s)?.[0] ?? '';
		expect(blockRow).toMatch(/<th class="time[^"]*" scope="row"><time datetime="2027-01-12T08:00:00Z">09:00–11:00<\/time><\/th>/);
		expect(blockRow).toMatch(/<td colspan="7"[^>]*>Block · Reinigung<\/td>/);
		expect(table.indexOf('Block · Reinigung')).toBeLessThan(table.indexOf('17:15–18:15'));
	});
});

describe('admin day view: a day with only a block (Story 3.5)', () => {
	it('shows the block row in the list and the table, and the empty line', () => {
		const view = buildAdminDayView({
			date: '2027-01-12',
			bookings: [],
			stripDates: ['2027-01-12'],
			flaggedDates: new Set(),
			context,
			replies: buildReplies([], 0, 'de'),
			blocks: [{ id: 9, start: '2027-01-12T08:00:00Z', end: '2027-01-12T10:00:00Z', reason: 'maintenance' }]
		});
		const { body } = render(DayPage, { props: { data: { view } } as never });
		const rows = body.match(/<ul class="rows[^"]*">.*?<\/ul>/s)?.[0] ?? '';
		expect(textOf(rows)).toBe('09:00–11:00 Block · Wartung');
		const table = body.match(/<tbody[^>]*>.*<\/tbody>/s)?.[0] ?? '';
		expect(table).toMatch(/<td colspan="7"[^>]*>Block · Wartung<\/td>/);
		expect(body).toMatch(/<p class="empty[^"]*">Keine Buchungen an diesem Tag\.<\/p>/);
	});
});

describe('admin error page', () => {
	it('says the page does not exist, with a link to Buchungen', () => {
		state.page.status = 404;
		try {
			const { head, body } = render(AdminError);
			expect(head).toContain('<title>Nicht gefunden · Lueg i See Sauna</title>');
			expect(body).toMatch(/<h1[^>]*>Diese Seite gibt es nicht\.<\/h1>/);
			expect(body).toMatch(/<a href="\/admin\/day"[^>]*>Zu den Buchungen<\/a>/);
		} finally {
			state.page.status = 200;
		}
	});
});

describe('guest pages', () => {
	const files = (dir: string): string[] =>
		readdirSync(dir).flatMap((name) => {
			const path = join(dir, name);
			return statSync(path).isDirectory() ? files(path) : [path];
		});

	it('never link to /admin', () => {
		const sources = [...files('src/routes/(guest)'), ...files('src/lib/components'), ...files('src/lib/content')].filter(
			(f) => /\.(svelte|ts)$/.test(f) && !f.endsWith('.test.ts')
		);
		expect(sources.length).toBeGreaterThan(10);
		for (const file of sources) expect(readFileSync(file, 'utf8'), file).not.toMatch(/['"`(]\/admin/);
	});
});
