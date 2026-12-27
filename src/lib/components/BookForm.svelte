<!--
	The booking form (FR-5, FR-9; UX booking form). A plain POST form that works without JavaScript:
	the server validates with the shared schema and answers with a redirect, or the page again with
	error keys and the typed values. With JavaScript (`use:enhance`):
	- the same schema validates on submit, and on blur for fields with content;
	- one tap submits: the button reads "Wird gebucht …" with aria-disabled, further taps are ignored,
	  a polite status says the same, and after 15 s the "dauert gerade länger" line;
	- a network or server failure shows the error at the top, focused, with "Fehler: " in the title;
	- the contact details are kept in sessionStorage (never in a URL or cookie), so a conflict
	  does not re-ask; they are removed once a booking succeeds, so a shared device does not prefill
	  the next guest's form;
	- the submit token it sends is kept in sessionStorage with the form's path (pending). A reload of
	  this form reuses it, and after a lost response the day page looks it up and goes on to the
	  confirmation (see day-nav.ts). Cleared once the server answers the submit with a redirect;
	- a Swiss postal code fills in its place (`/places/{postalCode}`), or suggests several; it never
	  replaces a place the guest typed, and without an answer the guest types it;
	- the duration is mirrored into `?d=` (shallow, replacing the entry), so the language switch
	  keeps it.
-->
<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { WEBSITE } from '#lib/content/website.ts';
	import { m } from '#lib/paraglide/messages.js';
	import {
		afterFormRedirect,
		CONTACT_KEY,
		formToken,
		readPending,
		sessionStore,
		writePending,
		type Pending
	} from '#lib/day-nav.ts';
	import {
		BOOKING_FIELDS,
		CONSENT_FIELDS,
		CONTACT_FIELDS,
		EMAIL_MAX,
		GUEST_FIELDS,
		MOBILE_MAX,
		POSTAL_CODE_MAX,
		TEXT_MAX,
		TRAP_FIELD,
		errorFields,
		parseBooking,
		validateContactField,
		type BookingErrorKey,
		type BookingErrors,
		type ConsentField,
		type ContactField,
		type GuestField
	} from '#lib/schemas/index.ts';
	import type { BookView } from '#lib/server/book-view.ts';
	import BookingSummary from './BookingSummary.svelte';
	import CheckboxField from './CheckboxField.svelte';
	import InlineMessage from './InlineMessage.svelte';
	import PageTitle from './PageTitle.svelte';
	import PrimaryButton from './PrimaryButton.svelte';
	import SegmentedControl from './SegmentedControl.svelte';
	import TextField from './TextField.svelte';

	type Failure = {
		errors: BookingErrors;
		values: Record<GuestField | 'duration', string>;
	};

	let { view, failure }: { view: BookView; failure: Failure | null } = $props();

	const SLOW_MS = 15_000;

	const messages: Record<BookingErrorKey, () => string> = {
		field_required: () => m.field_required(),
		text_too_long: () => m.text_too_long(),
		text_invalid: () => m.text_invalid(),
		postal_code_invalid: () => m.postal_code_invalid(),
		email_invalid: () => m.email_invalid(),
		mobile_invalid: () => m.mobile_invalid(),
		consent_required: () => m.consent_required(),
		form_invalid: () => m.submit_failed(),
		booking_limit_guest: () => m.booking_limit_guest(),
		booking_limit_busy: () => m.booking_limit_busy()
	};

	/** The values a server failure sent back (no JavaScript), else the view's preselection. */
	function initial() {
		const v = failure?.values;
		const enabled = view.durations.filter((d) => d.enabled).map((d) => d.value as number);
		const duration = Number(v?.duration);
		return {
			contact: Object.fromEntries(CONTACT_FIELDS.map((f) => [f, v?.[f] ?? ''])) as Record<ContactField, string>,
			consent: Object.fromEntries(CONSENT_FIELDS.map((f) => [f, v?.[f] === 'on'])) as Record<ConsentField, boolean>,
			duration: enabled.includes(duration) ? duration : view.duration,
			errors: failure?.errors ?? {}
		};
	}
	const start = initial();

	let contact = $state(start.contact);
	/** Never kept: the guest confirms anew for every booking. */
	let consent = $state(start.consent);
	let duration = $state(start.duration);
	let errors: BookingErrors = $state(start.errors);
	/** Set by a submit with errors; the summary counts the fields the guest fills in or ticks. */
	let summary = $state(Object.keys(start.errors).length > 0);
	/** The pending submit read on mount: its token replaces the fresh one on the same form path. */
	let pending = $state<Pending | null>(null);
	// Only in the browser (pending is set on mount): the server render keeps the fresh token.
	const submitToken = $derived(pending ? formToken(pending, page.url.pathname, view.submitToken) : view.submitToken);
	let busy = $state(false);
	let slow = $state(false);
	let failed = $state(false);
	/** Counts shown failures: keyed into the messages, so a repeat is shown, focused and announced anew. */
	let attempt = $state(0);

	const invalidFields = $derived(GUEST_FIELDS.filter((f) => errors[f]));
	/** A form-level problem (a crafted or stale field, or the command said invalid). */
	const formInvalid = $derived(
		summary && invalidFields.length === 0 && errorFields(errors).length > 0
	);
	const formError = $derived(failed ? m.submit_failed() : messages[errors.submitToken ?? 'form_invalid']());
	const hasError = $derived(failed || formInvalid || (summary && invalidFields.length > 0));
	/** Without JavaScript the first invalid field gets `autofocus`. */
	const firstInvalid = $derived(summary ? invalidFields[0] : undefined);
	const durationNote = $derived(view.durations.find((d) => d.value === duration)?.note ?? '');
	const binding = $derived(view.durations.find((d) => d.value === duration)?.binding ?? '');
	const status = $derived(busy ? (slow ? m.submit_slow() : m.submit_busy()) : '');

	function errorText(field: GuestField): string | null {
		const key = errors[field];
		return key ? messages[key]() : null;
	}

	function save() {
		try {
			sessionStorage.setItem(CONTACT_KEY, JSON.stringify(contact));
		} catch {
			// Storage can be off (private mode, quota): the form still works.
		}
	}

	onMount(() => {
		pending = readPending(sessionStore());
		try {
			const stored = JSON.parse(sessionStorage.getItem(CONTACT_KEY) ?? 'null') as Record<string, unknown> | null;
			if (!stored) return;
			for (const field of CONTACT_FIELDS) {
				const value = stored[field];
				if (!contact[field] && typeof value === 'string') contact[field] = value;
			}
			// It belongs to the postal code kept with it: another code may replace it.
			filledCity = contact.city;
		} catch {
			// Nothing stored, or not readable.
		}
	});

	// Pressing the button blurs the field first. An error line appearing then would move the button
	// away under the pointer and swallow the click, so blur skips validation while the button is
	// pressed: the submit validates everything anyway.
	let pressing = false;

	function onblur(field: ContactField) {
		if (pressing || contact[field].trim() === '') return;
		const key = validateContactField(field, contact[field]);
		if (key) errors[field] = key;
		else delete errors[field];
	}

	function oninput(field: ContactField) {
		save();
		// Clear an error as soon as the field is right; a new error waits for blur.
		if (errors[field] && validateContactField(field, contact[field]) === null) delete errors[field];
	}

	/** The place the form filled in itself (or kept from before): only this one may be replaced. */
	let filledCity = start.contact.city;
	/** Suggestions when a postal code has several places. */
	let places = $state<string[]>([]);

	async function lookUpPlace() {
		const code = contact.postalCode.trim();
		places = [];
		if (!/^[1-9]\d{3}$/.test(code)) return;
		let found: string[];
		try {
			const response = await fetch(`/places/${code}`);
			if (!response.ok) return;
			found = ((await response.json()) as { places: string[] }).places;
		} catch {
			return;
		}
		// The guest typed on meanwhile: that code has its own lookup.
		if (contact.postalCode.trim() !== code || found.length === 0) return;
		places = found;
		if (contact.city.trim() !== '' && contact.city !== filledCity) return;
		if (found.includes(contact.city)) return;
		contact.city = filledCity = found.length === 1 ? found[0] : '';
		oninput('city');
	}

	/** Mirrors the choice into `?d=`, read from the changed radio itself so it never lags behind. */
	function syncQuery(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const url = new URL((page.shallow?.url ?? page.url).href);
		url.searchParams.set('d', input.value);
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- the current page, new query
		void goto(url, { shallow: true, replace: true, state: {} });
	}

	async function showErrors(next: BookingErrors) {
		errors = next;
		summary = true;
		failed = false;
		attempt++;
		await tick();
		const first = GUEST_FIELDS.find((f) => next[f]);
		if (first) document.getElementById(`book-${first}`)?.focus();
	}

	let slowTimer: ReturnType<typeof setTimeout> | undefined;
	onDestroy(() => clearTimeout(slowTimer));

	const submit: SubmitFunction = ({ cancel, formData }) => {
		if (busy) {
			cancel();
			return;
		}
		save();
		const parsed = parseBooking(Object.fromEntries(BOOKING_FIELDS.map((f) => [f, formData.get(f) ?? ''])));
		if (!parsed.ok) {
			cancel();
			void showErrors(parsed.errors);
			return;
		}
		const path = page.url.pathname;
		writePending(sessionStore(), path, parsed.value.submitToken);
		pending = { path, token: parsed.value.submitToken };
		busy = true;
		slow = false;
		failed = false;
		summary = false;
		slowTimer = setTimeout(() => (slow = true), SLOW_MS);

		return async ({ result, update }) => {
			clearTimeout(slowTimer);
			if (result.type === 'failure') {
				busy = false;
				await showErrors((result.data as Failure | undefined)?.errors ?? { submitToken: 'form_invalid' });
				return;
			}
			if (result.type === 'error') {
				// Nothing is known to be booked: say so, keep everything, allow another try with the
				// same submit token, so a booking that did go through is not made twice.
				busy = false;
				failed = true;
				attempt++;
				return;
			}
			// A redirect: to the confirmation, or to the day with the conflict message.
			// The server answered this token: nothing is pending any more. Booked: the contact details go too.
			if (result.type === 'redirect') afterFormRedirect(sessionStore(), result.location);
			try {
				await update();
			} finally {
				busy = false;
			}
		};
	};
</script>

<PageTitle title={hasError ? m.title_error({ title: view.title }) : view.title} />

<h1 class="visually-hidden">{view.title}</h1>

<BookingSummary
	back={view.back}
	time={view.time}
	datetime={view.datetime}
	warmth={view.warmth}
/>

<form method="POST" class="book" novalidate use:enhance={submit}>
	{#key attempt}
		{#if failed || formInvalid}
			<InlineMessage text={formError} focus />
		{:else if summary && invalidFields.length > 0}
			<InlineMessage text={m.error_summary({ count: invalidFields.length })} />
		{/if}
	{/key}

	<input type="hidden" name="submitToken" value={submitToken} />
	<input type="hidden" name="notice" value={view.noticeToken} />
	<!-- For scripts only: out of sight, out of the tab order and hidden from screen readers. -->
	<div class="visually-hidden" aria-hidden="true">
		<input type="text" name={TRAP_FIELD} tabindex="-1" autocomplete="off" />
	</div>

	<SegmentedControl
		id="book-duration"
		legend={m.section_duration()}
		name="duration"
		options={view.durations.map((d) => ({ value: d.value, text: String(d.value), name: d.name, enabled: d.enabled }))}
		bind:value={duration}
		describedby={view.unavailable ? 'book-duration-note book-duration-unavailable' : 'book-duration-note'}
		onchange={syncQuery}
	>
		{#snippet notes()}
			<p class="note" id="book-duration-note">{durationNote}</p>
			{#if view.unavailable}
				<p class="note" id="book-duration-unavailable">{view.unavailable}</p>
			{/if}
		{/snippet}
	</SegmentedControl>

	<fieldset class="contact">
		<legend>{m.section_contact()}</legend>
		<p class="note all">{m.fields_required_note()}</p>
		<TextField
			id="book-firstName"
			name="firstName"
			label={m.field_first_name()}
			error={errorText('firstName')}
			bind:value={contact.firstName}
			autocomplete="given-name"
			maxlength={TEXT_MAX}
			aria-required="true"
			autofocus={firstInvalid === 'firstName'}
			onblur={() => onblur('firstName')}
			oninput={() => oninput('firstName')}
		/>
		<TextField
			id="book-lastName"
			name="lastName"
			label={m.field_last_name()}
			purpose={m.field_name_purpose()}
			error={errorText('lastName')}
			bind:value={contact.lastName}
			autocomplete="family-name"
			maxlength={TEXT_MAX}
			aria-required="true"
			autofocus={firstInvalid === 'lastName'}
			onblur={() => onblur('lastName')}
			oninput={() => oninput('lastName')}
		/>
		<TextField
			id="book-street"
			name="street"
			label={m.field_street()}
			error={errorText('street')}
			bind:value={contact.street}
			autocomplete="address-line1"
			maxlength={TEXT_MAX}
			aria-required="true"
			autofocus={firstInvalid === 'street'}
			onblur={() => onblur('street')}
			oninput={() => oninput('street')}
		/>
		<div class="place">
			<TextField
				id="book-postalCode"
				name="postalCode"
				label={m.field_postal_code()}
				error={errorText('postalCode')}
				bind:value={contact.postalCode}
				autocomplete="postal-code"
				maxlength={POSTAL_CODE_MAX}
				aria-required="true"
				autofocus={firstInvalid === 'postalCode'}
				onblur={() => onblur('postalCode')}
				oninput={() => {
					oninput('postalCode');
					void lookUpPlace();
				}}
			/>
			<TextField
				id="book-city"
				name="city"
				label={m.field_city()}
				error={errorText('city')}
				bind:value={contact.city}
				autocomplete="address-level2"
				maxlength={TEXT_MAX}
				list="book-places"
				aria-required="true"
				autofocus={firstInvalid === 'city'}
				onblur={() => onblur('city')}
				oninput={() => oninput('city')}
			/>
			<datalist id="book-places">
				{#each places as place (place)}
					<option value={place}></option>
				{/each}
			</datalist>
		</div>
		<TextField
			id="book-email"
			name="email"
			type="email"
			label={m.field_email()}
			purpose={m.field_email_purpose()}
			error={errorText('email')}
			bind:value={contact.email}
			autocomplete="email"
			maxlength={EMAIL_MAX}
			aria-required="true"
			autocapitalize="off"
			spellcheck={false}
			autofocus={firstInvalid === 'email'}
			onblur={() => onblur('email')}
			oninput={() => oninput('email')}
		/>
		<TextField
			id="book-mobile"
			name="mobile"
			type="tel"
			label={m.field_mobile()}
			purpose={m.field_mobile_purpose()}
			error={errorText('mobile')}
			bind:value={contact.mobile}
			autocomplete="tel"
			maxlength={MOBILE_MAX}
			aria-required="true"
			autofocus={firstInvalid === 'mobile'}
			onblur={() => onblur('mobile')}
			oninput={() => oninput('mobile')}
		/>
	</fieldset>

	<!-- The links open a new tab, so the form keeps what the guest typed. -->
	<!-- eslint-disable svelte/no-navigation-without-resolve -- the website's pages, not the app's -->
	<fieldset class="consent">
		<legend>{m.section_consent()}</legend>
		<CheckboxField
			id="book-adult"
			name="adult"
			error={errorText('adult')}
			bind:checked={consent.adult}
			autofocus={firstInvalid === 'adult'}
			onchange={() => delete errors.adult}
		>
			{m.consent_adult()}
		</CheckboxField>
		<CheckboxField
			id="book-privacy"
			name="privacy"
			error={errorText('privacy')}
			bind:checked={consent.privacy}
			autofocus={firstInvalid === 'privacy'}
			onchange={() => delete errors.privacy}
		>
			{m.consent_privacy_before()}<a href={WEBSITE.privacy} target="_blank" rel="noopener">{m.consent_privacy_link()}</a>{m.consent_privacy_after()}
		</CheckboxField>
		<CheckboxField
			id="book-terms"
			name="terms"
			error={errorText('terms')}
			bind:checked={consent.terms}
			autofocus={firstInvalid === 'terms'}
			onchange={() => delete errors.terms}
		>
			{m.consent_terms_before()}<a href={WEBSITE.terms} target="_blank" rel="noopener">{m.consent_terms_link()}</a>{m.consent_terms_after()}
		</CheckboxField>
	</fieldset>
	<!-- eslint-enable svelte/no-navigation-without-resolve -->

	<p class="binding" id="book-binding">{binding}</p>

	<p class="status" role="status" aria-live="polite">{status}</p>

	<PrimaryButton
		label={view.title}
		{busy}
		busyLabel={m.submit_busy()}
		aria-describedby="book-binding"
		onpointerdown={() => (pressing = true)}
		onpointerup={() => setTimeout(() => (pressing = false))}
		onpointercancel={() => (pressing = false)}
		onpointerleave={() => (pressing = false)}
	/>
</form>

<style>
	.book {
		display: flex;
		flex-direction: column;
		gap: var(--section-gap);
		margin: var(--section-gap) 0 var(--space-6);
	}
	.note {
		margin-top: var(--space-2);
		font-size: var(--type-note-size);
		font-weight: var(--type-note-weight);
		line-height: var(--type-note-leading);
		color: var(--muted);
	}
	.contact,
	.consent {
		display: flex;
		flex-direction: column;
		gap: var(--section-gap);
		margin: 0;
		padding: 0;
		border: 0;
		min-width: 0;
	}
	.consent {
		gap: var(--space-2);
	}
	.contact legend,
	.consent legend {
		/* A legend cannot take part in the flex gap: its own margin spaces it. */
		margin-bottom: var(--space-3);
		padding: 0;
		font-size: var(--type-section-label-size);
		font-weight: var(--type-section-label-weight);
		letter-spacing: var(--type-section-label-tracking);
		text-transform: uppercase;
	}
	.note.all {
		margin-top: 0;
	}
	/* The postal code is short, the place takes the rest. */
	.place {
		display: grid;
		grid-template-columns: 6rem minmax(0, 1fr);
		gap: var(--space-4);
		align-items: start;
	}
	.binding {
		font-weight: var(--type-segment-selected-weight);
	}
	.status {
		min-height: calc(var(--type-note-size) * var(--type-note-leading));
		font-size: var(--type-note-size);
		font-weight: var(--type-note-weight);
		line-height: var(--type-note-leading);
		color: var(--muted);
	}
	.status:empty {
		min-height: 0;
	}
</style>
