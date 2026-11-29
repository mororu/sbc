---
title: 'Story 5.6: Launch groundwork: documents, test fixtures and browser tests (retro P8)'
type: 'chore'
created: '2026-11-28'
status: 'done'
baseline_commit: '364aba07e2d57044c0acf6c3bb18d2e6e00ef474'
review_loop_iteration: 0
context:
  - '{project-root}/_bmad-output/planning-artifacts/epics.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The spine and epics lag behind the app (S1, S2, S4–S6), the drafted copy is spread over 18 README sections (S3), test helpers are copied into some 30 files and the dev fixtures ignore `DEV_NOW` (A10), and nothing tests the key flows in a real browser (P3).

**Approach:** One story, one branch, three commits: fixtures, then browser tests, then documents. No app behavior changes.

## Boundaries & Constraints

**Always:**
- **Fixtures (A10):** `db:fixtures` takes "now" from `DEV_NOW` when set. Bookings are made before their start and before now, one minute apart; the fixture day offers at least one free hot start time. A shared test module replaces the copied booking/block inserts, settings literals and env mocks where they mean the same. No expectation changes; at least 1843 tests stay.
- **Browser tests (P3):** `npm run test:browser` builds into its own folder and runs the app with a temporary database, `DEV_NOW` and the mail sink, on a free local port. Chromium only, at 360 px and at 1280 px. `npm test` does not run them.
- **Build:** only an explicit browser-test mode may change `kit.paths.origin`; a normal build keeps `https://sauna-luegisee.ch` (a test proves it).
- **Documents:** each listed point is brought in line with the code or recorded as an accepted deviation with its source. Every drafted string ends up once, in the epics' "Copy not yet in the UX catalogue", with key, DE and EN; the README links there.
- The admin password of the browser tests is generated per run and never stored in the repo.

**Ask First:** the dev dependency `@playwright/test`; any browser download; any point where the code, not the document, looks wrong; any change to app code beyond the build mode.

**Never:** C6, C7, B4–B7; D2 and D3; changing wording of copy; CI setup.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Fixture now | `DEV_NOW=2027-01-12T09:00:00Z`, day 2027-01-12 | `created_at` < `DEV_NOW`; a free hot time is offered at that now | N/A |
| Fixture, no `DEV_NOW` | unset, past or future day | `created_at` before now and before each start | N/A |
| Fixture, bad `DEV_NOW` | `DEV_NOW=x` | nothing inserted | clear message, exit 1 |
| Normal build | `vite build` | origin is the production one | N/A |
| Guest books | DE and EN, 360 px | confirmation with the notice; mail in the sink | N/A |
| Stale offer | the time is taken meanwhile | the conflict message, focused | N/A |
| Admin deletes | impact dialog | focus on Abbrechen; Esc cancels and returns focus; confirm removes the booking | N/A |
| Admin calls | "Angerufen" | entry gone, focus on the next heading, count drops | N/A |
| Port or build fails | any | the run fails with the server log, temp data removed | exit ≠ 0 |

</frozen-after-approval>

## Code Map

- `scripts/dev-fixtures.ts` -- `madeAt` uses `Temporal.Now`; 17:00 and the following hot pair fill every hot time. Parsing as in `env-parse.ts` `parseDevNow`.
- Inserts: `commands/*.test.ts`, `db/queries/*.test.ts`, `server/*-view.test.ts`, `routes/admin/*.test.ts`. Env mocks: 10 files with `vi.mock(…env.ts)`. `db.test.ts` and `(guest)/booked/server.test.ts` test raw rows: leave them.
- `vite.config.ts` -- `paths.origin` for `command === 'build'`; `adapter()` output; tests in `scripts/vite-config.test.ts`.
- `admin-auth.ts` `ADMIN_COOKIE_OPTIONS` -- `secure: true`; Chromium accepts it on `http://localhost`.
- `env-parse.ts` -- `DEV_NOW` and the sink need `NODE_ENV` other than `production`.
- `scripts/set-admin-password.ts` -- reads one line from stdin.
- Google Chrome is installed on the dev machine, so `channel: 'chrome'` needs no browser download.
- Reconciliation lists: Epic 1 retro "To reconcile (S1–S3)" and the architecture delta; Epic 2 retro "To reconcile (S4)" and "Spec hygiene"; Epic 3 retro "To reconcile (S5)"; Epic 4 retro, aggregate views (S6). Targets: `ARCHITECTURE-SPINE.md`, `epics.md` (copy list from L356).

## Tasks & Acceptance

**Execution:**
- [x] `scripts/dev-fixtures.ts` (+ test) -- follow `DEV_NOW`, free hot time -- A10.
- [x] `src/lib/server/test/*` (new, test-only) and the test files -- shared database, booking, block, settings and env fixtures -- A10.
- [x] `vite.config.ts`, `package.json`, `browser/*` (new) -- browser-test mode, script, three flows -- P3.
- [x] `ARCHITECTURE-SPINE.md`, `epics.md`, specs 2.1, 2.2 and 2.4 -- S1, S2, S4–S6.
- [x] `README.md`, `epics.md` -- one copy list -- S3; how to run the browser tests; Story 5.5 names them.
- [x] `sprint-status.yaml` -- item statuses follow the evidence, `done` only after the merge.

**Acceptance Criteria:**
- Given the branch, when `npm test`, `check`, `lint`, `build` and `test:browser` run, then all are clean and every matrix row has a test.
- Given a deliberate break of each browser flow, when `test:browser` runs, then that flow's test fails.
- Given the reconciliation lists, when the pass is done, then each point has an outcome in the Spec Change Log.

## Spec Change Log

**2026-11-28, implementation (no loopback).** Approved from "Ask First": `@playwright/test` (exact version), with `channel: 'chrome'` and no browser download. Nothing else on that list was done. Each point below was checked against the code before editing. "Aligned" means the document was brought in line with the code.

*Reconciliation, S1 (spine)*

| Point | Outcome |
| --- | --- |
| View-model modules, `clock`, `ids`, `/lang` in the layer table (Epic 1) | Aligned: layer table, diagram and source tree, from an import scan of `src/`. The table says which rows lint enforces |
| Mail and `db/queries` import more than the table allows (Epic 2 delta) | Aligned: both import the domain; mail no longer reaches `db/queries` (it uses `notice-text.ts`). The missing lint rule is B4, not in this story |
| Admin view models, `*-action.ts`, `*-outcome.ts` (Epic 3 delta) | Aligned (layer table); the missing lint rule is C6, not in this story |
| Rules computed outside the core (Epics 1–3 deltas) | Keybox cutoff already in the domain (A7). The rest is named under the layer table and stays with B5 and C7 |
| Conflict as a 303 redirect | Aligned: "Form action errors" |
| Collapse at `>=` (AD-24) | Aligned (user decision, spec 1.6) |
| Admin contact in the confirmation data (AD-26) | Aligned |
| Result codes beyond the convention, HTTP mapping (Epic 3 divergence) | Aligned: "Command results" and a new row "HTTP status per result" (see S5) |

*S2 (epics)*

| Point | Outcome |
| --- | --- |
| Merged taken rows | Aligned: UX-DR15 and Story 1.4 |
| The 303 conflict | Aligned: Story 1.7 |
| Confirmation fields | Aligned: Story 1.8 and the public-data requirement |
| `kit.paths.origin` wording (1.1) | Aligned: Story 1.1 (builds only), and AD-17, which named `svelte.config.js`. Spec 1.1 already says it outside its frozen block, which was left |

*S3 (copy)*

| Point | Outcome |
| --- | --- |
| Drafted strings of 18 README sections | Moved: 223 keys, once each, with DE and EN taken from `messages/`; the README links there. Checked by script: every key exists, none twice |
| Strings drafted but in no README list | Added: `cold_notice_short` (singular), `booked_heading`, `booked_changed`, the Story 2.1 email lines (8 keys), `settings_season_start_past`, and (review) the EN of `admin_group_today` and `admin_group_tomorrow` |
| README rows that are catalogue copy | 8 keys dropped and named in the notes there |
| README text behind the code | `privacy_tracking_body` lacked its Story 1.10 sentence in one of two rows; now one row, from the code |
| Needed-strings table (#1–#36) | Kept with its numbers (stories cite them), now pointing to keys; #37 and #38 are not built yet and keep their texts |
| App wording that differs from EXPERIENCE.md | Recorded, not changed: `mail_notice_may_change`, `mail_heat_now_cold`, `mail_heat_later_earliest` (Note column, deferred work) |

*S4 (Epic 2)*

| Point | Outcome |
| --- | --- |
| "2.2–2.3 add no snapshot migration" | Aligned: Story 2.1 criterion; 2.3 added `snapshot_last_told` (0006) |
| Stale claims released on every tick | Aligned: AD-23, Story 2.1, the outbox requirement, spec 2.1. A code comment still says "boot" (deferred work) |
| Heartbeat only after a successful drain | Aligned: AD-5, the worker requirement, Story 2.1; `failing_since` added |
| Held keybox row logged once | Aligned: AD-23, Story 2.2 and spec 2.2's notes; spec 2.2's frozen matrix row stays, with a change-log entry there |
| Spec 2.2 contradicts itself (blanked instructions) | Fixed: the row goes back to `pending`; the review order was right |
| AD-23 diagram lacks `in_flight → cancelled` and `in_flight → pending` | Aligned, with their causes; `transient_failure → pending` (held) was missing too |
| AD-21 keybox clamp | Aligned: AD-21 and Story 2.4 |
| "Core unit tests for each AD-23 transition" | Accepted deviation: tested on a temporary database in `commands/outbox.test.ts`; AD-19 and Story 2.2 say so (source: Epic 2 retro) |
| Spec hygiene: boxes of 2.1 and 2.4 | Ticked; the work is in the code |
| Spec hygiene: 2.4 cites `worker/index.ts:616` | Fixed: names `sendClaimedRow` |
| Snapshots re-frozen at every claim (Epic 2 retro F6, "reconcile the AD-23 wording") | Accepted deviation: AD-23 says the row records the last attempt only, and names what is read at send time. Missed in the first pass |

*S5 (Epic 3)*

| Point | Outcome |
| --- | --- |
| AD-3 "never `conflict`" (A8) | Aligned (spec 3.3) |
| AD-20 blank email | Aligned: AD-20, the data-model requirement, Stories 3.1 and 3.4 |
| AD-21 (b) `warning_overdue` | Aligned: AD-21, Stories 2.4 and 3.6 |
| Result codes `rate_limited` and `field` | Aligned: "Command results" |
| HTTP mapping per code | Accepted deviation: no epic-wide rule; the as-built mapping is recorded (source: Epic 3 retro) |
| Admin view-model layer | Aligned (S1) |
| Spine header date | Aligned |

*S6 (Epic 4)*

| Point | Outcome |
| --- | --- |
| AD-12: `start_kind`, null guest key, JSON clock-time columns | Aligned: AD-12 and the analytics requirement |
| AD-5: job failure and the heartbeat, jobs after a failed drain | Aligned: AD-5 and the worker requirement |
| AD-25: calendar days | Aligned as built (spec 4.2), also in Story 4.2. The retro's question whether this reading is intended is still the user's to answer |
| `secure_delete` | Aligned: AD-25 and the purge requirement |

**2026-11-28, review patches (no loopback).**

- **Tests:** the no-leak check in `book-view.test.ts` looked for ids that had become random; it has its fixed ids again, proven by leaking them. No other changed test depended on an old id or value. The output folder per build mode is tested, `test:browser` removes the old build first, the fixture script's `.env`, notices, operating hours and "no hot time" note are tested. Fixture set-up and close leave no temp folder, `SEED_SEASONS` is frozen, the import guard covers scripts and `.js`.
- **Browser tests:** foreign requests are blocked for the whole context as well as reported; `localhost` is pinned to 127.0.0.1 (another server on `::1` with the same port was reached before); mail is checked once complete; process start errors and timeouts are reported.
- **Documents:** the epics' requirement lines for the command layer, call list and worker, the retrying keybox row in Stories 2.3, 3.3, 3.5 and 3.7, the HTTP status row, AD-1's lint claim, layer-table gaps, AD-23 (F6). Calendar days are marked "as built; confirmation by Manuel open". The re-sweep of all message keys compared whole texts with EXPERIENCE.md instead of fragments; it found the two EN group labels.
- **Deferred:** 20 unit tests that need a local `.env`.

*Not on the lists.* AD-6 and the debounce requirement now also name the retrying keybox row (Story 2.5), because the AD-23 change depends on it. AD-11 (`sessionStorage`) went to deferred work.

*Fixtures (A10).* The lone cold start moved from 20:00 to 14:00, so the evening after the hot pair stays free. `snapshot-analytics.test.ts` and `clock.test.ts` keep their env mocks, which mean something else; `(guest)/booked/server.test.ts` keeps its raw rows and only shares the env mock; `calendar.test.ts` keeps the settings literal that is its expectation. `db.test.ts`, `set-admin-password.test.ts` and the domain tests' in-memory `booking()` builders are unchanged.

*Browser tests (P3).* Each test runs its own server on port 0 rather than one for the run, so tests cannot disturb each other. adapter-node takes the scheme from a header without a fixed origin, so the tests send `x-forwarded-proto: http` (`PROTOCOL_HEADER`). Each flow was broken on purpose and its test failed; the first version of the focus-return check did not fail (the browser itself returns the focus before the page's handler runs), so it now waits for the dialog's close handler.

## Design Notes

**Why its own build mode:** the production origin makes SvelteKit's CSRF check reject forms posted from localhost. Mode `browser` omits it and writes to `build-browser/`, so a test build can never be deployed by mistake.

**Why not the dev server:** the criteria ask for the built app; hydration and bundling differ in dev.

## Verification

**Commands:**
- `npm test`, `npm run check`, `npm run lint`, `npm run build`, `npm run test:browser` -- expected: all clean.

## Suggested Review Order

**Browser tests (P3)**

- Entry point: only this mode drops the production origin and changes the folder.
  [`vite.config.ts:8`](../../vite.config.ts#L8)

- Each test gets its own server, database, sink and password.
  [`app.ts:95`](../../browser/app.ts#L95)

- Requests to other hosts are blocked and fail the test.
  [`test.ts:21`](../../browser/test.ts#L21)

- A guest books in DE and EN.
  [`guest.spec.ts:39`](../../browser/guest.spec.ts#L39)

- Delete dialog and call list, with focus.
  [`admin.spec.ts:6`](../../browser/admin.spec.ts#L6)

- Origin and folder per mode are pinned.
  [`vite-config.test.ts:46`](../../scripts/vite-config.test.ts#L46)

**Fixtures (A10)**

- "Now" follows `DEV_NOW`, parsed by the app.
  [`dev-fixtures.ts:29`](../../scripts/dev-fixtures.ts#L29)

- One booking insert for the tests.
  [`rows.ts:30`](../../src/lib/server/test/rows.ts#L30)

**Documents (S1–S6)**

- Layer table and what lint does not enforce.
  [`ARCHITECTURE-SPINE.md:93`](../../_bmad-output/planning-artifacts/architecture/architecture-sauna-booking-2026-11-08/ARCHITECTURE-SPINE.md#L93)

- One copy list, with keys.
  [`epics.md:356`](../../_bmad-output/planning-artifacts/epics.md#L356)
