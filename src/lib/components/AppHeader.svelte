<!-- App header (UX-DR8): brand left; language switch then theme switch right. -->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import logo from '#lib/assets/logo-96.png';
	import LanguageSwitch from './LanguageSwitch.svelte';
	import ThemeSwitch from './ThemeSwitch.svelte';
</script>

<header class="app-header">
	<a class="brand" href={resolve('/(guest)')}
		><img class="logo" src={logo} width="36" height="36" alt="" />{m.brand()}</a
	>
	<div class="controls">
		<LanguageSwitch />
		<ThemeSwitch />
	</div>
</header>

<style>
	.app-header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding: 14px var(--gutter) 0;
	}
	.brand {
		display: inline-flex;
		align-items: center;
		gap: var(--space-3);
		min-height: var(--target-min);
		color: var(--text);
		font-size: var(--type-brand-size);
		font-weight: var(--type-brand-weight);
		letter-spacing: var(--type-brand-tracking);
		text-transform: uppercase;
		text-decoration: none;
	}
	.logo {
		width: 36px;
		height: 36px;
		border-radius: 50%;
	}
	.controls {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: flex-end;
		gap: var(--space-2);
		margin-inline-start: auto;
	}
	/* Phones: brand and switches on one row (measured from 360 px up); at 320 px they still wrap. */
	@media (max-width: 399px) {
		.brand {
			gap: var(--space-2);
			letter-spacing: 0.08em;
		}
		.logo {
			width: 32px;
			height: 32px;
		}
	}
</style>
