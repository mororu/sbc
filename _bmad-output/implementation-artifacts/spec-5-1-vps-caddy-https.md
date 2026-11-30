---
title: 'Story 5.1: The app runs on the VPS behind Caddy with HTTPS'
type: 'feature'
created: '2026-11-29'
status: 'in-review'
baseline_commit: '57f99ce63c5fb2d516c24bdd1c8ea60a308d1a4d'
review_loop_iteration: 0
context:
  - '{project-root}/_bmad-output/planning-artifacts/epics.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The app has no image, no compose file and no deploy notes; it must run on the VPS that already serves the website.

**Approach:** Build and test everything that needs no server (image, compose, deploy notes, a local run behind Caddy). The operator does the deploy by the notes; the server criteria are checked there.

## Boundaries & Constraints

**Always:**
- **Image:** multi-stage on `node:26.13.0-alpine3.24`; `npm ci` from the lockfile in the build stage, production dependencies only in the final one; `NODE_ENV=production`, non-root, port 3000, data directory owned by the app user. Build tools never reach the final stage. It holds what the app and `set-admin-password` need: `build/`, `src/` (with migrations), `scripts/`, `package.json`.
- **No secrets in image or git:** `.dockerignore` excludes `.env*`, `data`, `_bmad*`, `.git`, `node_modules`, `build*`, `browser`.
- **Compose:** `app` (no `ports:`, named volume, pinned memory limit, restart policy, `DATABASE_PATH=/data/app.sqlite`, `ADDRESS_HEADER=x-forwarded-for`, `XFF_DEPTH=1`, no `ORIGIN`) and `caddy` (`caddy:2.11.9-alpine`, 80 and 443, directories `/opt/sauna-luegisee/deploy` and `site` read-only, `ACME_EMAIL`, persistent volumes).
- **Secrets (decided 2026-11-29):** `/opt/sauna-booking/.env`, owner root, mode 600, read by compose. `app` gets its seven named variables only, `caddy` gets `ACME_EMAIL` only. An example file lists the names without values and says how to quote `$`.
- **Shutdown:** on SIGTERM the worker stops, the database closes after its WAL checkpoint, and the process ends within compose's grace period.
- **Deploy notes** in `deploy/README.md`: folders, DNS, swap, firewall, first deploy, stopping `sauna-website`, updates, rollback, password, what to check on the server, and the dated results.
- **Order:** production refuses to start without all `SMTP_*` values, so the notes name Story 5.2 as a precondition of the first start.

**Ask First:** changes to the website's `deploy/` files; a Node, Alpine or Caddy tag that does not exist or does not work; more memory than the VPS can spare; anything run against the VPS.

**Never:** SSH to the server, entering credentials, DNS changes; backups (5.3), CSP, log rotation and patching (5.4), readiness (5.5).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Image build | clean checkout, linux/amd64 and arm64 | builds; runs as non-root; no build tools, no `.env` | N/A |
| Missing variable | one of seven unset or blank | exits at start, log names it | restart policy does not hide it |
| Dev secret | `GUEST_KEY_SECRET=dev-only-…` | refuses to start | same |
| Fresh volume | first start | migrates, serves `/` | N/A |
| Restart | new image, same volume | pending migrations run, data kept | N/A |
| SIGTERM | `docker compose stop` | exits in time, no WAL left to replay | hard stop loses nothing |
| Password | fresh; again; `--reset` | stored; refused; replaced | N/A |
| Rate limit | 5 wrong passwords via Caddy from address A | A is limited, B is not | spoofed `X-Forwarded-For` from outside is ignored |
| HTTP | port 80 on `buchen` | redirect to HTTPS | N/A |
| Logs | booking, sign-in, errors | no contact data, codes or access log | N/A |

</frozen-after-approval>

## Code Map

- `better-sqlite3` (Node-API) and `argon2` ship musl prebuilds for x64 and arm64. Their install scripts would still run node-gyp (Python, compiler, a download), so the image installs with `npm ci --ignore-scripts` and loads both modules in the build.
- `scripts/set-admin-password.ts` pulls 45 `src` files and no Paraglide output; `migrate.ts` needs `src/lib/server/db/migrations` relative to the working directory.
- `build/server/adapter-index.js` -- `SHUTDOWN_TIMEOUT` (30 s), event `sveltekit:shutdown`. `worker/index.ts` `stopWorker`; `db/index.ts` `getDb`. Deferred work: close SQLite on SIGTERM (Story 1.1).
- `adapter-node-handler.js` -- throws when `ADDRESS_HEADER` is set but absent: a direct request (health check) must not hit the sign-in path.
- `env-parse.ts` -- the seven variables, secret length and dev-prefix check.
- Website: `../Sauna-Luegisee/deploy/{Caddyfile,README.md}` -- one Caddy, `buchen` block with `reverse_proxy app:3000`. Its own compose files are only documentation here.

## Tasks & Acceptance

**Execution:**
- [x] `Dockerfile`, `.dockerignore`, `docker-compose.yml`, `.env.production.example`.
- [x] `src/hooks.server.ts`, `worker/index.ts`, `db/index.ts` (+ tests) -- clean shutdown.
- [x] `deploy/README.md`, `README.md` -- notes.
- [x] `scripts/deploy-check.*` -- local run: compose with a test Caddyfile (internal TLS, no real certificates) covering the matrix.
- [x] `epics.md`, spine -- secrets decision, SMTP precondition.

**Acceptance Criteria:**
- Given Docker on the dev machine, when the local check runs, then every matrix row passes; rows that need the VPS are listed in the deploy notes as server checks.
- Given `npm test`, `check`, `lint`, `build` and `test:browser`, when they run, then all are clean.
- Given the server criteria of Story 5.1, when the operator has deployed, then each has a dated result in the notes; until then the story stays in review.

## Spec Change Log

- 2026-11-30, review of the implementation (frozen block unchanged):
  - Code Map corrected: `better-sqlite3` does have musl prebuilds; no compiler is installed, not even in the build stage.
  - Deploy notes rewritten for an operator who pastes them block by block: guarded `.env`, swap, copy, restore and remove blocks, a rollback tied to the commit that runs (image label), the checks before Caddy starts, HSTS, Compose 5.7.0, the public repository (decided 2026-11-30). The local check runs the copy, restore and remove blocks; the `git`, `apt`, swap, firewall and `.env` blocks have never run on a server.
  - Shutdown: the worker stops at the signal, a rejected stop or a busy checkpoint is logged and exits 1, and a test checks the time budget against compose.
  - Image: modes independent of the checkout's umask, `.env*` excluded at any depth, the commit as a label.
  - Local check: interruptible, reports what it leaves behind, scans the logs at every stage, names its limits in its last line.
  - Ticked: the notes exist. Not done: every server check in them. Open: Caddy's error log while the app is away.

## Design Notes

**Why explicit variables:** `env_file` would hand every value in `.env`, including `ACME_EMAIL`, to the app.

**Why the memory limit is measured:** a limit below the real need kills the app; above, it endangers the build. The local check records peak memory with argon2 running.

## Verification

- `npm test`, `npm run check`, `npm run lint`, `npm run build`, `npm run test:browser`, the local deploy check.

## Suggested Review Order

**Production setup**

- Entry point: what each service gets, and no published app port.
  [`docker-compose.yml:7`](../../docker-compose.yml#L7)

- Two stages; native modules must load or the build fails.
  [`Dockerfile:2`](../../Dockerfile#L2)

- No secret or local file reaches the image.
  [`.dockerignore:2`](../../.dockerignore#L2)

**Operator**

- First deploy; to be run on the server.
  [`README.md:144`](../../deploy/README.md#L144)

- Rollback, also with a migration.
  [`README.md:313`](../../deploy/README.md#L313)

- What only the server can show.
  [`README.md:383`](../../deploy/README.md#L383)

**Clean stop**

- Worker stops at the signal; the database closes after the drain.
  [`hooks.server.ts:33`](../../src/hooks.server.ts#L33)

- A busy checkpoint is reported, not ignored.
  [`index.ts:50`](../../src/lib/server/db/index.ts#L50)

- One command proves most rows locally.
  [`deploy-check.ts:1`](../../scripts/deploy-check.ts#L1)
