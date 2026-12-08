-- Operator adjustments (2026-12): bookings no longer record a party size and may last any half hour
-- from 30 to 240 minutes (the offered ones are a setting); the setting row gains the offered
-- durations, the start-time interval, the combination lock code and the confirmation's visit
-- information, and the horizon may reach 180 days (set to 180 here). The keybox row records the lock
-- code it sent. SQLite cannot change a CHECK in place, so booking and setting are rebuilt;
-- `applyMigrations` turns foreign keys off around the migrations for that.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_booking` (
	`id` integer PRIMARY KEY NOT NULL,
	`start_at` text NOT NULL,
	`duration_min` integer NOT NULL,
	`changeover_min` integer NOT NULL,
	`created_at` text NOT NULL,
	`season_id` integer NOT NULL,
	`deleted_at` text,
	`locale` text NOT NULL,
	`name` text,
	`email` text,
	`mobile` text,
	`public_id` text NOT NULL,
	`submit_token` text NOT NULL,
	`notice_at_booking` text,
	`last_told_notice` text,
	`reply_done_at` text,
	FOREIGN KEY (`season_id`) REFERENCES `season`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "booking_duration" CHECK("__new_booking"."duration_min" BETWEEN 30 AND 240 AND "__new_booking"."duration_min" % 30 = 0),
	CONSTRAINT "booking_changeover" CHECK("__new_booking"."changeover_min" BETWEEN 0 AND 60),
	CONSTRAINT "booking_locale" CHECK("__new_booking"."locale" IN ('de', 'en')),
	CONSTRAINT "booking_instants" CHECK("__new_booking"."start_at" GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z' AND "__new_booking"."created_at" GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z' AND ("__new_booking"."deleted_at" IS NULL OR "__new_booking"."deleted_at" GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z'))
);
--> statement-breakpoint
INSERT INTO `__new_booking`("id", "start_at", "duration_min", "changeover_min", "created_at", "season_id", "deleted_at", "locale", "name", "email", "mobile", "public_id", "submit_token", "notice_at_booking", "last_told_notice", "reply_done_at") SELECT "id", "start_at", "duration_min", "changeover_min", "created_at", "season_id", "deleted_at", "locale", "name", "email", "mobile", "public_id", "submit_token", "notice_at_booking", "last_told_notice", "reply_done_at" FROM `booking`;--> statement-breakpoint
DROP TABLE `booking`;--> statement-breakpoint
ALTER TABLE `__new_booking` RENAME TO `booking`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `booking_start_at` ON `booking` (`start_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `booking_public_id` ON `booking` (`public_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `booking_submit_token` ON `booking` (`submit_token`);--> statement-breakpoint
-- Dropping the old table dropped its trigger (migration 0003): the notice at booking stays immutable.
CREATE TRIGGER `booking_notice_at_booking_immutable`
BEFORE UPDATE OF `notice_at_booking` ON `booking`
WHEN OLD.`notice_at_booking` IS NOT NULL
BEGIN
	SELECT RAISE(ABORT, 'notice_at_booking is immutable');
END;--> statement-breakpoint
CREATE TABLE `__new_setting` (
	`id` integer PRIMARY KEY NOT NULL,
	`changeover_min` integer NOT NULL,
	`preheat_min_min` integer NOT NULL,
	`preheat_max_min` integer NOT NULL,
	`horizon_days` integer NOT NULL,
	`open_minute` integer NOT NULL,
	`close_minute` integer NOT NULL,
	`admin_contact` text,
	`keybox_code` text,
	`keybox_instructions_de` text,
	`keybox_instructions_en` text,
	`admin_password_hash` text,
	`hours_confirmed_at` text,
	`durations` text DEFAULT '60,120,180' NOT NULL,
	`slot_interval_min` integer DEFAULT 60 NOT NULL,
	`lock_code` text,
	`confirmation_info_de` text,
	`confirmation_info_en` text,
	CONSTRAINT "setting_single_row" CHECK("__new_setting"."id" = 1),
	CONSTRAINT "setting_changeover" CHECK("__new_setting"."changeover_min" BETWEEN 0 AND 60),
	CONSTRAINT "setting_preheat" CHECK("__new_setting"."preheat_min_min" BETWEEN 15 AND 90 AND "__new_setting"."preheat_max_min" BETWEEN 15 AND 90 AND "__new_setting"."preheat_min_min" <= "__new_setting"."preheat_max_min"),
	CONSTRAINT "setting_horizon" CHECK("__new_setting"."horizon_days" BETWEEN 1 AND 180),
	CONSTRAINT "setting_slot_interval" CHECK("__new_setting"."slot_interval_min" BETWEEN 15 AND 240 AND "__new_setting"."slot_interval_min" % 15 = 0),
	CONSTRAINT "setting_hours" CHECK("__new_setting"."open_minute" >= 0 AND "__new_setting"."open_minute" < "__new_setting"."close_minute" AND "__new_setting"."close_minute" <= 1440)
);
--> statement-breakpoint
INSERT INTO `__new_setting`("id", "changeover_min", "preheat_min_min", "preheat_max_min", "horizon_days", "open_minute", "close_minute", "admin_contact", "keybox_code", "keybox_instructions_de", "keybox_instructions_en", "admin_password_hash", "hours_confirmed_at") SELECT "id", "changeover_min", "preheat_min_min", "preheat_max_min", "horizon_days", "open_minute", "close_minute", "admin_contact", "keybox_code", "keybox_instructions_de", "keybox_instructions_en", "admin_password_hash", "hours_confirmed_at" FROM `setting`;--> statement-breakpoint
DROP TABLE `setting`;--> statement-breakpoint
ALTER TABLE `__new_setting` RENAME TO `setting`;--> statement-breakpoint
ALTER TABLE `outbox` ADD `snapshot_lock_code` text;--> statement-breakpoint
ALTER TABLE `analytics_booking` DROP COLUMN `party_size`;;--> statement-breakpoint
UPDATE `setting` SET `horizon_days` = 180, `confirmation_info_de` = '# Standort und Anreise
Badi Sempach, Seelandstrasse 2, 6204 Sempach
Mit dem Auto: kostenpflichtige Parkplätze bei Badi und Camping.
Mit dem ÖV: Haltestelle Sempach Stadt Vogelwarte oder Sempach Stadt Seesatz.

# Mitnehmen
Zwei Badetücher (eines zum Saunieren, eines zum Abtrocknen), Bademantel, Badeschuhe, Badesachen, Getränke und eine Taschenlampe.

# Draussen
Trag ausserhalb der Sauna immer einen Bademantel, benutz das Kompotoi nur im Notfall und spiel keine Musik ab.', `confirmation_info_en` = '# Location and getting there
Badi Sempach, Seelandstrasse 2, 6204 Sempach
By car: paid parking at the lido and the campsite.
By public transport: stop Sempach Stadt Vogelwarte or Sempach Stadt Seesatz.

# What to bring
Two towels (one to sit on in the sauna, one to dry off), a bathrobe, sandals, swimwear, drinks and a torch.

# Outside
Outside the sauna, always wear a bathrobe, use the compost toilet only in an emergency and play no music.' WHERE `id` = 1;