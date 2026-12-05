CREATE TABLE `job_health` (
	`job` text PRIMARY KEY NOT NULL,
	`failing_since` text,
	CONSTRAINT "job_health_job" CHECK("job_health"."job" IN ('analytics', 'purge')),
	CONSTRAINT "job_health_failing_since" CHECK("job_health"."failing_since" IS NULL OR "job_health"."failing_since" GLOB '[0-9][0-9][0-9][0-9]-[01][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]Z')
);
--> statement-breakpoint
ALTER TABLE `season` ADD `confirmed_at` text;--> statement-breakpoint
ALTER TABLE `setting` ADD `hours_confirmed_at` text;