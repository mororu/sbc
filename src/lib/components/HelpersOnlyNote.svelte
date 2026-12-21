<!--
	The helpers-only note at the top of the calendar until public booking starts (day-view.ts decides
	when). A standing message, so no live role.
-->
<script lang="ts">
	let { text }: { text: string } = $props();
</script>

<p class="helpers-only">{text}</p>

<style>
	.helpers-only {
		margin-bottom: var(--space-5);
		padding: 10px 14px;
		border: 1.5px solid currentColor;
		border-radius: var(--radius);
		font-size: var(--type-notice-size);
		font-weight: var(--type-notice-weight);
		line-height: var(--type-notice-leading);
		color: var(--text);
	}
</style>
