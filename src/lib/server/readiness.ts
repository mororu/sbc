// The launch readiness check (Story 5.5): every setting and text still missing or left at its seed
// or placeholder, from `readinessItems` (src/lib/domain) over the settings and seasons
// (`getReadinessData`), the content pages' `placeholderSlots()` and the production env gaps. Used by
// `npm run readiness` (scripts/readiness.ts) and the admin home. Items and lines name what to fix,
// never a value: no keybox code, instruction text, address, secret or password.
import { readinessItems, type EnvGap, type ReadinessItem } from '#lib/domain/index.ts';
import { placeholderSlots } from '#lib/content/pages.ts';
import { today, type Instant } from '#lib/time/index.ts';
import { getReadinessData } from './db/queries/index.ts';
import { readEnvGaps } from './env.ts';

export type { ReadinessItem } from '#lib/domain/index.ts';

/**
 * The open items at `now`. `env` defaults to the process env's gaps (none outside production),
 * `slots` to the content pages' `placeholderSlots()` (tests pass their own).
 */
export function loadReadiness(
	now: Instant,
	options: { db?: Parameters<typeof getReadinessData>[0]; env?: EnvGap[]; slots?: string[] } = {}
): ReadinessItem[] {
	return readinessItems({
		...getReadinessData(options.db),
		today: today(now),
		placeholderSlots: options.slots ?? placeholderSlots(),
		env: options.env ?? readEnvGaps()
	});
}

/** Where a settings card is on `/admin/settings`: its heading's id. */
export const settingsCardHref = (card: string) => `/admin/settings#settings-${card}-title`;

/** One line of `npm run readiness` (English, for the operators' shell). */
export function readinessLine(item: ReadinessItem): string {
	switch (item.code) {
		case 'keybox_code_missing':
			return `Keybox code not set: ${settingsCardHref('keybox')}`;
		case 'instructions_missing':
			return `Instructions (${item.locale.toUpperCase()}) empty: ${settingsCardHref('instructions')}`;
		case 'instructions_placeholder':
			return `Instructions (${item.locale.toUpperCase()}) still hold a placeholder: ${settingsCardHref('instructions')}`;
		case 'contact_missing':
			return `Contact address not set: ${settingsCardHref('contact')}`;
		case 'contact_placeholder':
			return `Contact address is still the placeholder: ${settingsCardHref('contact')}`;
		case 'texts_placeholder':
			return `Page texts still hold a placeholder (messages/de.json, messages/en.json): ${item.target.slots.join(', ')}`;
		case 'season_unconfirmed':
			return `Season dates are the seeded ones and not confirmed: ${settingsCardHref('season')}`;
		case 'hours_unconfirmed':
			return `Operating hours are the seeded 10:00–22:00 and not confirmed: ${settingsCardHref('hours')}`;
		case 'password_missing':
			return 'No admin password set: npm run set-admin-password';
		case 'env_missing':
			return `${item.target.name} missing from the production env`;
		case 'env_dev_value':
			return `${item.target.name} is still the development value`;
		case 'env_invalid':
			return `${item.target.name} is not valid for production`;
		case 'env_not_allowed':
			return `${item.target.name} must not be set in production`;
	}
}
