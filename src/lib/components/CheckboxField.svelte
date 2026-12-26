<!--
	A required checkbox with its text as the label. The text may hold a link: following it does not
	tick the box. An error stands below, tied to the box with aria-describedby, not announced live.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLInputAttributes } from 'svelte/elements';
	import Icon from './Icon.svelte';

	let {
		id,
		error = null,
		checked = $bindable(false),
		children,
		...rest
	}: {
		id: string;
		error?: string | null;
		checked?: boolean;
		children: Snippet;
	} & Omit<HTMLInputAttributes, 'id' | 'type' | 'value' | 'checked' | 'children'> = $props();
</script>

<div class="field">
	<label for={id}>
		<input
			{id}
			type="checkbox"
			value="on"
			bind:checked
			aria-required="true"
			aria-invalid={error ? 'true' : undefined}
			aria-describedby={error ? `${id}-error` : undefined}
			{...rest}
		/>
		<span>{@render children()}</span>
	</label>
	{#if error}
		<p class="error" id="{id}-error"><Icon name="error" /><span>{error}</span></p>
	{/if}
</div>

<style>
	label {
		display: flex;
		align-items: flex-start;
		gap: var(--space-3);
		min-height: var(--target-min);
		padding: var(--space-2) 0;
		cursor: pointer;
	}
	input {
		flex: none;
		width: 20px;
		height: 20px;
		margin: 2px 0 0;
		accent-color: var(--text);
	}
	.error {
		display: flex;
		align-items: flex-start;
		gap: var(--space-1);
		font-size: var(--type-field-error-size);
		font-weight: var(--type-field-error-weight);
		line-height: var(--type-field-error-leading);
		color: var(--error);
	}
</style>
