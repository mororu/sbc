<!--
	Settings card (EXPERIENCE "Settings card"; DESIGN settings forms; Stories 3.7, 3.8): a `surface`
	block with a 1 px line, the section-label `h2`, the card's own form with an optional read-only line
	("Letzte Saison (vorbei)" and the dates), its fields (paired fields in two columns; date inputs
	shrink to fit at 320 px; textareas at least 132 px, resizable vertically) and hidden fields (the
	season `id`; the durations card: a group of checkboxes, each with its price beside it; the group's one error under the group, a price's under its row), the note, the flag (the bookings outside the season or the hours, each linked), the
	keybox card's old-code groups (an `h3` above two or more, then per code the count line and a link
	per booking), the inline message and the secondary button with the card's label ("Speichern" or
	"Nächste Saison anlegen"; `aria-disabled` while its request runs).
	Errors sit under their field (`aria-invalid`, `aria-describedby`), values kept; the caller moves
	focus to the first error (`autofocus` without JavaScript via `autofocusField`). "Gespeichert." is
	a `role="status"` line in this card; a failure is the inline "Das hat nicht geklappt …", focused.
	The caller owns the values, the result and the busy state; other cards are never touched.
-->
<script lang="ts">
	import type { SubmitFunction } from '$app/forms';
	import { enhance } from '$app/forms';
	import Icon from './Icon.svelte';
	import InlineMessage from './InlineMessage.svelte';
	import TextField from './TextField.svelte';
	import type { SettingsErrorKey, SettingsErrors } from '#lib/schemas/index.ts';
	import type { SettingsCardView } from '#lib/server/settings-view.ts';

	let {
		view,
		values = $bindable(),
		errors,
		errorTexts,
		status = null,
		attempt = 0,
		busy = false,
		save,
		saved,
		failed,
		autofocusField,
		submit
	}: {
		view: SettingsCardView;
		/** The field values by name. */
		values: Record<string, string>;
		errors: SettingsErrors;
		errorTexts: Record<SettingsErrorKey, string>;
		status?: 'saved' | 'failed' | null;
		/** Counts results, so a repeat status is announced and focused anew. */
		attempt?: number;
		busy?: boolean;
		/** "Speichern": the label used when the card gives none. */
		save: string;
		/** "Gespeichert." */
		saved: string;
		/** "Das hat nicht geklappt …" */
		failed: string;
		/** The first invalid field after a native POST: it gets `autofocus`. */
		autofocusField?: string;
		submit: SubmitFunction;
	} = $props();

	let button: HTMLButtonElement | undefined = $state();

	/** Focus on "Speichern" (after the pre-heat dialog closes). */
	export function focusButton() {
		button?.focus();
	}

	const fieldId = (name: string) => `settings-${view.card}-${name}`;
	const errorText = (name: string) => {
		const key = errors[name];
		return key ? errorTexts[key] : null;
	};
</script>

<section class="card" aria-labelledby="settings-{view.card}-title">
	<h2 id="settings-{view.card}-title">{view.title}</h2>
	<form method="POST" action={view.action} novalidate use:enhance={submit}>
		{#if view.readOnly}
			<p class="read-only"><span class="read-only-label">{view.readOnly.label}</span> <span>{view.readOnly.text}</span></p>
		{/if}
		{#each view.hidden as field (field.name)}
			<input type="hidden" name={field.name} value={field.value} />
		{/each}
		{#if view.choices}
			{@const boxes = view.fields.filter((f) => f.kind === 'checkbox')}
			{@const error = boxes.map((f) => errorText(f.name)).find(Boolean) ?? null}
			{@const errorId = `settings-${view.card}-error`}
			<div
				class="choices"
				class:priced={view.fields.length > boxes.length}
				class:invalid={!!error}
				role="group"
				aria-labelledby="settings-{view.card}-title"
				aria-describedby={error ? errorId : undefined}
			>
				{#each boxes as field (field.name)}
					{@const extra = view.fields.find((f) => f.of === field.name)}
					{@const extraError = extra ? errorText(extra.name) : null}
					<div class="row">
					<label class="choice" for={fieldId(field.name)}>
						<!-- svelte-ignore a11y_autofocus -->
						<input
							type="checkbox"
							id={fieldId(field.name)}
							name={field.name}
							value="on"
							checked={values[field.name] === 'on'}
							onchange={(event) => (values[field.name] = event.currentTarget.checked ? 'on' : '')}
							aria-invalid={error ? 'true' : undefined}
							autofocus={autofocusField === field.name}
						/>
						<span>{field.label}</span>
					</label>
					{#if extra}
						<span class="price" class:invalid={!!extraError}>
							<span aria-hidden="true">CHF</span>
							<!-- svelte-ignore a11y_autofocus -->
							<input
								type="text"
								inputmode="numeric"
								id={fieldId(extra.name)}
								name={extra.name}
								maxlength="4"
								autocomplete="off"
								aria-label={extra.label}
								bind:value={values[extra.name]}
								aria-invalid={extraError ? 'true' : undefined}
								aria-describedby={extraError ? `${fieldId(extra.name)}-error` : undefined}
								autofocus={autofocusField === extra.name}
							/>
						</span>
						{#if extraError}
							<p class="error" id="{fieldId(extra.name)}-error"><Icon name="error" /><span>{extraError}</span></p>
						{/if}
					{/if}
					</div>
				{/each}
			</div>
			{#if error}
				<p class="error" id={errorId}><Icon name="error" /><span>{error}</span></p>
			{/if}
		{:else}
		<div class="fields" class:pair={view.paired}>
			{#each view.fields as field (field.name)}
				{#if field.kind === 'textarea'}
					{@const error = errorText(field.name)}
					<div class="field" class:invalid={!!error}>
						<label for={fieldId(field.name)}>{field.label}</label>
						<!-- `maxlength` counts UTF-16 code units with line breaks as one, as the schema does. -->
						<!-- svelte-ignore a11y_autofocus -->
						<textarea
							id={fieldId(field.name)}
							name={field.name}
							lang={field.lang}
							maxlength={field.maxlength}
							required
							bind:value={values[field.name]}
							aria-invalid={error ? 'true' : undefined}
							aria-describedby={error ? `${fieldId(field.name)}-error` : undefined}
							autofocus={autofocusField === field.name}
						></textarea>
						{#if error}
							<p class="error" id="{fieldId(field.name)}-error"><Icon name="error" /><span>{error}</span></p>
						{/if}
					</div>
				{:else}
					<TextField
						id={fieldId(field.name)}
						name={field.name}
						type={field.kind}
						label={field.label}
						min={field.min}
						max={field.max}
						step={field.step}
						maxlength={field.maxlength}
						readonly={field.readOnly}
						inputmode={field.kind === 'number' ? 'numeric' : undefined}
						autocomplete={field.autocomplete as never}
						autocapitalize={field.kind === 'email' ? 'off' : undefined}
						spellcheck={field.kind === 'email' || field.kind === 'password' ? false : undefined}
						required
						bind:value={values[field.name]}
						error={errorText(field.name)}
						autofocus={autofocusField === field.name}
					/>
				{/if}
			{/each}
		</div>
		{/if}
		{#if view.note}<p class="note">{view.note}</p>{/if}
		{#if view.flag}
			<div class="flag">
				<p>{view.flag.text}</p>
				<ul>
					{#each view.flag.links as link (link.href)}
						<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- an admin booking href from the server -->
						<li><a href={link.href}>{link.text}</a></li>
					{/each}
				</ul>
			</div>
		{/if}
		{#if view.groups.length > 0}
			<div class="flag old-code">
				{#if view.groupsHeading}<h3>{view.groupsHeading}</h3>{/if}
				{#each view.groups as group (group.code)}
					<p>{group.text}</p>
					<ul>
						{#each group.links as link (link.href)}
							<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- an admin booking href from the server -->
							<li><a href={link.href}>{link.text}</a></li>
						{/each}
					</ul>
				{/each}
			</div>
		{/if}
		{#key attempt}
			{#if status === 'saved'}
				<InlineMessage kind="info" text={saved} />
			{:else if status === 'failed'}
				<InlineMessage text={failed} focus />
			{/if}
		{/key}
		<button class="secondary" type="submit" bind:this={button} aria-disabled={busy ? 'true' : undefined}>{view.submitLabel || save}</button>
	</form>
</section>

<style>
	.card {
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: var(--space-5);
		border: 1px solid var(--line);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--text);
	}
	h2 {
		font-size: var(--type-section-label-size);
		font-weight: var(--type-section-label-weight);
		letter-spacing: var(--type-section-label-tracking);
		line-height: 1.4;
		text-transform: uppercase;
	}
	form {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 14px;
	}
	.fields {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		width: 100%;
	}
	.fields.pair {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 18px;
	}
	/* Date inputs have a wide intrinsic width; at 320 px two must fit side by side. */
	.fields :global(input[type='date']) {
		min-width: 0;
		width: 100%;
	}
	.choices {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
		gap: var(--space-2) var(--space-4);
		width: 100%;
	}
	.choice {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--target-min);
		margin: 0;
		color: var(--text);
		font-size: var(--type-field-size);
		font-weight: var(--type-field-weight);
		cursor: pointer;
	}
	.choice input {
		width: 20px;
		height: 20px;
		margin: 0;
		accent-color: var(--text);
	}
	/* A duration and its price on one line, one duration per line. */
	.choices.priced {
		grid-template-columns: minmax(0, 1fr);
	}
	.priced .row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		column-gap: var(--space-4);
	}
	.priced .error {
		flex-basis: 100%;
		margin-top: 0;
	}
	.price {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--muted);
	}
	.price input {
		width: 4.5rem;
		min-height: var(--target-min);
		padding: var(--space-1) 0;
		border: 0;
		border-bottom: 1px solid var(--line-strong);
		border-radius: var(--radius-none);
		background: transparent;
		color: var(--text);
		font: inherit;
		font-size: var(--type-field-size);
		font-weight: var(--type-field-weight);
		font-variant-numeric: tabular-nums;
		text-align: end;
	}
	.price input:focus {
		outline: none;
		border-bottom: var(--border-field-focus);
		margin-bottom: -1px;
	}
	.price.invalid input:not(:focus) {
		border-bottom: 2px solid var(--error);
		margin-bottom: -1px;
	}
	@media (forced-colors: active) {
		.price input:focus {
			outline: 2px solid Highlight;
		}
	}
	.read-only {
		font-size: var(--type-body-sm-size);
		font-weight: var(--type-body-sm-weight);
	}
	.read-only-label {
		display: block;
		color: var(--muted);
	}
	.field {
		display: flex;
		flex-direction: column;
	}
	label {
		margin-bottom: var(--space-2);
		font-size: var(--type-field-label-size);
		font-weight: var(--type-field-label-weight);
		line-height: var(--type-field-label-leading);
		color: var(--muted);
	}
	textarea {
		min-height: 132px;
		padding: var(--space-2) 0;
		border: 0;
		border-bottom: 1px solid var(--line-strong);
		border-radius: var(--radius-none);
		background: transparent;
		color: var(--text);
		font: inherit;
		font-size: var(--type-field-size);
		font-weight: var(--type-field-weight);
		line-height: 1.5;
		resize: vertical;
	}
	textarea:focus {
		outline: none;
		border-bottom: var(--border-field-focus);
		margin-bottom: -1px;
	}
	.invalid textarea {
		border-bottom: 2px solid var(--error);
		margin-bottom: -1px;
	}
	.invalid textarea:focus {
		border-bottom: var(--border-field-focus);
	}
	.error {
		display: flex;
		align-items: flex-start;
		gap: var(--space-1);
		margin-top: var(--space-2);
		font-size: var(--type-field-error-size);
		font-weight: var(--type-field-error-weight);
		line-height: var(--type-field-error-leading);
		color: var(--error);
	}
	.note {
		font-size: var(--type-note-size);
		font-weight: var(--type-note-weight);
		line-height: var(--type-note-leading);
		color: var(--muted);
	}
	.flag {
		padding-left: var(--space-3);
		border-left: 2px solid var(--text);
		font-size: var(--type-body-sm-size);
		font-weight: var(--type-body-sm-weight);
	}
	.flag ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.old-code h3 {
		margin-bottom: var(--space-2);
		font-size: inherit;
		font-weight: 600;
	}
	.old-code ul + p {
		margin-top: var(--space-2);
	}
	.flag a {
		display: inline-flex;
		align-items: center;
		min-height: var(--target-min);
		text-underline-offset: 4px;
		text-decoration-thickness: 1px;
	}
	.card :global(.inline-message) {
		width: 100%;
	}
	.secondary {
		min-height: var(--target-min);
		padding: 0 18px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius);
		background: transparent;
		color: var(--text);
		font-size: var(--type-button-size);
		font-weight: var(--type-button-weight);
		letter-spacing: var(--type-button-tracking);
		cursor: pointer;
	}
	.secondary[aria-disabled='true'] {
		cursor: progress;
	}
	@media (forced-colors: active) {
		textarea:focus {
			outline: 2px solid Highlight;
		}
	}
</style>
