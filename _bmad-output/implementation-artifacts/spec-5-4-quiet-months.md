---
title: 'Story 5.4: The server is ready for quiet months'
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

**Problem:** The app sends no Content-Security-Policy, container logs grow without limit, nothing watches the disk, and there is no written plan for patches, reboots and certificate renewal over the quiet months.

**Approach:** A strict CSP from SvelteKit with the theme script's hash, log rotation in compose, a disk check for the nightly job, and the patching and reboot plan in the deploy notes, each with a local test; the operator checks the rest on the server.

## Boundaries & Constraints

**Always:**
- **CSP via `kit.csp`** in `vite.config.ts`: `default-src 'self'`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`, `object-src 'none'`, `script-src 'self'` plus SvelteKit's nonce or hash and the **sha256 of the inline theme script**; no third-party origin, no `'unsafe-inline'` for scripts. Styles may need `'unsafe-inline'` (Svelte style attributes); say why in a comment.
- **Hash check:** a test computes the sha256 of the script in `src/app.html` and fails when it differs from the configured hash.
- **Other headers in one place:** `Strict-Transport-Security`, `X-Content-Type-Options` and `Referrer-Policy` stay in Caddy (the website's `(sicherheit)` snippet already sets them for `buchen`); the app sets none of them, and Caddy sets no CSP for `buchen`. A test asserts the app's side; the notes tell the operator to check Caddy's.
- **No CSP violations:** the browser tests fail on any `securitypolicyviolation` and on any console CSP error, on day view, booking, confirmation, admin home, impact dialog and settings, in light and dark, and the theme is applied before first paint.
- **Log rotation:** `logging` with `json-file`, `max-size: 10m`, `max-file: 3` on `app` and `caddy`; `deploy:check` asserts it.
- **Disk check:** `scripts/disk-check.sh` logs one warning line above 80 % on the volume holding Docker's data and exits 0; the nightly cron runs it after the backup (Story 5.3). The notes describe pruning old images while keeping the rollback tag.
- **Deploy notes, "Quiet months":** unattended security updates on the host with automatic reboot at night; the base-image bump before each season and on a critical advisory (where to watch, how to bump the pinned tags, test, deploy); after a reboot: services up, one worker, heartbeat within minutes, late keybox emails up to the start, certificate reused; certificate renewal check; heartbeat-warning drill on a restored copy.
- **Heartbeat drill locally:** a browser test sets `worker_heartbeat.beat_at` 10 minutes back, sees the warning on admin home, and sees it gone after the next tick.

**Ask First:** a CSP that needs `'unsafe-inline'` or `'unsafe-eval'` for scripts; changes to the website's Caddyfile; other log limits.

**Never:** running anything on the VPS; disabling a header to make a test pass.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Any page | guest or admin, DE/EN | CSP header as above | N/A |
| Theme script edited | hash not updated | test fails | N/A |
| Stored dark theme | reload | dark before first paint, no violation | N/A |
| Forms and dialogs | booking, delete, settings | work, no violation | N/A |
| Error page | 404, 500 | CSP header present | N/A |
| Logs | compose config | 10m × 3 per service | N/A |
| Disk | 79 % / 81 % | silent / one warning line, exit 0 | unreadable df → warning |
| Heartbeat | 10 min old, then a tick | warning, then none | N/A |

</frozen-after-approval>

## Code Map

- `src/app.html:11-16` -- the inline theme script; `vite.config.ts` `sveltekit({...})` holds the kit options (`paths.origin`, adapter, browser mode).
- `src/hooks.server.ts:128` -- sets only `cache-control`; no security header today.
- Website `deploy/Caddyfile` `(sicherheit)` -- HSTS, nosniff, Referrer-Policy, `-Server`; `buchen` imports it and sets no CSP. Read only.
- `docker-compose.yml`, `scripts/deploy-check.ts` -- static compose assertions.
- `browser/*.spec.ts`, `browser/test.ts` -- fixtures; `src/lib/server/admin-view.ts:59` worker warning texts.
- Story 5.3 (branch `story/5-3-backups`, not merged): its `scripts/backup.sh` calls the disk check once both are on `main`.

## Tasks & Acceptance

**Execution:**
- [x] `vite.config.ts` (+ hash test) -- CSP.
- [x] `browser/*` -- CSP violations, theme before paint, heartbeat drill.
- [x] `docker-compose.yml`, `scripts/deploy-check.ts` -- log rotation.
- [x] `scripts/disk-check.sh` (+ test) -- disk warning.
- [x] `deploy/README.md`, README, epics, spine -- quiet-months plan and server checks.

**Acceptance Criteria:**
- Given `npm test`, `check`, `lint`, `build`, `test:browser` and `deploy:check`, when they run, then all are clean and every matrix row has a check.
- Given the server checks (headers through Caddy, iOS Safari and Android Chrome, reboot, renewal), when the operator has done them, then each has a dated result; until then the story stays in review.

## Spec Change Log

- 2026-12-05, review 1 (no change to the frozen intent). Found: an error thrown in a hook got SvelteKit's built-in error page without CSP; the disk check could hang on `docker info` or `df`; the heartbeat drill could race a tick; late CSP reports were not flushed; small assets could be inlined as `data:`; the notes missed `--pull` for same-tag fixes, the replacement of the interim `buchen` block, cron's journal for Q5 and the rollback effect; `src/eslint-boundaries.test.ts` was flaky under load. Done: the outermost hook answers such errors with the policy from `src/lib/server/csp.ts` (shared with `kit.csp`); `docker info` and `df` run under a 20 s watchdog with stderr dropped; the drill starts right after a tick; reports are flushed; `build.assetsInlineLimit: 0`; the notes fixed; ESLint loads once in `beforeAll`. Avoids: an error page without CSP, a hung cron job, a flaky drill.

## Design Notes

**Why the other headers stay in Caddy:** the website's Caddyfile sets them for both sites already; setting them in the app too would make two places, which the story forbids.

## Verification

- `npm test`, `npm run check`, `npm run lint`, `npm run build`, `npm run test:browser`, `npm run deploy:check`.

## Suggested Review Order

**Content-Security-Policy**

- Entry point: the one policy, used by SvelteKit and by the hook fallback.
  [`csp.ts:1`](../../src/lib/server/csp.ts#L1)

- kit.csp with the theme script hash; no data: assets.
  [`vite.config.ts:6`](../../vite.config.ts#L6)

- Errors thrown in a hook still get the CSP.
  [`hooks.server.ts:154`](../../src/hooks.server.ts#L154)

**Operations**

- Log rotation for both services.
  [`docker-compose.yml:9`](../../docker-compose.yml#L9)

- Disk warning, bounded and quiet.
  [`disk-check.sh:1`](../../scripts/disk-check.sh#L1)

- Patching, reboot, certificate and the Q1–Q9 checks.
  [`README.md:492`](../../deploy/README.md#L492)

**Tests**

- Every page and error page, violations fail the run.
  [`csp.spec.ts:1`](../../browser/csp.spec.ts#L1)
