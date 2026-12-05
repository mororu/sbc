// Launch readiness (Story 5.5): every setting and text still missing or left at its seed or
// placeholder, before the site opens to guests. Pure: the caller reads the settings, the seasons,
// the placeholder slots and the env gaps and passes them in.
// An item carries a code and a target (the settings card that fixes it, the env variable, the slot
// keys or the command), never a value: no keybox code, instruction text, address, secret or hash.
import { compareDates, type LocalDate } from '#lib/time/index.ts';

/** The seeded placeholder season (migration 0001). */
export const SEED_SEASON = { startDate: '2027-01-09', endDate: '2027-04-30' } as const;
/** The seeded operating hours, 10:00–22:00, as minutes after local midnight (migration 0001). */
export const SEED_HOURS = { openMinute: 600, closeMinute: 1320 } as const;
/** The seeded placeholder admin contact (migration 0003, Story 1.8). */
export const PLACEHOLDER_CONTACT = 'platzhalter@sauna-luegisee.ch';

/**
 * A gap left in drafted text: any square bracket, so `[Code]`, `[]`, a gap split across lines and an
 * unclosed `[` all count. Real instructions have no reason to hold one.
 */
const BRACKET = /[[\]]/;

export type ReadinessLocale = 'de' | 'en';

/** The settings cards that fix an item: the ids of the cards on `/admin/settings`. */
export type ReadinessCard = 'keybox' | 'instructions' | 'contact' | 'season' | 'hours';

/** A production env value the check found missing, or left at the development value. */
/**
 * A production env value the app would refuse (`parseEnv`): `missing`; `dev_value`, the
 * `.env.example` secret; `invalid`, a secret too short or a port that is no port; `not_allowed`, a
 * development-only value (`DEV_NOW`) that is set.
 */
export type EnvGap = { name: string; problem: 'missing' | 'dev_value' | 'invalid' | 'not_allowed' };

export type ReadinessTarget =
	| { kind: 'card'; card: ReadinessCard }
	| { kind: 'env'; name: string }
	| { kind: 'texts'; slots: string[] }
	| { kind: 'command'; command: 'set-admin-password' };

export type ReadinessItem =
	| { code: 'keybox_code_missing'; target: { kind: 'card'; card: 'keybox' } }
	| { code: 'instructions_missing' | 'instructions_placeholder'; locale: ReadinessLocale; target: { kind: 'card'; card: 'instructions' } }
	| { code: 'contact_missing' | 'contact_placeholder'; target: { kind: 'card'; card: 'contact' } }
	| { code: 'texts_placeholder'; target: { kind: 'texts'; slots: string[] } }
	| { code: 'season_unconfirmed'; target: { kind: 'card'; card: 'season' } }
	| { code: 'hours_unconfirmed'; target: { kind: 'card'; card: 'hours' } }
	| { code: 'password_missing'; target: { kind: 'command'; command: 'set-admin-password' } }
	| { code: 'env_missing' | 'env_dev_value' | 'env_invalid' | 'env_not_allowed'; target: { kind: 'env'; name: string } };

export type ReadinessInput = {
	keyboxCode: string | null;
	instructions: Record<ReadinessLocale, string | null>;
	adminContact: string | null;
	/** `placeholderSlots()` of `/info`, `/privacy` and `/imprint`. */
	placeholderSlots: string[];
	seasons: { startDate: string; endDate: string; confirmedAt: string | null }[];
	hours: { openMinute: number; closeMinute: number; confirmedAt: string | null };
	passwordSet: boolean;
	/** Today in Zurich: a seeded season that has ended is no longer an open point (it cannot be saved). */
	today: LocalDate;
	/** Empty outside production. */
	env: EnvGap[];
};

const blank = (value: string | null) => value === null || value.trim() === '';

/** The open items, in the story's order; empty when the site is ready. */
export function readinessItems(input: ReadinessInput): ReadinessItem[] {
	const items: ReadinessItem[] = [];
	if (blank(input.keyboxCode)) items.push({ code: 'keybox_code_missing', target: { kind: 'card', card: 'keybox' } });
	for (const locale of ['de', 'en'] as const) {
		const text = input.instructions[locale];
		const code = blank(text) ? 'instructions_missing' : BRACKET.test(text!) ? 'instructions_placeholder' : null;
		if (code) items.push({ code, locale, target: { kind: 'card', card: 'instructions' } });
	}
	const contact = input.adminContact?.trim().toLowerCase() ?? '';
	if (contact === '') items.push({ code: 'contact_missing', target: { kind: 'card', card: 'contact' } });
	else if (contact === PLACEHOLDER_CONTACT) items.push({ code: 'contact_placeholder', target: { kind: 'card', card: 'contact' } });
	if (input.placeholderSlots.length > 0) {
		items.push({ code: 'texts_placeholder', target: { kind: 'texts', slots: [...input.placeholderSlots] } });
	}
	const seedSeason = input.seasons.some(
		(s) =>
			s.confirmedAt === null &&
			s.startDate === SEED_SEASON.startDate &&
			s.endDate === SEED_SEASON.endDate &&
			compareDates(s.endDate, input.today) >= 0
	);
	if (seedSeason) items.push({ code: 'season_unconfirmed', target: { kind: 'card', card: 'season' } });
	const { openMinute, closeMinute, confirmedAt } = input.hours;
	if (confirmedAt === null && openMinute === SEED_HOURS.openMinute && closeMinute === SEED_HOURS.closeMinute) {
		items.push({ code: 'hours_unconfirmed', target: { kind: 'card', card: 'hours' } });
	}
	if (!input.passwordSet) items.push({ code: 'password_missing', target: { kind: 'command', command: 'set-admin-password' } });
	items.push(...input.env.map(envItem));
	return items;
}

/** The item for one production env gap. */
export function envItem(gap: EnvGap): ReadinessItem {
	return { code: `env_${gap.problem}`, target: { kind: 'env', name: gap.name } };
}
