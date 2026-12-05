---
title: 'Story 5.5: Launch readiness check'
type: 'feature'
created: '2026-12-04'
status: 'in-review'
baseline_commit: 'a5d7f58f74f2dad8f92c4a7a73bf03871561e5dc'
review_loop_iteration: 0
context:
  - '{project-root}/_bmad-output/planning-artifacts/epics.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Nothing stops the site from opening with an empty keybox code, a `[Code]` left in the instructions, a placeholder contact address or `[PLATZHALTER]` texts; and a background job that keeps failing shows only in the log.

**Approach:** One pure readiness function with a CLI and an admin-home message, a confirmation stamp for seeded hours and seasons, and per-job failure tracking with a warning (retro D3).

## Boundaries & Constraints

**Always:**
- **Readiness** (`src/lib/server/readiness.ts`, rules pure in `src/lib/domain`): one item per open point of the story's list: keybox code; instructions DE/EN empty or with any `[…]` left (reported as "Platzhalter", never the text around it); admin contact empty or `platzhalter@sauna-luegisee.ch`; `placeholderSlots()` of `/info`, `/privacy`, `/imprint`; seeded season (9 Jan – 30 Apr 2027) not confirmed; seeded hours 10:00–22:00 not confirmed; no admin password hash; in production `GUEST_KEY_SECRET` missing or dev-only, any `SMTP_*`/`MAIL_FROM` missing. Items carry a code and a target (settings card id, or what to change), never a value.
- **Migration `0011`:** nullable `setting.hours_confirmed_at`, `season.confirmed_at`, and table `job_health` (`job` primary key `analytics`|`purge`, nullable `failing_since` instant). Seed rows stay NULL. The hours and season saves (3.7, 3.8) set the stamp on every save, unchanged or not; "Nächste Saison anlegen" is confirmed at creation.
- **CLI:** `npm run readiness` prints one line per item and exits 1, or "ready" and exits 0; runs in the container like `set-admin-password`.
- **Admin home:** an error inline message at the top lists the items with links to the settings card (`/admin/settings#…`), or names the env value or operator text; gone when clean. Copy per the epics' list (#37), drafted in DE/EN and added to the copy list.
- **Job failures (D3):** after each job the worker writes `failing_since` (set if null on failure, cleared on success) in its own transaction; a write error is logged and the tick goes on. `jobHealth(failingSince, now)` is pure, failing from 15 minutes (tested at 14:59 and 15:00). The admin home shows one message per failing job beside the worker warning, with the time and its meaning; no error text, no guest data.
- **Launch steps:** the deploy notes require `npm run test:browser` on the deployed commit and `npm run readiness` exit 0 on the VPS before opening, with a dated table.

**Ask First:** new copy beyond list #37; changes to the seed or other migrations.

**Never:** values of secrets, the keybox code or the password in any item, log or page; a readiness item that blocks the app from starting.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Fresh install | seed only | items: code, instructions, contact, texts, season, hours, password | exit 1 |
| Instructions with `[Code]` | DE filled, EN `… [Code] …` | one EN placeholder item, no text | N/A |
| Hours saved unchanged | 10–22 saved | hours item gone | N/A |
| New season | "Nächste Saison anlegen" | confirmed | N/A |
| Production env | dev secret / SMTP missing | env items, no values | N/A |
| All set | everything filled | "ready", exit 0, no admin message | N/A |
| Snapshot fails 15 min | analytics failing since 14:45, now 15:00 | snapshot warning with time | N/A |
| Next success | job succeeds | warning gone | N/A |
| job_health write fails | DB error | logged, tick continues | N/A |

</frozen-after-approval>

## Code Map

- `src/lib/content/pages.ts:98` `placeholderSlots()`, `PLACEHOLDER_MARKER`.
- `src/lib/server/commands/change-settings.ts:102,128` -- hours and season saves; `db/queries/setting.ts` for settings reads.
- `src/lib/server/worker/index.ts` `runJobs` -- snapshot then purge; `domain/worker-health.ts` as the pattern for `jobHealth`.
- `src/lib/server/admin-view.ts:57-61` -- worker warning; admin home route and component.
- `src/lib/server/env-parse.ts` -- production rules, `DEV_SECRET_PREFIX`.
- Migrations up to `0010_analytics.sql`; `db.test.ts` migration tests.
- Stories 5.3 and 5.4 are on other branches; this story touches none of their files except possibly `package.json` scripts and `deploy/README.md`.

## Tasks & Acceptance

**Execution:**
- [x] Migration `0011` (+ db test), schema.
- [x] Domain rules (+ tests), `readiness.ts`, CLI, `package.json`.
- [x] Settings commands stamp confirmations (+ tests).
- [x] Worker job health, `jobHealth` (+ tests).
- [x] Admin home messages (+ render and browser tests), copy.
- [x] Deploy notes, README, epics.

**Acceptance Criteria:**
- Given `npm test`, `check`, `lint`, `build`, `test:browser` and `deploy:check`, when they run, then all are clean and every matrix row has a test.

## Spec Change Log

- **2026-12-05, review 1** (no leak, no false "ready"): an ended seeded season is no item (it can no longer be saved); `envGaps` also names what `parseEnv` refuses in production (secret under 32 characters, invalid `SMTP_PORT`, `DEV_NOW` set); the CLI reports a `DATABASE_PATH` with no database without creating one, and a read failure as a fixed line with the error code; the admin home shows production env gaps and survives a failing readiness lookup (logged, message left out); any square bracket in the instructions is a placeholder; the opening step takes the commit from the running image's label; the readiness list is named by the message's first line and has no live role. `deploy:check` runs `npm run readiness` in the image (after the merge of 5.3 and 5.4). New copy: `admin_ready_env_invalid`, `admin_ready_env_not_allowed` (within list #37).

## Design Notes

**Why a `job_health` table:** the heartbeat row is about mail and the worker; a separate row per job keeps "neither touches the heartbeat or the other job" true by construction.

## Verification

- `npm test`, `npm run check`, `npm run lint`, `npm run build`, `npm run test:browser`, `npm run deploy:check`.

## Suggested Review Order

**Readiness**

- Entry point: the pure list of open points, never a value.
  [`readiness.ts:68`](../../src/lib/domain/readiness.ts#L68)

- Loads settings, texts and env gaps for the CLI and the admin home.
  [`readiness.ts:18`](../../src/lib/server/readiness.ts#L18)

- The CLI: one line per item, exit 1, or ready.
  [`readiness-run.ts:1`](../../scripts/readiness-run.ts#L1)

- Saving hours or a season confirms it.
  [`change-settings.ts:117`](../../src/lib/server/commands/change-settings.ts#L117)

**Failing jobs (D3)**

- Failing from 15 minutes.
  [`job-health.ts:10`](../../src/lib/domain/job-health.ts#L10)

- Each job outcome written in its own transaction, the first failure kept.
  [`job-health.ts:1`](../../src/lib/server/commands/job-health.ts#L1)

**Operator**

- Opening to guests: browser tests and readiness, dated.
  [`README.md:330`](../../deploy/README.md#L330)
