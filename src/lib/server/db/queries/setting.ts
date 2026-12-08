// Setting read queries. Selects only the columns the caller needs.
import { asc, eq } from 'drizzle-orm';
import type { KeyboxSettings, ReadinessInput } from '#lib/domain/index.ts';
import { getDb, type Db } from '../index.ts';
import { season, setting } from '../schema.ts';

const trimmedOrNull = (value: string | null | undefined): string | null => {
	const trimmed = value?.trim();
	return trimmed ? trimmed : null;
};

/** The admin contact address shown in the guest footer, or null when none is set. */
export function getAdminContact(db: Db = getDb()): string | null {
	const row = db.select({ adminContact: setting.adminContact }).from(setting).where(eq(setting.id, 1)).get();
	return trimmedOrNull(row?.adminContact);
}

/**
 * The keybox code, the lock code and the instructions per locale, each trimmed, or null when unset or blank.
 * For the worker and the admin pages (the old-code tag, Story 3.2): the code never reaches a guest
 * page or a log line.
 */
export function getKeyboxSettings(db: Db = getDb()): KeyboxSettings {
	const row = db
		.select({
			code: setting.keyboxCode,
			lockCode: setting.lockCode,
			de: setting.keyboxInstructionsDe,
			en: setting.keyboxInstructionsEn
		})
		.from(setting)
		.where(eq(setting.id, 1))
		.get();
	return {
		code: trimmedOrNull(row?.code),
		lockCode: trimmedOrNull(row?.lockCode),
		instructions: { de: trimmedOrNull(row?.de), en: trimmedOrNull(row?.en) }
	};
}

/** The visit information of the confirmation email per locale, each trimmed, or null when unset or blank. */
export function getConfirmationInfo(db: Db = getDb()): { de: string | null; en: string | null } {
	const row = db
		.select({ de: setting.confirmationInfoDe, en: setting.confirmationInfoEn })
		.from(setting)
		.where(eq(setting.id, 1))
		.get();
	return { de: trimmedOrNull(row?.de), en: trimmedOrNull(row?.en) };
}

/**
 * What the launch readiness check (Story 5.5) reads from the database: the settings it judges and
 * every season with its confirmation. The password hash is reduced to whether one is set, here.
 */
export function getReadinessData(db: Db = getDb()): Omit<ReadinessInput, 'env' | 'today'> {
	const row = db
		.select({
			keyboxCode: setting.keyboxCode,
			lockCode: setting.lockCode,
			de: setting.keyboxInstructionsDe,
			en: setting.keyboxInstructionsEn,
			adminContact: setting.adminContact,
			openMinute: setting.openMinute,
			closeMinute: setting.closeMinute,
			hoursConfirmedAt: setting.hoursConfirmedAt,
			hash: setting.adminPasswordHash
		})
		.from(setting)
		.where(eq(setting.id, 1))
		.get();
	if (!row) throw new Error('No setting row. Did the migrations run?');
	const seasons = db
		.select({ startDate: season.startDate, endDate: season.endDate, confirmedAt: season.confirmedAt })
		.from(season)
		.orderBy(asc(season.startDate), asc(season.id))
		.all();
	return {
		keyboxCode: row.keyboxCode,
		lockCode: row.lockCode,
		instructions: { de: row.de, en: row.en },
		adminContact: row.adminContact,
		seasons,
		hours: { openMinute: row.openMinute, closeMinute: row.closeMinute, confirmedAt: row.hoursConfirmedAt },
		passwordSet: row.hash !== null && row.hash !== ''
	};
}
