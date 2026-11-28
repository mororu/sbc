---
title: 'Story 5.6: Launch groundwork: documents, test fixtures and browser tests (retro P8)'
type: 'chore'
created: '2026-11-28'
status: 'in-progress'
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
- [ ] `scripts/dev-fixtures.ts` (+ test) -- follow `DEV_NOW`, free hot time -- A10.
- [ ] `src/lib/server/test/*` (new, test-only) and the test files -- shared database, booking, block, settings and env fixtures -- A10.
- [ ] `vite.config.ts`, `package.json`, `browser/*` (new) -- browser-test mode, script, three flows -- P3.
- [ ] `ARCHITECTURE-SPINE.md`, `epics.md`, specs 2.1, 2.2 and 2.4 -- S1, S2, S4–S6.
- [ ] `README.md`, `epics.md` -- one copy list -- S3; how to run the browser tests; Story 5.5 names them.
- [ ] `sprint-status.yaml` -- item statuses follow the evidence, `done` only after the merge.

**Acceptance Criteria:**
- Given the branch, when `npm test`, `check`, `lint`, `build` and `test:browser` run, then all are clean and every matrix row has a test.
- Given a deliberate break of each browser flow, when `test:browser` runs, then that flow's test fails.
- Given the reconciliation lists, when the pass is done, then each point has an outcome in the Spec Change Log.

## Spec Change Log

## Design Notes

**Why its own build mode:** the production origin makes SvelteKit's CSRF check reject forms posted from localhost. Mode `browser` omits it and writes to `build-browser/`, so a test build can never be deployed by mistake.

**Why not the dev server:** the criteria ask for the built app; hydration and bundling differ in dev.

## Verification

**Commands:**
- `npm test`, `npm run check`, `npm run lint`, `npm run build`, `npm run test:browser` -- expected: all clean.
