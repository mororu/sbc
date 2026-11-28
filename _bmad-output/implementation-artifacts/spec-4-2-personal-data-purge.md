---
title: 'Story 4.2: Personal data is purged automatically'
type: 'feature'
created: '2026-11-28'
status: 'done'
baseline_commit: '14da6492caf8e97a4cf192cf27b3ffbb931280a9'
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The privacy statement promises that contact data is deleted 30 days after the season. Nothing deletes it yet.

**Approach:** A worker job sets name, email and mobile to NULL at max(booking day, its season's current end) + 30 days, deleted bookings included; the admin views show "gelöscht" / "deleted".

## Boundaries & Constraints

**Always:**
- The rule is pure (`purgeDate`, `isPurgeDue`), in Zurich calendar days, due from local midnight.
- One command, `purgeContacts`, one `BEGIN IMMEDIATE` transaction; nothing else on the row changes. Idempotent, catches up. Logs hold the count only.
- The worker runs it after the analytics snapshot, and also when the snapshot failed.

**Never:** No change to analytics records or outbox rows. No new admin UI beyond the placeholder.

</frozen-after-approval>

## Code Map

- `src/lib/domain/retention.ts`, `src/lib/server/commands/purge-contacts.ts`, `src/lib/server/worker/index.ts` (`runJobs`).
- `src/lib/server/admin-day-view.ts` -- `emailText`, `mobileText`, erased name; `AdminDayTable.svelte`; `messages/*.json` `admin_contact_erased`.

## Tasks & Acceptance

- [x] Core rule, command, worker job, admin placeholder, each with tests.
- [x] README section.

**Acceptance Criteria:** those of Story 4.2 in `epics.md`.

## Spec Change Log

- 2026-11-28, review patches (no loopback): `secure_delete` and a WAL truncation, because NULL alone left readable bytes in the database file; render tests for the placeholder; the single-field tests now isolate one field.

## Design Notes

- **Erased vs blank:** NULL means erased ("gelöscht"); a blank value keeps "(ohne Name)" or "–" (retro D5). Calls, replies and the home flags only show future or unpurged bookings, so they keep `displayName`.
- **Reply reminder:** its predicate needs a non-blank email, so the purge ends it with no extra write.

## Verification

- `npm test`, `npm run check`, `npm run lint`, `npm run build`.

## Suggested Review Order

- Entry point: erases three columns of every due booking.
  [`purge-contacts.ts:16`](../../src/lib/server/commands/purge-contacts.ts#L16)

- The purge date, in Zurich calendar days.
  [`retention.ts:11`](../../src/lib/domain/retention.ts#L11)

- Erased values leave the files too.
  [`index.ts:28`](../../src/lib/server/db/index.ts#L28)

- After the snapshot, even when that failed.
  [`index.ts:229`](../../src/lib/server/worker/index.ts#L229)

- "gelöscht" for NULL, a dash for blank.
  [`admin-day-view.ts:150`](../../src/lib/server/admin-day-view.ts#L150)
