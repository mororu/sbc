<!--
	Footer (UX-DR43): muted links, stacked on phones, each 44 px high. "So funktioniert's", privacy and
	imprint are the website's pages (src/lib/content/website.ts). The admin contact comes last, as
	a mailto: link with the address as its text (screen readers hear "Kontakt: " first); with no
	address set there is no contact link.
-->
<script lang="ts">
	import { WEBSITE } from '#lib/content/website.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { contact = null }: { contact?: { address: string; href: string } | null } = $props();
</script>

<footer class="app-footer">
	<ul>
		<!-- eslint-disable svelte/no-navigation-without-resolve -- the website's pages and a mailto: link, not pages of the app -->
		<li><a href={WEBSITE.info}>{m.footer_info()}</a></li>
		<li><a href={WEBSITE.privacy}>{m.footer_privacy()}</a></li>
		<li><a href={WEBSITE.imprint}>{m.footer_imprint()}</a></li>
		{#if contact}
			<li>
				<a class="contact" href={contact.href}
					><span class="visually-hidden">{`${m.footer_contact_label()} `}</span>{contact.address}</a
				>
			</li>
		{/if}
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	</ul>
</footer>

<style>
	.app-footer {
		margin-top: var(--space-7);
		padding: var(--space-4) var(--gutter) var(--space-6);
		border-top: 1px solid var(--line);
	}
	ul {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	a {
		display: inline-flex;
		align-items: center;
		min-height: var(--target-min);
		color: var(--muted);
		font-size: var(--type-body-sm-size);
		font-weight: var(--type-body-sm-weight);
	}
	.contact {
		overflow-wrap: anywhere;
	}
	@media (min-width: 600px) {
		ul {
			flex-direction: row;
			flex-wrap: wrap;
			gap: var(--space-6);
		}
	}
</style>
