---
name: 'Lueg i See Sauna booking calendar'
type: architecture-spine
purpose: build-substrate
altitude: feature
paradigm: 'functional core, imperative shell + transactional outbox'
scope: 'Lueg i See Sauna booking calendar v1: public guest booking, guest emails, admin portal, analytics record, retention, deployment on one Infomaniak VPS'
status: final
created: '2026-11-08'
updated: '2026-11-29'
binds: [FR-1, FR-2, FR-3, FR-4, FR-5, FR-6, FR-7, FR-8, FR-9, FR-10, FR-11, FR-12, FR-13, FR-14, FR-15, FR-16, FR-17, FR-18, FR-19, FR-20, FR-21, FR-22, FR-23, FR-24, FR-25, FR-26, FR-27, FR-28, FR-29, FR-30, FR-31, NFR-1, NFR-2, NFR-3, NFR-4, NFR-5, NFR-6, NFR-7, NFR-8, NFR-9, NFR-10]
sources:
  - ../../prds/prd-sauna-booking-2026-11-08/prd.md
  - ../../ux-designs/ux-sauna-booking-2026-11-08/EXPERIENCE.md
  - ../../ux-designs/ux-sauna-booking-2026-11-08/DESIGN.md
  - ../../architecture-inputs.md
companions: []
---

# Architecture Spine — Lueg i See Sauna booking calendar

PRD Glossary terms (start time, booking, block, changeover, back to back, heat state, hot, cold start, pre-heat window, arrival time, earliest/latest arrival, notice, last-told notice, heat change, affected booking, settle delay, keybox code, keybox email, 24-hour cutoff, call list, booking horizon, season, operating hours, guest, admin) are used exactly as the PRD defines them, in code identifiers as well as prose.

## Design Paradigm

**Functional core, imperative shell + transactional outbox.** One SvelteKit (adapter-node) process on one VPS, one SQLite file, one in-process worker.

| Layer | Directory | May import |
| --- | --- | --- |
| Pure core | `src/lib/domain` | `src/lib/time` only. No DB, mail, clock, env, I/O |
| Time | `src/lib/time` | Nothing. Pure Europe/Zurich wall-clock logic |
| Shared validation | `src/lib/schemas` | Nothing. Imported by client and server |
| Commands (shell) | `src/lib/server/commands` | domain, time, schemas, db, `db/queries`, server services (`clock`, `ids`, `password`, `guest-key`; `snapshot-analytics` alone also `env.ts`) |
| Persistence | `src/lib/server/db` (`db/queries` = reads) | `env.ts`; `db/queries` also domain and time |
| View models (shell) | `src/lib/server/*-view.ts` (guest: day, book, booked; admin: admin, admin-day, reply, impact, block, call, settings) with their copy and URL helpers `notice-text.ts`, `guest-urls.ts`, `display-name.ts` | domain, time, schemas, `db/queries`, i18n, `clock`, `ids`, the client-safe `mailto.ts` and `admin-nav.ts`, each other. They build the pre-formatted data a page shows; no writes |
| Action helpers (shell) | `src/lib/server/reply-action.ts`, `call-action.ts` (form actions shared by admin pages) | commands, `db/queries`, admin view models, `clock`, `@sveltejs/kit` |
| Server services | `src/lib/server/clock.ts` (the one clock read), `ids.ts` (public ids, submit tokens), `env.ts` with `env-parse.ts`, `guest-key.ts`, `password.ts`, `admin-auth.ts` | `clock`: `env.ts` and types of time; `ids`: schemas; `admin-auth`: commands (the session lifetime); the others only Node and argon2 |
| Worker (shell) | `src/lib/server/worker` | domain, time, commands, `db/queries`, mail, `clock`, `env.ts` |
| Mail | `src/lib/server/mail` | domain, time, i18n, `notice-text.ts`, `src/lib/mailto.ts`, types of `env.ts`, SMTP transport. Never `db`, commands or a view model |
| Server hooks (shell) | `src/hooks.server.ts` (admin guard, locale, boot, shutdown) | commands, worker (start, stop), `db/migrate.ts` (boot) and `closeDb` (shutdown), the two db exceptions, `admin-auth`, i18n, SvelteKit |
| Routes (shell) | `src/routes`, including `/lang/[locale]` (sets the language cookie, returns to a same-origin path) | commands (writes), view models, action helpers, `db/queries` (reads), domain, schemas, i18n, server services, components and client helpers |
| Client helpers | `src/lib/components`, `src/lib/content`, `src/lib/*.ts` (`day-nav`, `admin-nav`, `mailto`, the `*-outcome.ts` result mappers) | schemas, i18n, each other, and **types only** from `src/lib/server`. Never time (no Temporal in the browser) |
| i18n | `messages/`, generated `src/lib/paraglide`, `src/lib/i18n` | Nothing |

Lint (`eslint.config.js`) enforces the pure core, time, schemas, the db connection and the env rows; the build guard (`scripts/client-time-guard.ts`) keeps time out of the client. The other rows are the as-built rule without a lint check; retro items B4 and C6 track adding one (mail, worker-only and admin reads). Known rules still computed outside the core (retro B5, C7): the outbox policy in `commands/outbox.ts`, `unavailableNote` in `book-view.ts`, "in season", "started" and season overlap in several places, and the pre-heat stale token.

```mermaid
flowchart TD
  routes["src/routes<br/>(pages, form actions)"]
  commands["src/lib/server/commands"]
  worker["src/lib/server/worker<br/>(outbox drain + jobs)"]
  mail["src/lib/server/mail"]
  db["src/lib/server/db"]
  queries["src/lib/server/db/queries<br/>(reads)"]
  domain["src/lib/domain<br/>(pure core)"]
  time["src/lib/time<br/>(pure)"]
  schemas["src/lib/schemas"]
  i18n["src/lib/paraglide"]
  views["src/lib/server/*-view.ts<br/>(view models, copy helpers)"]

  routes --> commands
  routes --> views
  routes --> domain
  routes --> schemas
  routes --> i18n
  routes --> queries
  views --> queries
  views --> domain
  views --> time
  views --> schemas
  views --> i18n
  commands --> domain
  commands --> time
  commands --> schemas
  commands --> db
  commands --> queries
  worker --> commands
  worker --> domain
  worker --> time
  worker --> queries
  worker --> mail
  mail --> domain
  mail --> i18n
  mail --> time
  queries --> db
  queries --> domain
  queries --> time
  domain --> time
```

## Invariants & Rules

### AD-1 — Pure core owns every rule [ADOPTED]

- **Binds:** FR-1, FR-2, FR-3, FR-4, FR-6, FR-7, FR-12, FR-13, FR-17, FR-18, FR-19, FR-20, FR-21, FR-25, FR-30
- **Prevents:** Heat state, start times, arrival time, notice, affected booking, heat change or its urgency computed differently in a route, a command, the worker or an email.
- **Rule:** `src/lib/domain` exposes pure functions over `(bookings, blocks, settings, outbox rows, now)`: offered start times with durations (all three kinds, clipped to current operating hours, season and horizon), heat state, arrival time, notice (AD-24), affected booking, `noticeEquals`, `classifyHeatChange(lastTold, current) → none | urgent | good_news` (urgent: hot → cold start, later earliest arrival, earlier latest arrival; good_news: cold start → hot), conflicts, keybox phase (AD-6), call-list membership (AD-21), and the out-of-hours/out-of-season flag for existing bookings (derived, never stored; such bookings still count for conflicts and heat state). `now` is always a parameter. The current heat state is never stored for a future booking (stored notices record what was told, AD-7); it is persisted only in the analytics record (AD-12). No other module reimplements any Glossary rule. The pure-core, time, schemas, db and env rows of the layer table are enforced by ESLint (`no-restricted-imports`, set up at scaffold; the other rows have no lint check yet, see below the table), including a ban on `Date.now`, `new Date()` and env access in `src/lib/domain` and `src/lib/time`.

### AD-2 — One command layer for every mutation [ADOPTED]

- **Binds:** FR-5, FR-6, FR-7, FR-14, FR-15, FR-17, FR-18, FR-20, FR-21, FR-28, FR-30, FR-31
- **Prevents:** A route or the worker writing tables directly and skipping recomputation, outbox enqueueing or conflict checks.
- **Rule:** Every write goes through a function in `src/lib/server/commands`: book, delete booking, create block, delete block, change settings (including season rows), change password, mark called, mark reminder done, sign in/out, claim outbox row, record send outcome, record worker heartbeat, snapshot analytics, purge personal data. A command loads state, calls the pure core, writes the change, and enqueues or cancels outbox rows in the same transaction (AD-4). Routes and the worker read through `db/queries` and write only by calling commands; the import-boundary lint (AD-1) allows the db connection and schema to be imported only by `commands` and `db/queries`.

### AD-3 — Exclusive write transactions, in-transaction checks, idempotent submit [ADOPTED]

- **Binds:** FR-5, FR-6, FR-7, FR-17, FR-18, FR-21
- **Prevents:** Two concurrent bookings both succeeding; a block overlapping a booking created a moment earlier; a stale "mark called"; a retried submit reported as a conflict or creating a second booking.
- **Rule:** Each command runs in one `BEGIN IMMEDIATE` SQLite transaction. Checks run inside it against freshly read state: the requested start time and duration are in the core's offered start times (AD-8), block overlap, block inside the changeover between two back-to-back bookings, no block or deletion for time already passed, and displayed notice unchanged for mark called. Of two conflicting requests exactly one succeeds; the other returns a conflict result. Each booking form render carries a random submit token (at least 128 bits) stored on the booking with a unique constraint; a submit whose token already exists returns `{ ok: true }` with the existing booking's public id, never `conflict`, as long as that booking is live; once an admin has deleted it the submit gets `conflict` and the token never books again (decided in spec 3.3, retro A8). The booking form also posts its displayed notice token; if the notice changed since display, the booking is still made and the confirmation flags the change (EXPERIENCE "Das hat sich gerade geändert").

### AD-4 — Transactional outbox for all guest email [ADOPTED]

- **Binds:** FR-10, FR-11, FR-12, FR-14, FR-16, FR-18, NFR-4, NFR-9
- **Prevents:** Lost emails on crash or downtime; an email sent for a write that rolled back; per-route ad-hoc sending.
- **Rule:** No code sends guest email except the worker. Commands insert outbox rows in the mutation's transaction, of kind `confirmation` (due now), `keybox` (due at the 24-hour cutoff, or now if already past) and `heat_change` (AD-6). Deleting a booking cancels its `pending` and `transient_failure` rows. Rows hold no contact data and no rendered content; each row's lifecycle and send snapshot follow AD-23. Keybox code, changeover, operating hours and season changes enqueue nothing.

### AD-5 — In-process single worker, single instance, heartbeat [ADOPTED]

- **Binds:** FR-11, FR-12, FR-28, FR-30, NFR-4, NFR-9
- **Prevents:** Two SQLite writers; duplicate sends from overlapping ticks or two schedulers; missed sends after downtime; a dead worker going unnoticed.
- **Rule:** A loop started once at server boot (`src/hooks.server.ts` init, guarded by a module-level singleton so dev HMR never starts a second one) ticks about every minute. One tick at a time: the next tick is scheduled only after the current one finishes. A tick drains due outbox rows ordered by due time, then kind (`confirmation`, `keybox`, `heat_change`), then runs the scheduled jobs (AD-12, AD-25), then, only if the drain did not throw, records a heartbeat through a command (specs 2.1 and 2.5). The jobs run also when the drain failed or no mailer could be created; each catches and logs its own error, and a failed job leaves the heartbeat alone, because the heartbeat is about mail (specs 4.1, 4.2; showing job failures to the admins is retro D3). Each tick catches and logs its own errors; the loop never exits. The heartbeat row also holds `failing_since`: the first transient send failure since the last accepted send, cleared by an accepted send or once no row is retrying (Story 2.5). The admin home shows a warning when the last heartbeat is 5 minutes old or sending has been failing for 15 minutes. Exactly one app instance ever runs against the database; no horizontal scaling, no separate worker container, no external scheduler endpoint. Every tick is idempotent and catches up on anything due during downtime. SMTP sends happen outside any write transaction (AD-23).

### AD-6 — Heat-change emails: settle, recheck, stop at the keybox phase [ADOPTED]

- **Binds:** FR-11, FR-12, FR-13, FR-14, FR-18, FR-20, FR-21, NFR-4
- **Prevents:** Flapping emails; emails for changes already reverted; a heat-change email contradicting the keybox email; a booking that is on both the email path and the call list, or on neither.
- **Rule:** Every command recomputes the notice of the bookings it can affect: the affected booking for booking or block create/delete; all future non-deleted bookings for a pre-heat window change (the same set the FR-20 preview counts). For each one with a heat change against its last-told notice it upserts exactly one open (`pending` or `transient_failure`) `heat_change` row per booking, due now + settle delay (10 min); an existing open row is reset to `pending` with the new due time (debounce). When claiming, the worker rechecks against the last-told notice: equal → `cancelled`. A booking is in the **keybox phase** once its keybox row is terminal (`accepted`, `refused`, `expired`). Once its keybox row is `in_flight`, retrying (`transient_failure`, Story 2.5) or terminal, its open `heat_change` rows are cancelled and none are upserted; the keybox snapshot carries the current notice, frozen again at every retry. A keybox row that goes back to `pending` because a setting is missing (held, AD-23) lets heat changes through again, and they are enqueued in the same transaction. In the keybox phase, heat changes go to the call list (AD-21), never to email. The keybox email is sent late up to the start time and expires after it.

### AD-7 — Last-told notice ownership [ADOPTED]

- **Binds:** FR-7, FR-10, FR-11, FR-12, FR-13, FR-14, FR-16, FR-21
- **Prevents:** A notice recorded as told when the guest was never told; conflicting writers.
- **Rule:** The booking stores `notice_at_booking` (immutable, shown on the confirmation) and `last_told_notice`, both as AD-24 canonical JSON. The book command sets both to the notice at booking. Afterwards `last_told_notice` is written only by the record-send-outcome command on an accepted `keybox` or `heat_change` row, from that row's send snapshot (never recomputed), and by the mark-called command, from the posted displayed notice token. An accepted `confirmation` leaves it unchanged. A refused, expired or cancelled row never updates it, and an outcome for a deleted booking changes nothing but the row.

### AD-8 — Changeover: current for new bookings, recorded for back to back [ADOPTED]

- **Binds:** FR-2, FR-4, FR-6, FR-20, FR-30
- **Prevents:** A settings change retroactively moving start times, heat states or conflicts of existing bookings; the calendar offering a time the command refuses.
- **Rule:** Each booking stores the changeover in force when it was made, its `created_at` and its `season_id`. A new booking must be at least one current changeover from every existing booking on both sides; offered start times of all kinds (kind 2 = end plus current changeover, kind 3 = ends one current changeover before a booking) and the hot state of a free start time use the current changeover. The calendar and the book command call the same core function, so the calendar never offers a time the command refuses. Existing pairs made under an earlier changeover stay valid and are never rechecked. Two existing bookings are back to back when the gap equals the changeover recorded on the later-made one (by `created_at`, row id breaking ties). The earliest-arrival clamp uses the recorded changeover of the booking ending in the window. Changing the changeover triggers no recomputation, no outbox rows and no emails.

### AD-9 — Time handling [ADOPTED]

- **Binds:** FR-1, FR-4, FR-8, FR-11, FR-20, FR-28, NFR-3, NFR-4
- **Prevents:** DST bugs on 28 March 2027; "same time tomorrow" arithmetic; horizon counted in hours instead of calendar days.
- **Rule:** Instants are persisted and passed as UTC. `src/lib/time` alone converts between instants and Europe/Zurich wall-clock (operating hours, 30-minute grid, calendar days, booking horizon, season bounds, display formatting). The 24-hour cutoff is start instant minus 24 h of real time. Only the shell reads the clock and passes `now` inward. Emails and pages state clock times and dates.

### AD-10 — Admin authentication and sessions [ADOPTED]

- **Binds:** FR-15, FR-20, NFR-7, NFR-8
- **Prevents:** Unrevocable tokens; admin pages reachable without sign-in; an open redirect after sign-in.
- **Rule:** One shared password stored only as an argon2 hash. Sign-in creates a server-side session row in SQLite; the browser holds an opaque random session id in a `Secure`, `HttpOnly`, `SameSite` cookie. Every `/admin` route except `/admin/login` is guarded in `hooks.server.ts`. Changing the password deletes all other sessions. Failed attempts are rate limited per client address (FR-15). The post-sign-in return target is accepted only as a same-origin `/admin` path.

### AD-11 — Cookies and client storage [ADOPTED]

- **Binds:** FR-6, FR-26, NFR-7, NFR-8
- **Prevents:** Non-essential cookies; trackers; third-party requests; guest contact details in URLs, cookies or server-side copies outside a booking.
- **Rule:** Exactly two cookies exist: the language choice and the admin session. `localStorage` holds only the theme choice, applied before first paint by an inline script. `sessionStorage` holds only the guest form details (name, email, mobile), written on input and submit and read by the booking form, so a conflict, a language switch or a second booking does not re-ask; without JavaScript they are re-asked. Guest form details never travel in URLs, cookies or redirects. No third-party scripts, fonts, analytics or pixels, on pages or in emails.

### AD-12 — Analytics records are worker jobs [ADOPTED]

- **Binds:** FR-22, FR-23, FR-24, FR-25, FR-30
- **Prevents:** Analytics drifting when settings change; analytics lost with the purge; hours shifted by UTC grouping; duplicate records after catch-up.
- **Rule:** At each non-deleted booking's start time the worker writes an analytics booking record (unique on booking id): `season_id`, Zurich-local date, start `hhmm`, weekday and ISO week computed by `src/lib/time`, duration, party size, heat state, recorded changeover, `start_kind` (1 full or half hour, 2 exactly its recorded changeover after another booking, 3 otherwise; computed by the core) and the AD-22 guest key, which is NULL only when the email was already erased at snapshot time. Once a season day has passed, the worker writes an analytics day record (unique on date, with `season_id`) using the settings in force at snapshot time: operating hours, blocks (clipped to the day, with reason), and free start times of the first or second kind that passed unbooked with their heat state; blocks and unbooked times are JSON columns of Zurich clock times (`"18:00"`, `"24:00"` at the day's end), so the views need no time-zone conversion. A day outside every season gets no day record, also when a booking lies there after its season was shortened (spec 4.1). Accepted limitation: a catch-up after downtime may use settings changed in the meantime. Analytics tables hold no name, email or mobile and are never purged. Bookings deleted before their start time never get an analytics record. Analytics views (FR-22..FR-25) read only analytics tables and group only on the stored local columns.

### AD-13 — Public ids are unguessable [ADOPTED]

- **Binds:** FR-7, FR-10, NFR-7
- **Prevents:** Enumerating bookings or leaking guest data through URLs.
- **Rule:** The confirmation route `/booked/[publicId]` uses a random unguessable id generated at booking, distinct from the row id. No guest data in any http(s) URL or query string served by the app. Row ids appear only in admin routes. Admin-only `mailto:` and `tel:` links may carry guest data.

### AD-14 — One i18n catalog for UI, emails and mailto text [ADOPTED]

- **Binds:** FR-10, FR-11, FR-12, FR-26, FR-27, FR-29, FR-31, NFR-10
- **Prevents:** Emails or prepared texts drifting from UI wording or missing a language; URL shapes changing per locale.
- **Rule:** Paraglide `@inlang/paraglide-js` 2.29.3 (added via `sv add paraglide`), locales `de` (base) and `en`. Locale strategy: cookie, then preferred language, then base locale; no URL prefixes. Every guest-facing string, including email bodies and the FR-31 prepared reply text, is a message in `messages/`. The booking stores the locale active at submit; all emails and the FR-31 prepared text for that booking render in it. Keybox access and return instructions are settings in both languages, not messages.

### AD-15 — Email via Infomaniak SMTP, HTML + text [ADOPTED]

- **Binds:** FR-10, FR-11, FR-12, FR-18, FR-31, NFR-5, NFR-8
- **Prevents:** A second mail provider; HTML-only mails; spam-foldering; guest replies landing in an unread mailbox; dev emailing real guests.
- **Rule:** nodemailer over authenticated SMTP submission to Infomaniak (`mail.infomaniak.com`, port 587, STARTTLS), sender on luegiseesauna.ch with From name "Lueg i See Sauna" and SPF/DKIM/DMARC set on the domain. `Reply-To` of every guest email is the admin contact address setting at send time. Every email has an HTML part and a plain-text part rendered from the send snapshot (AD-23) and the same messages, with `lang` and `Content-Language` matching the booking. "Accepted" means the SMTP server accepted the message. "Refused" means it rejected this recipient or this message: a 5xx at `RCPT TO` or `DATA`, or a recipient rejected in the result; a failure before (connection, TLS, `AUTH`, `MAIL FROM`) is a problem of the installation and transient (AD-23, Story 5.2). Outside production the transport is a local sink or log, never the real SMTP server.

### AD-16 — Shared validation schemas [ADOPTED]

- **Binds:** FR-5, FR-9, FR-17, FR-20, NFR-2
- **Prevents:** Client and server accepting or normalising different values.
- **Rule:** One schema per form in `src/lib/schemas`, used by the client for inline errors and by the form action before calling the command. Error messages are i18n message keys. The booking schema trims the email and normalises the mobile number to E.164 for storage. The server result is authoritative.

### AD-17 — Deployment on one VPS: Caddy, compose, build on box [ADOPTED]

- **Binds:** NFR-7, NFR-8, NFR-9
- **Prevents:** A build OOM-killing the live app; an exposed app port; manual steps after a reboot; irreproducible builds.
- **Rule:** One Infomaniak VPS Lite for this app and the static website of Lueg i See Sauna. Docker Compose runs `caddy` (`caddy:2.11.9-alpine`, publishes 80/443, automatic HTTPS for `buchen.luegiseesauna.ch` → `app:3000`, for `luegiseesauna.ch` → the static website, and for `www.luegiseesauna.ch` → a redirect to the apex; cert data on a persistent volume, access logs disabled) and `app` (multi-stage image on `node:26.13.0-alpine3.24`, `npm ci` from the committed lockfile, non-root, port 3000 on the internal compose network only, SQLite on a named volume, memory-limited). The `caddy` service is defined in the app's `docker-compose.yml`, which runs from `/opt/sauna-booking`; the website has no container of its own. Its folder is copied to `/opt/sauna-luegisee`, and `caddy` mounts the directories `/opt/sauna-luegisee/deploy` (as `/etc/caddy`) and `/opt/sauna-luegisee/site` (as `/srv/site`) read-only (never the `Caddyfile` as a single file: rsync replaces it, and a single-file mount keeps the old inode, so `caddy reload` would load the old configuration). The one `Caddyfile` for all three names lives with the website (`../Sauna-Luegisee/deploy`). Until DNS for the domain exists, the website is served by IP and without HTTPS from its interim compose project `sauna-website`, which is stopped at the first app deploy. The app port is never published with `ports:`, because Docker bypasses the host firewall for published ports. Images are built on the VPS; the host has a 2 GB swapfile. Secrets come from `/opt/sauna-booking/.env` (owner root, mode 600, read by compose), and each service gets only the variables it names. Production refuses to start without all `SMTP_*` values, so Story 5.2's mailbox is a precondition of the first start. On SIGTERM the worker stops, the database closes after its WAL checkpoint, and the process ends within the 30 s grace period. Both services restart automatically after a reboot. The app reads the client address only from Caddy's forwarded header (`ADDRESS_HEADER=x-forwarded-for`, `XFF_DEPTH=1`); the origin is `kit.paths.origin = 'https://buchen.luegiseesauna.ch'` (set in `vite.config.ts` for builds only: in `vite dev` a fixed origin would make the CSRF check reject forms; the browser-test build leaves it out too, Story 5.6). The app owns no path on the apex domain.

### AD-18 — Backups and secrets leave the box [ADOPTED]

- **Binds:** NFR-6, FR-24, FR-28
- **Prevents:** Losing bookings or the env secrets with the VPS; backups filling the app's disk; a backup blocking app writes.
- **Rule:** The database runs in WAL mode with a busy timeout set at connection. A nightly host cron job takes a consistent online SQLite backup (online backup API or `VACUUM INTO`) and uploads it with `s3cmd` or `rclone` (not the AWS CLI) to the account's Infomaniak Swiss Backup S3 endpoint (Switzerland). Local copies are bounded and treated as transient; the off-box copy is the backup. `GUEST_KEY_SECRET` and the other env secrets are stored in the operators' password manager and as an encrypted copy alongside the Swiss Backup upload. Any feature that changes data growth revisits backup retention. A restore, including the env secrets, is tested before each season opens. Settled in Story 5.3: `npm run backup:db` in the app container (backup API in one read transaction, then `PRAGMA integrity_check`), host scripts `scripts/backup.sh` and `scripts/backup-secrets.sh` (root cron), `age` encryption to a public key whose private key is only in the password manager, `rclone` uploads through a temporary name, remote database copies deleted after 30 days (never tonight's or the newest), two local copies; the restore test is in the deploy notes, "Backup and restore".

### AD-19 — The pure core is fully unit-tested [ADOPTED]

- **Binds:** FR-1, FR-2, FR-3, FR-4, FR-6, FR-12, FR-13, FR-17, FR-19, FR-21, NFR-3
- **Prevents:** Glossary rules regressing silently.
- **Rule:** Every exported function of `src/lib/domain` and `src/lib/time` has unit tests, including the PRD and UX worked examples (Lena, Jonas, Tom), the 28 March 2027 DST switch, a changeover raised from 15 to 30 minutes next to an existing booking, the collapsed arrival range, `classifyHeatChange` for every direction, and keybox-phase transitions. Tests call the core with an explicit `now`; no DB or mail mocks are needed. The AD-23 row transitions live in the commands, so they are tested there on a temporary database (`commands/outbox.test.ts`), not as core unit tests.

### AD-20 — Deleted bookings are soft-deleted [ADOPTED]

- **Binds:** FR-18, FR-28, FR-30, FR-31
- **Prevents:** Personal data in two places; a deleted booking still counting for conflicts, heat state, call list or analytics.
- **Rule:** Deleting a booking sets `deleted_at`; the row is never removed. Every query and every core input excludes deleted bookings, except the FR-31 reply reminder, which is `deleted_at IS NOT NULL AND reply_done_at IS NULL AND email IS NOT NULL AND trim(email) <> ''` on the booking itself (a blank email has no one to answer, spec 3.4); only the mark-reminder-done command writes `reply_done_at`. Contact data exists only on `booking`, in nullable columns; the purge (AD-25) sets them to NULL, which also removes any open reminder.

### AD-21 — The call list is derived, never stored [ADOPTED]

- **Binds:** FR-13, FR-14, FR-16, FR-21
- **Prevents:** Stale, duplicate or uncleared call-list entries that disagree with the bookings.
- **Rule:** The call list is computed on each request by the core from non-deleted bookings whose start time has not passed, one entry per booking: (a) in the keybox phase (AD-6) with `classifyHeatChange(lastTold, current)` urgent → call required, good_news → optional; (b) with `resolved_at` unset → call required, with the reason (a keybox entry shows the keybox code to give): the latest `keybox` row `refused` or `expired`, or still not `accepted` (retrying or held) at its overdue time; or the latest `heat_change` row urgent and `refused` or `expired`, or urgent and still not sent at its overdue time (`warning_overdue`, Story 2.5). A keybox row is overdue 15 minutes after its original due time, but no later than 5 minutes before the start and never before the due time: `max(due, min(due + 15 min, start − 5 min))` (spec 2.4). An urgent heat-change row is overdue from 20 minutes before the earliest possible arrival: start − (pre-heat maximum + 20 min). "Latest" is the highest row id, so a newer row that is not urgent supersedes an older urgent one. Call required wins when both apply. Mark called (stale-checked by the displayed notice token) writes `last_told_notice` from the displayed notice (AD-7) and sets `resolved_at` on that booking's refused and expired rows and (amended in Story 3.6) on a `keybox` row or an urgent `heat_change` row still not sent once it is overdue, clearing the entry (the worker then cancels that pending row at claim, its notice now being the last-told one); a later outcome on an already-resolved row does not raise the entry again. Other refusals are shown with the booking, derived from its outbox rows; no flag column and no call-list table exist.

### AD-22 — Analytics guest key is a keyed hash [ADOPTED]

- **Binds:** FR-24, FR-28, FR-30
- **Prevents:** Analytics records that can be re-identified from a known email; unique-guest counts breaking across seasons.
- **Rule:** The guest key is HMAC-SHA256 of the trimmed, lowercased email with the secret `GUEST_KEY_SECRET` from env. The secret never changes once set and is kept off-box per AD-18; no plain hash of an email is stored anywhere.

### AD-23 — Outbox row lifecycle and send snapshot

- **Binds:** FR-10, FR-11, FR-12, FR-14, FR-16, FR-18, NFR-4, NFR-9
- **Prevents:** Recording as told what the email did not contain; double sends from overlapping work; rows stuck forever; a send outcome resurrecting a deleted booking.
- **Rule:** Row states follow the diagram below. To send, the worker's claim command, in one transaction, moves a due `pending` or `transient_failure` row to `in_flight` with `claimed_at` and freezes a send snapshot on the row: notice (AD-24), keybox code (keybox rows), language and urgent flag (heat-change rows, from `classifyHeatChange`). The confirmation snapshot carries `notice_at_booking`. Each claim freezes the snapshot anew, so after a retry or a stale release the row records the last attempt only (accepted, Epic 2 retro F6). The email takes its notice, code, language and urgency only from the snapshot; the booking's immutable facts, the address, the instructions and the admin contact are read at send time. The record-send-outcome command writes the state and reason, and on `accepted` writes `last_told_notice` per AD-7; the snapshot is the record of the keybox code the last attempt contained (FR-16). Transient SMTP errors, and every failure before `RCPT TO` (AD-15), set `transient_failure` with a backoff due time while before the booking's start; a row still unsent at the start time becomes `expired`. On every tick, before the drain, `in_flight` rows older than the in-flight timeout return to `pending` (delivery is at-least-once, spec 2.1); a stale heat-change row is cancelled instead when a newer one of the booking is open. A keybox row whose code or instructions in the booking's locale are unset is **held**: not claimed, or put back to `pending` from `transient_failure` or `in_flight`, and the worker logs it once, when it becomes held or misses another setting, not on every tick. Cancellation (booking deleted, heat change superseded or rechecked equal) applies to `pending` and `transient_failure` rows, and to an `in_flight` row in three cases: its booking was deleted before the send (nothing is sent), its heat change failed transiently while a newer one is open, or it is stale and superseded. An outcome for a deleted booking is recorded and changes nothing else.

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> in_flight : claim, snapshot frozen
  pending --> cancelled : deleted, superseded or recheck equal
  pending --> expired : start time passed
  in_flight --> accepted
  in_flight --> refused
  in_flight --> transient_failure
  in_flight --> pending : stale, or keybox setting unset before the send (held)
  in_flight --> cancelled : deleted before the send, or superseded
  transient_failure --> in_flight : retry after backoff
  transient_failure --> pending : keybox setting unset (held)
  transient_failure --> cancelled : deleted, superseded or recheck equal
  transient_failure --> expired : start time passed
  accepted --> [*]
  refused --> [*]
  expired --> [*]
  cancelled --> [*]
```

### AD-24 — One canonical notice value

- **Binds:** FR-2, FR-3, FR-7, FR-10, FR-11, FR-12, FR-13, FR-16, FR-21
- **Prevents:** Writers and readers of the last-told notice, snapshots and stale-check tokens using different shapes, so comparisons and mark-called checks always or never fail.
- **Rule:** The core defines one Notice value `{ heat: 'hot' | 'cold', earliest: instant | null, latest: instant | null }`. Hot → both null. A collapsed arrival range (earliest at or later than latest, so equal counts too; user decision, spec 1.6) → `earliest` only, `latest` null. Wherever stored or posted (booking `notice_at_booking` and `last_told_notice`, outbox snapshot, form tokens) it is the core's canonical JSON serialization. Equality (`noticeEquals`) and heat change (`classifyHeatChange`) are core functions; no other code compares notices. "Already past" and "minutes to heat" are derived at render time, never stored.

### AD-25 — Seasons are rows; purge per booking

- **Binds:** FR-1, FR-20, FR-22, FR-23, FR-24, FR-25, FR-28, FR-30
- **Prevents:** Past seasons losing their dates; bookings outside a shortened season escaping the purge or season analytics.
- **Rule:** Seasons live in a `season` table; seasons never overlap; the settings command creates season rows and edits them in place. Each booking stores `season_id` at creation, never changed afterwards. The worker purges each booking (deleted ones included) 30 calendar days after the later of its own Zurich day and its season's current end, from local midnight of that day (spec 4.2), setting name, email and mobile to NULL through the purge command. The connection sets SQLite's `secure_delete` and a purge that changed rows truncates the WAL, so the erased values leave the database files too; backups keep them until they expire (AD-18). Analytics records carry `season_id` (AD-12).

### AD-26 — Public routes expose only what the guest UI shows

- **Binds:** FR-1, FR-7, FR-10, NFR-7, NFR-8
- **Prevents:** Other guests' contact data or block reasons reaching the browser through serialized `load` or action data.
- **Rule:** Loads and actions under `routes/(guest)` return only a view model: offered start times with durations, heat state and notice, taken intervals as start/end, and season state; the confirmation by unguessable public id returns that booking's date, start time, duration, party size, notice at booking and keybox-email time, plus the admin contact address from the settings (for "Absagen", as in the footer). Never names, emails or mobile numbers of any booking, and never block reasons. The guest read queries in `db/queries` never select contact columns or block reasons.

## Consistency Conventions

| Concern | Convention |
| --- | --- |
| Naming | Code identifiers use PRD Glossary words in English (`startTime`, `heatState`, `lastToldNotice`, `affectedBooking`, `changeover`). DB tables and columns `snake_case`, singular (`booking`, `block`, `season`, `setting`, `outbox`, `admin_session`, `worker_heartbeat`, `analytics_booking`, `analytics_day`). Files `kebab-case.ts`. Commands are verb-first (`createBooking`, `deleteBlock`, `markCalled`). |
| Ids | Row ids: integer primary keys, admin-only. Public booking id, submit token, session id: random, URL-safe, at least 128 bits. |
| Dates & times | Stored as UTC instants (ISO 8601 text or epoch ms, one form chosen at scaffold, used everywhere including notice JSON). Wall-clock dates in URLs `yyyy-mm-dd`, times `hhmm`, both Europe/Zurich. Durations in whole minutes. |
| Enumerated values | Heat state `hot` · `cold` (cold start). Block reasons `cleaning` · `maintenance` · `private_use`. Locales `de` · `en`; `de` maps to `de-CH` and `en` to `en` for `lang`, `Content-Language` and `Intl`. |
| Outbox | Kinds `confirmation` · `keybox` · `heat_change`. States `pending` · `in_flight` · `accepted` · `refused` · `transient_failure` · `expired` · `cancelled` (AD-23). |
| Command results | A command returns `{ ok: true, ... }` or `{ ok: false, code, ... }`; `code` is a stable string: `conflict`, `stale`, `not_found`, `past`, `invalid`, for sign-in `rate_limited` (with `retryAt`), and for a booking `rate_limited` (with `limit`: `guest` or `busy`). `changeSettings` adds `field` to say which input is meant. Worker commands have their own codes (`claimed`, `none`, `held`, `superseded`, `not_in_flight`, …). Commands never throw for expected outcomes; a lock-wait timeout (`SQLITE_BUSY`) is the one error the actions catch. |
| HTTP status per result | Decided per story; there is no epic-wide rule, and this row is the as-built mapping. Guest booking: field errors and a command `invalid` 400; `conflict`/`past` a 303 to the day (next row); `rate_limited` 429 with `errors: { submitToken: 'booking_limit_guest' | 'booking_limit_busy' }` and the values; lock timeout 503 with `errors: { submitToken: 'form_invalid' }` and the values, no `code`. Sign-in: empty or wrong password 400, `rate_limited` 429, lock timeout 503, each as an `error` key (`field_required`, `password_wrong`, `rate_limited`, `action_failed`), no `code`. Deletes (booking, block): `stale` and `past` 409, `not_found` 410. Block form: field errors and `invalid` 400; `stale`, `past` and `conflict` 409. Reply done: `not_found` and `conflict` 409 as `already_done`. Mark called: `stale` 409; `not_found`, `past` and `conflict` 409 as `already_done`. Settings: field errors and `invalid` 400; pre-heat `stale` 409; a season overlap (`conflict`) and a `past` naming its field 400 at that field; `not_found`, any other `past` and a malformed hidden season id 503 `failed`; a password change whose session has ended a 303 to sign-in. Every other admin lock timeout: 503 with code `failed`, nothing written. A malformed booking or block id in an admin action: 404. |
| Form action errors | `fail(status, { errors: { field: messageKey }, values })`; `values` echoes input except passwords. A booking conflict or past start (FR-6) answers with a 303 to `/day/{date}?error=conflict\|past&time=hhmm` (spec 1.7; the same with and without JavaScript); the day shows the message and the next form refills contact details from `sessionStorage` (AD-11). |
| Impact previews | FR-17/18/20 previews call the same pure-core functions as the command; the command recomputes and refuses with `stale` if the outcome changed. |
| Logging | Plain lines to stdout/stderr, collected by Docker. Never log name, email, mobile, keybox code or password. Log each send outcome by outbox row id. Caddy access logs off; login rate-limit entries short-lived. |
| Config | App env read only in `src/lib/server/env.ts`: `DATABASE_PATH`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `GUEST_KEY_SECRET`. adapter-node env set in compose: `ADDRESS_HEADER`, `XFF_DEPTH`, `SHUTDOWN_TIMEOUT` (others per adapter-node 6 docs; no `ORIGIN`). Backup script env: Swiss Backup credentials and `SWISS_BACKUP_ENDPOINT`. Business settings (hours, changeover, horizon, pre-heat window, keybox code, instructions, admin contact, password hash) live in the DB, seasons in `season`, edited via FR-20. |
| SvelteKit 3 idioms | Import via `#lib/…` with explicit extensions; `$app/state`, not `$app/stores`; `refreshAll`; hook types from `@sveltejs/kit/hooks`; origin via `kit.paths.origin`. |
| Auth guard | Admin access is checked in `hooks.server.ts`, never only in a page. |

## Stack

| Name | Version |
| --- | --- |
| Node.js | 26 LTS (`node:26.13.0-alpine3.24`) |
| SvelteKit (`@sveltejs/kit`) | 3.1.1 |
| Svelte | 5.57.3 |
| `@sveltejs/adapter-node` | 6.0.1 |
| `@sveltejs/vite-plugin-svelte` | 7.3.1 |
| Vite | 8.3.6 |
| TypeScript | 6.0.3 |
| `svelte-check` | 4.7.8 |
| Vitest | 4.1.12 |
| SQLite (via better-sqlite3) | bundled with better-sqlite3 13.0.3 |
| `better-sqlite3` | 13.0.3 |
| `drizzle-orm` | 0.45.4 |
| `drizzle-kit` | 0.31.11 |
| `nodemailer` | 10.4.0 |
| `@inlang/paraglide-js` | 2.29.3 |
| `argon2` | 0.45.2 |
| Caddy | 2.11.9 (`caddy:2.11.9-alpine`) |
| Docker Compose | 2.40.3 (Ubuntu package, decided 2026-12-05) |
| Infomaniak VPS Lite | 1 vCPU, 2 GB RAM, 20 GB disk |
| Infomaniak Mail Service (SMTP 587) | n/a (service) |
| Infomaniak Swiss Backup (S3) | n/a (service) |

## Structural Seed

Deployment (production, single VPS):

```mermaid
flowchart LR
  guest["Guest / admin browser"] -->|HTTPS 443| caddy
  subgraph vps["Infomaniak VPS Lite (app and website)"]
    site[("/opt/sauna-luegisee<br/>static website, Caddyfile")]
    subgraph compose["Docker Compose"]
      caddy["caddy 2.11.9<br/>auto HTTPS"]
      app["app (node 26.13.0-alpine)<br/>SvelteKit + worker<br/>:3000 internal"]
      dbvol[("volume: SQLite file")]
      caddyvol[("volume: caddy data / certs")]
    end
    cron["host cron (nightly)<br/>backup script"]
  end
  caddy -->|buchen.luegiseesauna.ch<br/>http :3000| app
  caddy -->|luegiseesauna.ch<br/>file_server| site
  caddy --- caddyvol
  app <--> dbvol
  app -->|SMTP 587 STARTTLS| smtp["Infomaniak Mail Service"]
  cron -->|consistent backup| dbvol
  cron -->|upload + encrypted secrets| swiss["Infomaniak Swiss Backup (S3)"]
  le["Let's Encrypt"] <-->|ACME| caddy
```

Core entities (names and relationships only):

```mermaid
erDiagram
  SEASON ||--o{ BOOKING : "season_id at creation"
  SEASON ||--o{ ANALYTICS_BOOKING : "season_id"
  SEASON ||--o{ ANALYTICS_DAY : "season_id"
  BOOKING ||--o{ OUTBOX : "schedules emails"
  BOOKING ||--o| ANALYTICS_BOOKING : "snapshot at start time"
  BLOCK {
    int id
  }
  SETTING {
    int id
  }
  ADMIN_SESSION {
    text id
  }
  WORKER_HEARTBEAT {
    int id
  }
```

`BLOCK`, `SETTING`, `ADMIN_SESSION` and `WORKER_HEARTBEAT` stand alone; an analytics day copies the blocks and operating hours in force rather than referencing them. The FR-31 reply reminder is state on `BOOKING` (AD-20), not an entity.

Source tree:

```text
src/
  hooks.server.ts          # admin guard, locale, worker start (once)
  lib/
    domain/                # pure core: start times, heat state, notice, heat change, conflicts, keybox phase, call list
    time/                  # pure Europe/Zurich conversions
    schemas/               # shared form schemas
    paraglide/             # generated by Paraglide
    server/
      env.ts               # all app env access
      clock.ts, ids.ts     # the one clock read; public ids and submit tokens
      *-view.ts            # view models (guest and admin), with notice-text, guest-urls, display-name
      *-action.ts          # form actions shared by admin pages
      test/                # shared test fixtures (tests only)
      db/                  # drizzle schema, connection, migrations
        queries/           # read queries (guest queries never select contact data)
      commands/            # every mutation, one transaction each
      worker/              # tick loop, outbox drain, analytics + purge jobs, heartbeat
      mail/                # transport, templates (HTML + text)
  routes/
    (guest)/               # /, /day/[date], /book/[date]/[time], /booked/[publicId], /info, /privacy, /imprint
    lang/[locale]/         # sets the language cookie, returns to a same-origin path
    admin/                 # login, home (call list, reply reminders, worker warning), day/[date], booking/[id], blocks, settings, analytics
messages/                  # de.json, en.json
browser/                   # browser tests on the built app (npm run test:browser)
docker-compose.yml         # caddy (website and app) + app; the Caddyfile lives in ../Sauna-Luegisee/deploy
Dockerfile                 # multi-stage, node:26.13.0-alpine3.24
eslint.config.js           # import-boundary rules (AD-1, AD-2)
scripts/backup.sh          # host cron: SQLite backup + encrypted secrets -> Swiss Backup
```

## Capability → Architecture Map

| Capability / Area | Lives in | Governed by |
| --- | --- | --- |
| Calendar, heat state, arrival time, start times (FR-1..FR-4) | `domain`, `time`, `routes/(guest)` | AD-1, AD-8, AD-9, AD-19, AD-24, AD-26 |
| Booking, no double booking, notice at booking, window, privacy line (FR-5..FR-9) | `routes/(guest)/book`, `commands`, `schemas` | AD-2, AD-3, AD-7, AD-8, AD-11, AD-13, AD-16, AD-26 |
| Guest emails (FR-10..FR-14) | `commands` (enqueue), `worker`, `mail` | AD-4, AD-5, AD-6, AD-7, AD-14, AD-15, AD-23, AD-24 |
| Admin sign-in (FR-15) | `hooks.server.ts`, `commands`, `routes/admin/login` | AD-10, AD-11 |
| Booking list, blocks, deletion, settings (FR-16..FR-20) | `routes/admin`, `commands`, `domain` | AD-2, AD-3, AD-6, AD-8, AD-23, AD-25 |
| Call list, reply reminder (FR-21, FR-31) | `domain` (membership), `commands`, `routes/admin` | AD-1, AD-6, AD-7, AD-14, AD-20, AD-21 |
| Analytics record (FR-30) | `worker` jobs, `commands` | AD-5, AD-12, AD-22, AD-25 |
| Analytics views (FR-22..FR-25) | `routes/admin/analytics` | AD-12 |
| Language (FR-26, FR-27) | Paraglide, `hooks.server.ts`, booking locale | AD-11, AD-14 |
| Retention, privacy statement (FR-28, FR-29) | `worker` jobs, `routes/(guest)/privacy` | AD-18, AD-20, AD-25 |
| Mobile, speed, plain voice (NFR-1, NFR-2, NFR-10) | `routes`, `messages/` | AD-14, DESIGN.md |
| Time (NFR-3) | `time` | AD-9 |
| Email timeliness, deliverability (NFR-4, NFR-5) | `worker`, `mail`, DNS | AD-5, AD-6, AD-15, AD-23 |
| No lost bookings (NFR-6) | host cron, Swiss Backup | AD-18 |
| Admin security, privacy by default (NFR-7, NFR-8) | `hooks.server.ts`, Caddy | AD-10, AD-11, AD-13, AD-17, AD-26 |
| Quiet off-season (NFR-9) | compose restart policy, Caddy, worker catch-up, heartbeat warning | AD-5, AD-17 |

## Deferred

- **CI pipeline** — builds stay on the VPS; revisit (GitHub Actions + registry) only if a build fails on 2 GB + swap.
- **App memory limit value** — 512 MB, pinned in `docker-compose.yml` (Story 5.1; measured locally, measured again on the VPS).
- **Environments** — only production and local dev are implied; whether a staging instance exists is undecided and can wait until after launch.
- **External uptime monitoring and alerting** — after launch; the in-app heartbeat warning (AD-5) and the call list cover the minimum.
- **OS and image updates on an idle box** — settled in Story 5.4: unattended security upgrades on the host with an automatic reboot at 04:30; the pinned base images are bumped before each season and on a critical advisory for Node, Caddy or Alpine (deploy notes, "Quiet months").
- **Secrets file mechanism** — settled 2026-11-29: `/opt/sauna-booking/.env`, owner root, mode 600, read by compose; each service gets only its named variables. The off-box copies are fixed by AD-18.
- **Initial admin password bootstrap** — how the first argon2 hash gets into the DB (seed command or first-run env); settled at scaffold.
- **Admin session lifetime** — idle/absolute expiry; owned by the sign-in command.
- **Security headers** — settled in Story 5.4: the CSP from SvelteKit's `kit.csp` in `vite.config.ts` (`default-src 'self'`, `frame-ancestors 'none'`, scripts by nonce and the theme script's hash, styles with `'unsafe-inline'` for style attributes); HSTS, nosniff and Referrer-Policy from the website's Caddy snippet only, and no CSP from Caddy for `buchen`.
- **Docker log rotation** — settled in Story 5.4: `json-file`, 10 MB, three files per service in `docker-compose.yml`; a nightly disk check warns above 80 %.
- **Backup retention** — number of local and off-box copies; must be bounded so data purged under FR-28 ages out of backups, and revisited when data growth changes.
- **Migration tooling detail** — drizzle-kit workflow (generate vs push, run at boot vs deploy step).
- **Timezone implementation** — inside `src/lib/time` only: Temporal (enabled by default in Node 26) on the server; browser support or a polyfill checked if client code imports the module.
- **Validation schema library** — chosen at scaffold; AD-16 fixes only that one schema per form is shared.
- **Login rate-limit storage** — in memory (single instance, resets on restart) or SQLite; owned by the sign-in command alone.
- **Retry backoff intervals and in-flight timeout value** — owned by the worker; the states and deadlines are fixed by AD-23.
- **Settings storage shape** — key/value rows or one typed row; owned by `db` and the settings command. Seasons are fixed as rows by AD-25.
- **Paraglide 3 upgrade** — after the first season launches.
- **Email template design** — layout per EXPERIENCE.md email rules; no architectural impact.
- **Analytics views UI (FR-22..FR-25)** — may follow launch; safe because AD-12 records from the first booking.
- **Per-person booking cap, second location** — out of v1; the data model has one wagon and no guest accounts.

### Open questions

- **Domain, sender address and DNS** — luegiseesauna.ch must be registered, the A records of the apex, `www` and `buchen` pointed at the VPS, a sender address chosen (PRD OQ1) and SPF/DKIM/DMARC set before the first deploy, not before build.
