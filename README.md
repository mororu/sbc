# Lueg i See Sauna booking calendar

Booking calendar for the Lueg i See Sauna wagon at buchen.luegiseesauna.ch (the website at luegiseesauna.ch lives in `../Sauna-Luegisee`). One SvelteKit (adapter-node) process, one SQLite file, one in-process worker. The architecture lives in `_bmad-output/planning-artifacts/architecture/`.

## Setup

Node is pinned to 26.13.0 (`.nvmrc`, `engines`, `engine-strict`). With [fnm](https://github.com/Schniz/fnm):

```bash
fnm install 26.13.0
fnm use
cp .env.example .env
npm ci
npm run dev
```

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Dev server; applies migrations to `DATABASE_PATH` on boot |
| `npm run build` | Production build (adapter-node) into `build/`; fails if `src/lib/time` reaches a client chunk |
| `npm start` | Runs the production build (`node build`); needs the production env |
| `npm test` | Vitest, once (env parsing, db and queries, time and core, schemas, commands, day and book views, content pages, routes, layer rules, build guard) |
| `npm run test:browser` | Browser tests on the built app (see below); not part of `npm test` |
| `npm run check` | Generates Paraglide types, then svelte-check |
| `npm run lint` | ESLint, including the layer boundary rules |
| `npm run i18n:types` | Compiles `messages/` into `src/lib/paraglide` (also run by `check` and `lint`) |
| `npm run db:generate` | Generates a SQL migration from `src/lib/server/db/schema.ts` |
| `npm run deploy:check` | Builds the production image and runs the compose file behind a test Caddy (needs Docker; see [`deploy/README.md`](deploy/README.md)); not part of `npm test` |
| `npm run set-admin-password` | Sets the shared admin password from stdin (`-- --reset` replaces it and signs out every admin) |
| `npm run readiness` | Launch readiness check: one line per setting still missing or at its placeholder and exit 1, or `ready` and exit 0; see "Launch readiness check" |
| `npm run mail:test -- <address>` | Sends one test email in German and English through the app's transport (the local sink outside production) and prints the outcome; see "Mail from luegiseesauna.ch" |
| `npm run backup:db` | An online copy of `DATABASE_PATH` into `backups/` next to it, checked with `PRAGMA integrity_check`; prints its path and sha256, and removes the copies of earlier runs. Run by `scripts/backup.sh` in the container as `node scripts/backup-db.ts` (Story 5.3) |
| `npm run backup:summary` | Rows and digests of the tables a restore must bring back; with `-- --guest-key`, also the guest key of the one email on stdin; for the restore test |
| `npm run backup:check` | Runs the nightly backup, its failures and the restore in Docker against an rclone `local` remote (needs Docker; see [`deploy/README.md`](deploy/README.md), "Backup and restore"); not part of `npm test` |

## Browser tests

`npm run test:browser` tests the key flows in a real browser (Playwright, Chromium only, at 360 px and 1280 px): a guest books in German and in English, a stale offer, an admin deletes a booking through the impact dialog, an admin works the call list, the launch readiness message and a failing job's warning on the admin home (Story 5.5), the clean stop on SIGTERM (Story 5.1), the brand (titles, logo, favicons, font from the own origin, the header at 320 px), and Story 5.4: the CSP header on guest, admin and error pages, the stored theme before first paint in light and dark through booking, the impact dialog and a settings save, and the heartbeat drill. **Every test fails on a CSP violation** (`browser/test.ts`: a `securitypolicyviolation` event or a console message about the policy). It takes about two minutes, because the confirmation mail and the heartbeat drill wait for the worker's next tick.

- **Needs:** Google Chrome installed on the machine. The tests use it through Playwright's `channel: 'chrome'`; no browser is ever downloaded. Install the packages with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci` to be sure.
- **Build:** the script first removes `build-browser/`, so it can never test an old build, and then runs `vite build --mode browser`, which writes to `build-browser/` and leaves out `kit.paths.origin`, so form posts from localhost pass the CSRF check. Only this mode does that: every other build keeps `https://buchen.luegiseesauna.ch` (`scripts/vite-config.test.ts`). `build-browser/` is ignored by git and must never be deployed.
- **Isolation:** every test starts its own server (`browser/app.ts`) on a free port, with its own temp folder (database and mail sink), `DEV_NOW` 2027-01-12T09:00:00Z, a fixed small env and an admin password generated for that run. It reads no production data and sends no real mail, and a request to any other host fails the test. The folder is removed afterwards, also when the server does not start; the failure then shows the server log. After a failed test, screenshots are in `browser/results/`.
- One test or one size: `npx playwright test --config browser/playwright.config.ts -g "call list" --project phone-360` (uses the last build).

## Deployment

`Dockerfile`, `docker-compose.yml` and `.env.production.example` run the app behind Caddy on the VPS; [`deploy/README.md`](deploy/README.md) has the steps, the secrets, the rollback, the backups and the checks on the server.

### Security headers and quiet months (Story 5.4)

- **CSP from SvelteKit** (`kit.csp` in `vite.config.ts`, every build and `vite dev`): `default-src 'self'`, `script-src 'self'` with the theme script's hash and SvelteKit's nonce per response (mode `auto`; nothing is prerendered), `style-src 'self' 'unsafe-inline'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`. No other origin, no `'unsafe-inline'` or `'unsafe-eval'` for scripts. Styles keep `'unsafe-inline'` for two style attributes, `<div style="display: contents">` in `app.html` and SvelteKit's route announcer, which Svelte creates from an HTML template; without it the browser tests see both blocked on every page. The directives live in `src/lib/server/csp.ts`; an error thrown in a hook, which SvelteKit would answer with its built-in error page without a CSP, is answered by `hooks.server.ts` with the same policy (no nonce, no script). `build.assetsInlineLimit: 0` keeps every asset a file of the own origin.
- **HSTS, `X-Content-Type-Options` and `Referrer-Policy` come from Caddy only** (the website's `(sicherheit)` snippet), and Caddy sets no CSP for `buchen`: one place each. The app sets none of them; the browser tests and `deploy:check` assert the app's side, the deploy notes the server's.
- **Logs:** `json-file`, 10 MB, three files per service (`docker-compose.yml`, checked by `deploy:check`).
- **Disk:** `scripts/disk-check.sh` prints one `WARNING` line when the file system of Docker's data is more than 80 % full or unreadable, and always exits 0; root cron runs it after the nightly backup. `scripts/disk-check.test.ts` runs it against stand-ins for `df` and `docker`.
- **Patches, reboots, certificates, the heartbeat drill** and the server checks: deploy notes, "Quiet months".

## Layers

`eslint.config.js` enforces the layer table of the architecture (AD-1, AD-2):

- `src/lib/domain` (pure core) imports only `src/lib/time`.
- `src/lib/time` and `src/lib/schemas` import nothing from the app.
- The pure layers never read the clock (`Date.now`, `Date()`, `performance.now`, `Temporal.Now`) or env, use only static imports, and do no I/O.
- The db layer (everything directly in `src/lib/server/db` except `queries/`, plus `better-sqlite3` and `drizzle-orm`) is importable only by `src/lib/server/commands` and `src/lib/server/db/queries`. The one exception: `src/hooks.server.ts` imports `db/migrate.ts` to migrate at boot and `closeDb` from `db/index.ts` to close the database at shutdown (Story 5.1).
- `process.env`, `import.meta.env` and `$env/*` are read only in `src/lib/server/env.ts`.

Server view models and the core files they lean on:

- `src/lib/server/day-view.ts`: the day's view-model types, `buildDayView`, `buildSeasonView` and `loadDayView`.
- `src/lib/server/book-view.ts`: the booking form view model and its loader.
- `src/lib/server/booked-view.ts`: the confirmation view model and its loader.
- `src/lib/server/guest-urls.ts`: guest links, the URL time `hhmm` and the refusal query `?error=…&time=…`.
- `src/lib/server/notice-text.ts`: the heat notice sentences and the duration-limit and sentence helpers of the day rows.
- `src/lib/server/db/queries/calendar.ts`: `getDayData`, the one read of a day's settings, seasons, bookings and blocks, over `dayItemsWindow` from `src/lib/domain/start-times.ts`.
- `src/lib/domain/keybox.ts`: the 24 h keybox cutoff (AD-9), the keybox row's due time and the held-row check, used by the confirmation and the keybox outbox row.

`src/eslint-boundaries.test.ts` lints a snippet for each rule, so `npm test` fails if a rule stops working. Known gap: inside a pure layer, relative imports between its own subfolders (`domain/a/x.ts` → `../b`) are refused; use `#lib/domain/…` there.

## Copy for operator review

Every string the dev agent drafted, with its key, DE and EN, is in one list: the section "Copy not yet in the UX catalogue" of [`epics.md`](_bmad-output/planning-artifacts/epics.md#copy-not-yet-in-the-ux-catalogue). Add a new drafted string there, not here; change a wording in `messages/*.json` and there together.

## Page shell

- **Tokens:** every colour, type role, spacing value and border lives in `src/lib/styles/tokens.css`, taken from the DESIGN.md frontmatter. No hex colour may appear anywhere else in `src/` (checked by `src/lib/styles/tokens.test.ts`). Small text that carries meaning (`body-sm`, `segment`) uses weight 400 instead of 300, per the resolved ambiguity of 2026-11-08.
- **Theme:** the first visit follows `prefers-color-scheme`. The theme switch stores `light` or `dark` in `localStorage.theme`, the only storage key. An inline script in `src/app.html` applies it before first paint, so there is no flash. Once a choice is stored it always wins. The CSP allows this script by its hash, `THEME_SCRIPT_HASH` in `src/lib/server/csp.ts` (Story 5.4): `scripts/vite-config.test.ts` computes the hash of the script in `app.html` and fails until the constant is updated, so a changed script never ships blocked. Without JavaScript the switch stays hidden (it could not work), and the page follows the device setting.
- **Language:** the "DE | EN" links go to `GET /lang/{de|en}?to=<current path and query>`. The route stores the Paraglide cookie (`PARAGLIDE_LOCALE`, the only guest cookie; not HttpOnly because Paraglide also reads it in the browser) and redirects back with 303. Only same-origin paths are accepted as `to`; anything else returns to `/`. This works without JavaScript. `<html lang>` is `de-CH` for German and `en` for English.

### Contrast

Computed by `src/lib/styles/tokens.test.ts` from `tokens.css` (WCAG 2.x relative luminance; translucent `line-strong` composited over the ground). The test fails if any value drops below its floor.

| Role | Floor | Light on background | Light on surface | Dark on background | Dark on surface |
| --- | --- | --- | --- | --- | --- |
| `text` | 4.5:1 | 11.26:1 | 12.27:1 | 14.59:1 | 11.26:1 |
| `muted` | 4.5:1 | 6.03:1 | 6.57:1 | 9.62:1 | 7.42:1 |
| `primary` | 4.5:1 | 6.68:1 | 7.28:1 | 10.42:1 | 8.04:1 |
| `hot` | 4.5:1 | 5.31:1 | 5.79:1 | 7.39:1 | 5.71:1 |
| `cold-start` | 4.5:1 | 6.68:1 | 7.28:1 | 9.41:1 | 7.26:1 |
| `taken` | 4.5:1 | 5.03:1 | 5.48:1 | 7.02:1 | 5.42:1 |
| `error` | 4.5:1 | 6.03:1 | 6.57:1 | 7.55:1 | 5.82:1 |
| `line-strong` (control boundary) | 3:1 | 3.15:1 | 3.23:1 | 3.49:1 | 3.14:1 |
| `focus` (focus ring) | 4.5:1 | 11.26:1 | 12.27:1 | 10.42:1 | 8.04:1 |
| `on-primary` on `primary` | 4.5:1 | 7.28:1 | – | 8.04:1 | – |
| `on-error` on `error` | 4.5:1 | 6.57:1 | – | 7.55:1 | – |

### Keybox instructions: draft for the settings

The keybox email takes its access and return instructions from the settings `keybox_instructions_de` and `keybox_instructions_en` (Story 2.2; edited on `/admin/settings`). Without them the keybox email is not sent. Drafted from the operators' confirmation text of 2026-11-15. The gate code is **not** in the repository: the operators type it into the settings text where it says `[Code]`. The keybox code has its own setting. Story 5.5's readiness check will report instructions that still hold a placeholder in square brackets.

DE:

```text
Eingang: Das Tor zur Badi öffnest du mit dem Veloschloss, Code [Code]. Schliess das Tor hinter dir wieder ab.

Schlüssel: Er liegt im Schlüsselkasten neben der Eingangstür der Sauna (Code oben).

Einheizen: Leer vor dem ersten Einheizen den Aschekasten unter dem Feuerloch. Der Ascheeimer steht in der Garderobe.

Nachher: Verlass Sauna und Gelände pünktlich. Lass den Saunaraum geschlossen, damit die Nächsten es schon warm haben. Schliess die Ofentür gut und stell den Aufgusseimer vor die Tür. Nimm deinen Abfall mit und wisch besenrein. Schliess die Saunatür ab, leg den Schlüssel zurück in den Kasten und schliess das Baditor ab.
```

EN:

```text
Entrance: open the gate to the lido with the bike lock, code [Code]. Lock the gate behind you again.

Key: it is in the keybox next to the sauna's front door (code above).

Lighting the fire: before you light it, empty the ash drawer under the firebox. The ash bucket is in the changing room.

Afterwards: leave the sauna and the grounds on time. Keep the sauna room closed so the next guests find it warm. Close the stove door properly and put the water bucket outside the door. Take your rubbish with you and sweep up. Lock the sauna door, put the key back in the keybox and lock the lido gate.
```

## Time and start-time core

- `src/lib/time` is the only place that converts between UTC instants and Europe/Zurich wall-clock (Temporal, built into Node 26). Instants are ISO text such as `2027-01-12T17:00:00Z`; dates are `yyyy-mm-dd`. Client code must not import it.
- `src/lib/domain/start-times.ts` computes a day's offered start times with their durations and heat state (`offeredStartTimes`) and the heat state of existing bookings (`bookingHeat`). The calendar (Story 1.4) and the book command (Story 1.7) will call this same function, so the calendar never offers a time the command refuses. Callers pass the bookings and blocks of the day before, the day itself and the day after.
- **Heat rule for blocks** (confirmed 2026-11-11): a free start time or booking is hot only if the last booking or block that ends before it is a booking ending exactly one changeover earlier. If a block ends in between, it is a cold start. For a free start time the current changeover counts; for two existing bookings, the changeover recorded on the later-made one.

### Seeded defaults

The first migration after the baseline seeds one `setting` row and one `season` row. **Operating hours 10:00–22:00 and the season 9 January – 30 April 2027 are placeholders** until the admins confirm them (PRD OQ2). Changeover 15 min, pre-heat window 30–40 min and booking horizon 14 days are the PRD defaults. The seed `INSERT`s are written by hand below the generated DDL of `0001_core_tables.sql`; keep them if that migration is ever regenerated.

### Test data

```bash
npm run db:fixtures              # first day of the seeded season
npm run db:fixtures -- 2027-01-12
```

This inserts three bookings and a cleaning block into the dev database, using the current changeover. The bookings get locale `de`, placeholder contact data ("Testgast 1", `testgast1@example.ch`, `+41790000001`, …; the mobile is zero-padded, so it stays valid) and a random public id and submit token like the app makes. It refuses to run with `NODE_ENV=production`, for a date outside every season, and for a day that already has bookings or blocks. Start the app once first, so the database exists.

"Now" is `DEV_NOW` when it is set (the same parsing as the app; a bad value stops the script before it writes anything), otherwise the real time. The bookings are made one minute apart, before now and before the first start: 14:00 (90 min, a lone cold start), 17:00 and one changeover after 18:00 (a hot pair). With the seeded hours the evening after the pair stays free, so the day offers at least one hot start time (19:30 with a 15-minute changeover); when it offers none at this "now" (the day is over or not bookable yet), the script says so. It stops, writing nothing, when a planned booking does not fit the operating hours.

Automated tests share `src/lib/server/test/` (test only): `db.ts` (a migrated in-memory or temp-file database), `rows.ts` (raw booking and block inserts with defaults), `settings.ts` (the seeded settings and season) and `env.ts` (the mocked env). App code must not import it; `fixtures.test.ts` there checks that.

## Calendar day view

- `/` shows today, or the first selectable day when today is not selectable (with the note "Die Saison beginnt am … Hier sind die ersten Tage." when today is in no season), or the season notice before and after the season. `/day/{yyyy-mm-dd}` shows a selectable day; any other date (past, beyond the horizon, outside a season, impossible, malformed) redirects with 302 to the nearest selectable day, or to `/` when there is none. Never an error page.
- `src/lib/domain/calendar.ts` derives the season state (`calendarState`) and the redirect target (`nearestSelectableDay`). `src/lib/server/day-view.ts` builds the view model (`buildDayView`, pure) and loads it (`loadDayView`, with the guest queries in `src/lib/server/db/queries/calendar.ts` and the clock). The page data holds only that view model: pre-formatted times and strings, durations, heat state and taken start/end. No row ids, `created_at`, names or block reasons; the guest queries never select a block's `reason`.
- Taken rows: one per live booking or block that overlaps the day's operating hours, clipped to them. Bookings and blocks look the same.
- Each free row is one link to its booking form, `/book/{date}/{hhmm}`, with a chevron; its accessible name ends in "Buchen." Taken rows are not interactive.

### Arrival time and the notice (Story 1.6, AD-24)

- `src/lib/domain/notice.ts` holds the one canonical notice value: `{ heat: 'hot' | 'cold', earliest, latest }`. Hot: both are null. Cold: `earliest` is start − pre-heat max, moved later to the latest point at which the wagon is free again: a booking's end plus **the changeover recorded on that booking**, or a block's end. Only bookings and blocks that end at or before the start count. `latest` is start − pre-heat min, or null when `earliest` is at or after it (the window collapsed; equal counts too, so a block ending 17:30 before an 18:00 cold start gives one arrival time, 17:30). A block ending exactly at the start gives "Nur 0 Minuten zum Einheizen: komm um 18:00 …", as the PRD has it. The arrival may fall before operating hours.
- The shared types and heat state (`Booking`, `Block`, `Settings`, `freeHeat`, `bookingHeat`) live in `src/lib/domain/heat.ts`, so the imports go one way: `heat` ← `notice` ← `start-times` (which re-exports them). `freeNotice` (free start times, with the current changeover deciding hot or cold) and `bookingNotice` (existing bookings, using `bookingHeat`) share `arrivalFor`. Every `OfferedStartTime` carries its `notice`, so the calendar and the book command use the same value.
- `serializeNotice` writes exactly `{"heat":…,"earliest":…,"latest":…}` in that key order, e.g. `{"heat":"cold","earliest":"2027-01-12T16:45:00Z","latest":null}`. `parseNotice` validates it (throws on anything else) and round-trips it. `noticeEquals` is the only notice comparison in the codebase.
- "Already past" and the minutes to heat are never part of a notice. The day view derives them at render time from the notice, the start and `now`:
  - past (`now` after `latest`, or after `earliest` when collapsed): "Komm so bald wie möglich und heiz ein. Zum Start ist die Sauna noch nicht ganz heiss.";
  - collapsed: "Nur {n} Minuten zum Einheizen: komm um 17:45. Die Sauna wärmt dann noch auf.", n being the whole minutes from `earliest` to the start;
  - otherwise: "Niemand vor dir: komm zwischen 17:20 und 17:30 und heiz ein."
- Neither a collapsed nor a past arrival is an error: the row keeps the normal cold-start styling and stays bookable. A duration limit is joined in front ("Nur 60 Min. · Niemand vor dir: …"). Screen readers hear time, state and notice: "18:00, Kaltstart. Niemand vor dir: komm zwischen 17:20 und 17:30 und heiz ein."
- The pre-heat window comes from the `setting` row (`preheat_min_min`, `preheat_max_min`, seeded 30–40).
- `cold_notice_short` has a drafted singular; the plural and the other two notices are the EXPERIENCE.md copy.

### Browsing days (Story 1.5)

- Layout, top to bottom: season note → heading row (`h1` left, "Vorheriger Tag" / "Nächster Tag" arrows right, wrapping below the heading when narrow) → strip row ("Heute" link, then the date strip) → a polite status region → the empty line → the start-time list (`#times`).
- The date strip (`DateStrip.svelte`) shows every day from today to the end of the horizon: 44 px cells over a `line-strong` baseline, the selected day in weight 600 with a 2 px `primary` underline. Selectable days are links to `/day/{date}`; days outside a season are muted, struck through, not links, and named "Mittwoch, 13. Januar, nicht buchbar" for screen readers. The arrows go to the neighbouring selectable day and skip such gaps; at the ends they are disabled buttons. "Heute" links to `/` and is hidden when the view already shows the home day (today, or the first selectable day).
- Everything is a plain link, so the strip, arrows and "Heute" work without JavaScript, and Back works. With JavaScript, SvelteKit's client navigation selects the target cell at once, dims the list with `aria-busy="true"`, shows "Lädt …" in the status after 1 s, and announces the day's status line on arrival ("Mittwoch, 13. Januar: 4 freie Zeiten") when the pathname changed. Nothing is announced on page load, on hash links or when the same day is opened again. The status line keeps its height, so nothing shifts; on a day with an empty line the arrival status is announced but not shown, so the sentence does not appear twice. Day links keep the scroll position and focus (`data-sveltekit-reset="false"`, which replaces `noscroll`/`keepfocus` in SvelteKit 3); if the focused control is gone after a switch, focus moves to the `h1`.
- The client decisions (which strip day to select while loading, whether to announce, the skip link target) live in `src/lib/day-nav.ts`, plain TypeScript with unit tests.
- No free start time left: today shows "Für heute sind alle Zeiten vorbei. Morgen geht's weiter." when not even an empty day would offer a time now; otherwise "An diesem Tag ist alles belegt. Schau dir einen anderen Tag an." Taken rows stay below the line.
- Only the strip scrolls horizontally. It scrolls itself (never the page) to keep the selected day in view; smooth, or a jump on first render and under reduced motion.
- The skip link "Zu den Zeiten" targets `#times` on day views (past the strip), `#main` elsewhere.
- The view model's links are root-relative (`/day/{date}`, `/`), typed as `ResolvedPathname`. `resolve()` is not used on the server because it returns request-relative paths during SSR (`../../day/…` for a `__data.json` load). This relies on the app having no base path.

### The one clock and `DEV_NOW`

`src/lib/server/clock.ts` is the only code that reads the current time. In development you can set `DEV_NOW` to a UTC ISO instant to try the season states, for example:

```bash
npm run db:fixtures -- 2027-01-12
DEV_NOW=2027-01-12T09:00:00Z npm run dev   # inside the season, 10:00 on 12 January
DEV_NOW=2026-12-20T09:00:00Z npm run dev   # before booking opens
DEV_NOW=2026-12-28T09:00:00Z npm run dev   # booking open, season not begun
DEV_NOW=2027-05-01T09:00:00Z npm run dev   # after the season
```

`DEV_NOW` is fixed (time does not move) and is refused when `NODE_ENV=production`.

### Client time guard

`src/lib/time` uses Temporal, which iOS Safari lacks, so it must never reach the browser: the view model carries every date and time pre-formatted. `scripts/client-time-guard.ts` is a Vite plugin that fails the client build if any client chunk includes a module from `src/lib/time` or the string `Europe/Zurich`. It does not search for the word `Temporal`, because SvelteKit's devalue names `Temporal.Instant` and friends in its own client code. Tested by `scripts/client-time-guard.test.ts`, and once by hand: importing `#lib/time` into `DayView.svelte` fails `npm run build`.

## Booking (Story 1.7)

### Flow

1. A free row links to `/book/{yyyy-mm-dd}/{hhmm}`. The form (`src/lib/server/book-view.ts`, `BookForm.svelte`) shows the booking summary (back link, start time, state badge, the row's notice), duration (the durations the operators offer, each option named "90 Minuten, bis 19:30"; unavailable ones are disabled radios with one note why), the price of the chosen duration, the contact details (first name, last name, address, postal code and place side by side, email, mobile; all required), three required checkboxes (18 or accompanied, privacy statement read, terms accepted; the links open the website in a new tab), the line "Ich buche verbindlich für 18:00 Uhr zum Preis von 35 CHF.", and "18:00 buchen" last. The prices are a setting (card Buchungsdauer); a duration without one shows none. Duration preselection: `?d=` when offered, else 60 when offered, else the shortest offered.
2. A stale form (the time is taken or has begun when the form loads) redirects straight to the day with the matching message. A URL that names no real time (bad `hhmm`, a time skipped by the spring clock change) goes to the day, a bad date to `/`; the action does the same for a post to such a URL.
3. The form posts to its own `default` action. `src/lib/schemas/booking.ts` (Valibot) validates it, the same schema the client runs. Invalid fields → `fail(400, { errors, values })`: error keys plus the typed values, a summary at the top ("2 Angaben fehlen oder stimmen nicht."), focus on the first invalid field (`autofocus` without JavaScript).
4. `createBooking` (`src/lib/server/commands/create-booking.ts`) runs in one `BEGIN IMMEDIATE` transaction on the raw connection (`db.$client.transaction(…).immediate()`). Inside it, it looks up the submit token first (a resubmit returns the existing public id), then refuses `past` when the start has begun, reads settings, seasons, bookings and blocks fresh, and accepts only a start and duration that `offeredStartTimes` offers (`conflict` otherwise). It records the current changeover, `created_at`, `season_id`, the locale at submit, the normalised contact data, a fresh public id and the submit token. Malformed input → `invalid`. It never throws for these outcomes. A token whose booking an admin has since deleted gets `conflict`, never the deleted booking's id. A lock-wait timeout (`SQLITE_BUSY` after the busy timeout) is the one error the action catches: it answers `fail(503)` so the form shows "Das hat nicht geklappt …" with the input kept; any other error stays a 500.
5. Success → 303 to `/booked/{publicId}?new=1` (plus `&changed=1` when the notice changed, Story 1.8): the confirmation. An unknown or malformed id is a 404 in the guest layout (`src/routes/(guest)/+error.svelte`), revealing nothing.
6. `conflict` and `past` → 303 to `/day/{date}?error=conflict|past&time=hhmm`. The day rebuilds fresh with the message first in `main` (`role="alert"`, focused on load via `autofocus`, which SvelteKit also honours after a client navigation) and `<title>` prefixed "Fehler: ". This is the same with and without JavaScript; with `use:enhance` the redirect is followed the same way. If the day is no longer selectable, its redirect to the nearest day carries `error` and `time` along. With JavaScript, once the message is shown, `error` and `time` are dropped from the address (shallow replace), so a reload, bookmark or language switch does not show it again.

### Ids, guest data and privacy

- Public ids and submit tokens are `crypto.randomBytes(16)` as base64url (22 characters, `src/lib/server/ids.ts`), unique in the database. The schema and the command share one pattern for them (`RANDOM_ID`). Every form load makes a fresh token. Row ids never reach a guest page.
- Name, address, email and mobile never go into a URL, cookie, redirect or log. The only query parameters in the flow are `d`, `p`, `error`, `time`, `new` and `changed`. The form and the confirmation are sent with `cache-control: private, no-store`; the confirmation and the error page carry `noindex`.
- With JavaScript, the contact details (only those, never the checkboxes) are kept in `sessionStorage` under `sauna-booking.contact`, written on input and on submit and read to prefill empty fields, so a conflict or a language switch does not re-ask. They are removed once a booking succeeds. The only other entry is the pending submit token (both described under Story 1.10).

### Validation (AD-16)

- First name, last name, street and place: trimmed, 1–100 characters each, no control characters (U+0000–U+001F, U+007F). First and last name are stored together in `booking.name`. Postal code: 2–10 letters, digits, spaces and hyphens, so foreign ones pass. Checkboxes: must be `on`; they are not stored, as no booking is made without them. Email: trimmed, checked as an email, at most 254 characters. The inputs carry matching `maxlength` (100, 254, and 32 for the mobile). Mobile: at most 32 characters as typed; separators (spaces, hyphens, dots, slashes) are dropped, then `079 123 45 67`, `+41 79 …`, `0041 79 …` and `+41 079 …` become `+41791234567`; another `+`/`00` international number is accepted as 8–15 digits and stored as `+…`. Duration and the token outside their allowed values are `form_invalid` (crafted input).
- Errors are message keys (`field_required`, `text_too_long`, `text_invalid`, `postal_code_invalid`, `email_invalid`, `mobile_invalid`, `consent_required`, `form_invalid`). The server result is authoritative.
- On the client, a field with content is checked on blur; an error clears as soon as the field is right again. Field errors are not announced live; they are tied to the input with `aria-describedby` and `aria-invalid`. Pressing the button skips the blur check, so an error line appearing under the last field cannot move the button away and swallow the tap; the submit checks everything anyway.

### Place from the postal code

- `GET /places/{postalCode}` answers `{ places }` for a Swiss (or Liechtenstein) postal code, from swisstopo's public search service (`api3.geo.admin.ch`, no key; `src/lib/server/postal-places.ts`). The server asks, not the browser: the CSP stays at the own origin and swisstopo sees only the four digits. Answers are kept in memory; the request times out after 3 s.
- One place is filled in, several are offered as suggestions. A place the guest typed is never replaced. On any failure the answer is empty and the guest types the place.

### Submitting with JavaScript

- One tap submits. While sending, the button reads "Wird gebucht …" with `aria-disabled="true"` and keeps focus, further taps are ignored, and a polite status says the same. After 15 s it says "Das dauert gerade länger. Bitte warte noch, wir buchen nicht doppelt."
- A repeated failure shows its message again, refocused and announced anew.
- A network or server failure shows "Das hat nicht geklappt, die Buchung ist nicht gespeichert. Versuch es bitte nochmal." at the top of the form, focused, with "Fehler: " in the title. The submit token stays, so a retry after a lost response returns the booking that did go through instead of booking twice.
- Changing the duration mirrors it into `?d=` with a shallow `goto(…, { shallow: true, replace: true })` (SvelteKit 3's replacement for the deprecated `replaceState`). In SvelteKit 3 a shallow update leaves `page.url` alone and sets `page.shallow.url`, so the language switch reads `page.shallow?.url ?? page.url` and keeps them.

### Schema

Migration `0002_booking_contact.sql` adds `party_size` (1–6), `locale` (`de`/`en`), nullable `name`, `email` and `mobile`, and unique `public_id` and `submit_token` to `booking`. drizzle-kit rebuilds the table; the copy statement was edited by hand so rows from before the migration (development data only) get party size 1, locale `de`, no contact data and random 128-bit hex ids. Keep that edit if the migration is ever regenerated.

Migration `0014_booking_address.sql` adds nullable `street`, `postal_code` and `city`. Bookings from before it have none; the admin detail shows a dash.

## Confirmation with the notice at booking (Story 1.8)

### The notice at booking

- The booking form carries the notice it displays as a hidden `notice` field: the canonical JSON from `serializeNotice` (`BookView.noticeToken`). The schema only checks that the field is there and at most 200 characters; the action parses it with `parseNotice`. A missing or malformed token is `form_invalid` (400, input kept, nothing booked). The form shows it as the form-level "Das hat nicht geklappt …" message, never at the hidden field.
- `createBooking` takes it as `displayedNotice`. Inside its `BEGIN IMMEDIATE` transaction the booking's notice is the `notice` of the matching `offeredStartTimes` entry. It is stored as `serializeNotice(…)` in both `booking.notice_at_booking` and `booking.last_told_notice`, and the result says `changed: !noticeEquals(stored, displayed)`. A token that differs still books. A resubmit returns the existing booking and compares its stored notice at booking with the resubmitted token, so a retry gets the same answer (`false` when no notice is stored).
- `notice_at_booking` is never updated after insert. The trigger `booking_notice_at_booking_immutable` (migration 0003) aborts any update of a value that is set; a row without one (development data from before 0003) may still get one. `last_told_notice` will move with the heat-change emails (Epic 2).
- The action redirects with `?new=1`, plus `&changed=1` when the notice changed. These one-time flags are not guest data. With JavaScript the page drops them from the address after the first render (shallow replace, `withoutBookedFlags` in `src/lib/day-nav.ts`), so a reload counts as a revisit. Without JavaScript they stay, and a reload still shows the "just booked" page.

### The page

- `src/lib/server/booked-view.ts` builds the view model from `getConfirmation`, which selects only start, duration, `created_at`, the notice at booking and the admin contact. The page data holds only pre-formatted strings derived from the date, start, duration, notice at booking, keybox time and admin contact: no name, email, mobile, row id or `created_at` (checked in `server.test.ts`).
- Layout (DESIGN.md `confirmation`): eyebrow date, "Gebucht!", the large state badge with the notice sentence, the "changed" or "revisit" line, then below a hairline the keybox sentence and a details list (Wann, Absagen), then "Weitere Zeit buchen" and "So funktioniert's". The large badge uses button type and is not uppercased, since it carries a whole sentence.
- Badge: hot "Schon heiss um 18:15.", cold "Kaltstart: komm zwischen 17:20 und 17:30 und heiz ein." A collapsed window or an arrival already past uses the row texts behind "Kaltstart: ", starting lower-case ("Kaltstart: nur 15 Minuten …"). "Past" is judged at the booking's `created_at`, because the badge shows the state at booking. Neither is styled as an error.
- "Das hat sich gerade geändert." shows only with `new=1&changed=1`. "So stand es bei der Buchung. Änderungen schicken wir dir per Mail." shows on every visit without `new=1`.
- Keybox sentence: the email goes out at start − 24 h of real time (AD-9), so 10:00 on Sunday 28 March 2027 gives "am Sa 27. März um 09:00". Booked at or after that time, or once it has passed, the line reads "Der Schlüsselcode ist schon unterwegs in dein Postfach."
- A booking row without a stored notice (development data from before migration 0003) shows no badge.

### Admin contact

Migration `0003_booking_notice.sql` adds `setting.admin_contact` and seeds it with **`platzhalter@sauna-luegisee.ch`, a placeholder that must be replaced by the admins' real address before launch (Story 5.5)**. Admins will edit it in Epic 3. The seed `UPDATE` (only when the value is NULL or blank, so it is idempotent) and the immutability trigger are written by hand below the generated DDL; keep both if the migration is ever regenerated. The `mailto:` link encodes the address (keeping the `@`). `npm run db:fixtures` stores each fixture's notice as it stood when it was made (only the bookings before it count).

## Content pages: So funktioniert's, Datenschutz, Impressum

Since 2026-12-06 the app has no content pages of its own: "So funktioniert's", the privacy statement and the imprint are the website's (decided by the operators; Story 1.9's pages and their `[PLATZHALTER]` slots are gone). `src/lib/content/website.ts` holds the three addresses:

| Link | Goes to |
| --- | --- |
| So funktioniert's (footer, confirmation page) | `https://luegiseesauna.ch/#ablauf` |
| Datenschutz (footer; booking form "Mehr dazu im Datenschutz", in a new tab so the form keeps its input) | `https://luegiseesauna.ch/datenschutz.html` |
| Impressum (footer) | `https://luegiseesauna.ch/impressum.html` |

- The old paths `/info`, `/privacy` and `/imprint` redirect there permanently (308), for older links and bookmarks.
- The website is German only, so English guests read these pages in German.
- The website's privacy statement must cover the booking app (name, email, mobile, the 30-day deletion after the season, the nightly backups, the language cookie). That is the operators' text on the website, not in this repository.

### Footer contact

- The footer shows the admin contact after Impressum: a `mailto:` link with the address as its visible text, 44 px high and muted like the other links. Screen readers hear "Kontakt: " / "Contact: " first (a visually hidden label inside the link).
- The guest layout load (`src/routes/(guest)/+layout.server.ts`) reads it with `getAdminContact`, which selects only `setting.admin_contact` of row 1. A missing or blank address shows no contact link. If the read fails, the error is logged and the footer shows no contact link, so every guest page still renders.
- `src/lib/mailto.ts` (`mailtoHref`) encodes the address for the href (keeping the `@`); the confirmation's cancel line uses the same helper.

## Epic 1 hardening (Story 1.10)

### Resume after a lost response

- The booking form stores the submit token it sends, with its path, in `sessionStorage` (`sauna-booking.pending`, one entry: the latest submit). If the guest reloads the form on the same path while the time is still free, the form sends the stored token instead of the server's fresh one, so a retry stays idempotent.
- If the booking did go through but the response was lost, a reload or a language switch of the form redirects to `/day/{date}?error=conflict&time={hhmm}` (the time is now taken), or with `error=past` once the start has passed. With JavaScript, the day page sees that the pending path is `/book/{date}/{hhmm}` and POSTs `{ submitToken }` as JSON to `/booked` (`src/routes/(guest)/booked/+server.ts`). A live booking answers `200 { href: "/booked/{id}?new=1" }` and the page replaces itself with the confirmation. An unknown or deleted booking answers a bare 404 (a malformed body a bare 400): the conflict message stays and the pending entry is dropped. A network error keeps it for the next reload. The message stays as rendered until the lookup answers.
- The token is a 128-bit capability equal to resubmitting the form, so the lookup exposes nothing new. It goes only in the POST body, never in a URL, cookie or log; the answer is `private, no-store`. `GET /booked` answers 405.
- Any redirect answering the form's own submit clears the pending entry: the server has answered that token, so nothing is lost (and a token whose booking an admin deleted is not sent again). After a booking (the form's redirect to `/booked/…`, or a resume) the contact details (`sauna-booking.contact`) are removed too, so a shared device does not prefill the next guest's form. A resume clears storage before it navigates, and falls back to a full page load if the client navigation fails.
- A resume that started before the guest navigated elsewhere (even away and back to the same day) does not move them: the entry stays for the next reload.
- **Known limits:** `sessionStorage` is per tab, so a new tab or window does not resume. When the reload lands on a day that is no longer selectable, the refusal query is dropped (A4) and there is no resume either. The confirmation email (Epic 2) covers both.
- The client storage helpers, like the server view models, use root-relative paths (`/book/…`, `/booked`): they assume the app has no base path.
- Every `sessionStorage` access is wrapped in try/catch: without storage the pages work as before, only without prefill and resume. Without JavaScript nothing changes. The helpers are in `src/lib/day-nav.ts` (unit-tested).

### Root 404 and favicon

- `src/routes/(guest)/[...path]/+page.server.ts` throws a 404 for any path no other route matches, so it renders `(guest)/+error.svelte` inside the guest shell (header, footer with the contact) in DE and EN instead of SvelteKit's bare English page. `/admin` gets the same 404 until Epic 3 adds its routes.
- `src/routes/+error.svelte` is the fallback for errors outside the guest layout (for example when the guest layout's own load fails): header, the same message and calendar link, `noindex`, no footer.
- `static/favicon.png` (64 px, the Lueg i See Sauna logo) and `static/apple-touch-icon.png` (180 px) are linked from `src/app.html`; `static/favicon.ico` (32 px) answers browsers that ask for `/favicon.ico` (Story 5.7).

### Other fixes

- The confirmation reads the admin contact with `getAdminContact` (trimmed, row 1, blank as none), like the footer.
- A refusal (`?error=&time=`) on a day that is no longer selectable is dropped on the redirect to the nearest day: its time belongs to another day.
- The skip link reads "Zum Inhalt" / "Skip to content" where it targets `main`; day pages keep "Zu den Zeiten".

## Keybox email (Story 2.2)

### Setting the keybox code and instructions in development

The access and return instructions (DE and EN) are set on `/admin/settings` since Story 3.7, the keybox code since Story 3.8 (the Schlüsselbox-Code card). For a quick dev setup you can still set them in the dev database by hand, for example with the `sqlite3` CLI:

```sh
sqlite3 data/dev.sqlite "UPDATE setting SET
  keybox_code = '4711',
  keybox_instructions_de = 'Die Box hängt links an der Tür.

Leg den Schlüssel danach wieder in die Box.',
  keybox_instructions_en = 'The box hangs to the left of the door.

Put the key back in the box afterwards.'
WHERE id = 1;"
```

- All three settings start NULL (migration `0005_keybox_settings.sql`). NULL or blank after trimming counts as unset.
- **Until the code and the instructions in a booking's language are set, its keybox row is held:** it stays `pending`, the worker skips it and logs `[worker] outbox <id> keybox held missing=<setting>` once (again only if the missing setting changes), and it expires at the start. Once set, the next tick (about a minute) sends it, even late.
- In the instructions, a blank line starts a new paragraph and a single newline is a line break.
- The code is frozen on the row at claim (`snapshot_keybox_code`): changing it later never resends an accepted email. The instructions are read at send time; if they are blanked between claim and send, the row goes back to `pending`, held.
- The keybox row waits for its booking's confirmation while that is still open or in flight, so the confirmation always goes out first.

## Refused and stuck sends (Story 2.4)

- `sendProblems(entry, now)` in `src/lib/domain/call-list.ts` derives, per booking, the rows that make it **call required** (`keybox_refused`, `keybox_expired`, `keybox_overdue`, `warning_refused`, `warning_expired`, and `warning_overdue` since Story 2.5) and the other unresolved refusals, each ordered by row id. `callList(feed, now)` turns the whole feed into the bookings with a problem, ordered by start, then booking id. `getSendProblemRows(now)` builds the feed; it reads no contact data and no keybox code.
- **Bookings drop off the call list once they start** (AD-21): the feed holds only live bookings that have not started. Rows expire only at the start, so `keybox_expired` and `warning_expired` do not come out of the feed today; they stay in the core as a safety net.
- A keybox row that has not gone out is overdue 15 minutes (`KEYBOX_OVERDUE_MIN`) after its original due time, `keyboxDueAt(start, createdAt)`, not after `outbox.due_at`, which every retry moves forward. **The overdue time is clamped to at most 5 minutes before the start (`KEYBOX_OVERDUE_BEFORE_START_MIN`), and never before the due time.** This clamp is what keeps a booking made shortly before its start on the call list before it drops off.
- A held keybox row (a setting missing, still `pending`) is overdue like any other: the admin must call the guest.
- "Latest" means highest row id. A heat row written before Story 2.5 that expired unclaimed has no urgent flag and counts as not urgent.
- Migration `0007_outbox_resolved.sql` adds `outbox.resolved_at`. Only mark called (Story 3.6) writes it; a resolved row never raises an entry again. Nothing displays the call list yet (Epic 3).

## Epic 2 hardening (Story 2.5)

- **Worker health.** `worker_heartbeat.beat_at` is the last tick whose drain did not throw: an old one means the worker stopped or cannot reach its database. It does not say mail goes out, because a transient SMTP failure is a recorded outcome, not an error. So migration `0008_heartbeat_failing_since.sql` adds `failing_since`:
  - Each send outcome writes it in the same transaction: a `transient_failure` sets it (if unset) to the outcome time, an `accepted` send clears it, a `refused` one leaves it alone. Without a heartbeat row nothing is written (no row already reads `stale`).
  - The drain's last claim clears it once no row is left in `transient_failure`, so retries that end expired, cancelled, superseded, refused or held do not leave it stuck.
  - **It is a coarse, installation-wide signal:** one recipient's deferrals (e.g. a greylisting server) can set it, and any one accepted send clears it.
  - `workerHealth(getHeartbeat(), now)` in `src/lib/domain/worker-health.ts` returns `stale` (no row, or `beat_at` at least 5 minutes old, `HEARTBEAT_STALE_MIN`), `failing` (`failing_since` at least 15 minutes old, `SEND_FAILING_MIN`) or `ok`; `stale` wins. The admin home shows it in Epic 3.
- **Held keybox row.** The keybox claim cancels the booking's open heat-change rows. If the row is then held (a setting was unset before the send), `releaseHeldKeybox` enqueues heat changes again in its own transaction, so a pending warning is not lost while the keybox email waits. The worker logs `[worker] outbox <id> keybox held heat_change=<action>`.
- **Retrying keybox row.** A keybox row in `transient_failure` also ends heat-change mail (`endsHeatChangeMail`): every retry re-freezes the current notice. Only a `pending` keybox row lets heat changes through. A retrying keybox row whose setting is unset is held by the claim: back to `pending`, and heat changes are enqueued again the same way.
- **Call list.** A heat-change row carries `snapshot_urgent` from its upsert on (the claim re-freezes it). `sendProblems` reads the latest heat-change row of any urgency:
  - urgent and `refused`/`expired` gives `warning_refused`/`warning_expired`;
  - urgent and still not sent (`pending`, `in_flight`, `transient_failure`) from `start − (pre-heat maximum + 20 min)` (`WARNING_OVERDUE_MARGIN_MIN`; 60 minutes with the default 30–40 window) gives `warning_overdue`. The feed carries the pre-heat maximum setting.
  - An urgent change enqueued inside that window is call required at once, before its settle delay ends: a late urgent change should be phoned. An `in_flight` urgent row past the window counts as overdue until its send outcome is recorded.
  - A newer non-urgent row (good news, or a change cancelled at recheck or by the keybox claim) supersedes an older urgent one: no call from the warning, and an older refused row is listed under refusals only. The keybox rules still apply, e.g. a refused keybox row still raises `keybox_refused`.

## Mail from luegiseesauna.ch (Story 5.2)

- **A failed send is classified by the SMTP step it happened in** (`classifySendError` in `src/lib/server/mail/transport.ts`, nodemailer's `command`). It is `refused` only when the server rejects this recipient or this message: a 5xx at `RCPT TO` or `DATA`, or a recipient rejected in the result. Everything before (connection, TLS, `AUTH`, `MAIL FROM`), any 4xx and anything unexpected is `transient_failure`. A wrong SMTP password (535 at `AUTH`) or sender (553 at `MAIL FROM`) is a problem of the installation, not of the guest: the rows retry with the Epic 2 backoff, `failing_since` is set, the admin home warns after 15 minutes, an overdue keybox or urgent warning still reaches the call list (AD-21), and the next retry after the fix sends. Before this story any 5xx was `refused` for good, and every confirmation and keybox email of such an outage was lost. The transport sets `forceAuth`: a server that offers no `AUTH` fails at the login (transient) instead of getting the mail unauthenticated and refusing every guest at `RCPT TO`. **Limit:** a server that reports a wrong sender, a full quota or an outbound spam block only at `RCPT TO` or after `DATA` makes those sends `refused` (deploy notes, "Mail", step 4).
- The reason stays `smtp <code>` or an error code such as `EAUTH` or `ESOCKET` (nodemailer reports a refused connection and a broken TLS handshake as `ESOCKET`); never the server's text, an address or a password.
- **`npm run mail:test -- <address>`** (`scripts/mail-test.ts`, the work in `scripts/mail-test-run.ts`) sends one test email in German and English (`renderTestEmail`, `src/lib/server/mail/test-email.ts`) through the transport the app uses and prints `accepted`, `refused` or `transient` with the reason; exit 0 only for `accepted`. It writes no outbox row and no booking, prints no value of the env, and sets no `Reply-To`. Outside production it writes `0-mail-test-<time>-<random>-1.eml` to the local sink, so a second test email keeps the first. A transport that cannot be created or a send that throws prints the fixed `transient` lines, never a stack. In production it runs in the container like `set-admin-password`: `docker compose exec app npm run -s mail:test -- <address>` (deploy notes, "Mail").
- **Tests** run against a fake SMTP server on 127.0.0.1 (`src/lib/server/test/fake-smtp.ts`, `node:net`) that answers each step as told, so the classification is checked against real nodemailer over a real socket. It has no certificate: `withoutStartTls()` lets the transport skip STARTTLS, and the tests with STARTTLS required check that a missing or broken TLS start is transient. Nothing connects to a real mail server.

## Admin sign-in (Story 3.1)

### The admin password

The shared password is set with a CLI that reads it from stdin. Only its argon2id hash goes into `setting.admin_password_hash`:

```bash
npm run set-admin-password                 # asks twice, with no echo
printf '%s\n' "$PW" | npm run set-admin-password   # or piped (one trailing newline is dropped)
npm run set-admin-password -- --reset      # replace it: also deletes every admin session
```

- It needs at least 12 characters. It refuses to replace an existing hash without `--reset`, and then stores nothing (exit 1).
- The password is never an argument or env value. It is never echoed, logged or printed. The command takes only `--reset`.
- It reads the app env through `src/lib/server/env.ts`, so it needs what the app needs: in development `DATABASE_PATH` and `GUEST_KEY_SECRET` (from `.env`), in the production container the full production env, which `docker compose exec app npm run set-admin-password` already has (Epic 5). It applies the migrations first, so it also works before the first start.
- It refuses a password with a line break or any other control character (one trailing line break of piped input is dropped first). On the terminal prompt, arrow keys and other escape sequences are ignored. A failure prints one short line, never a stack trace: "The database is busy. …" on a lock timeout, else "The password could not be stored.".
- The password is normalised to Unicode NFC before hashing and verifying, so a decomposed "ü" from a terminal matches the browser's.
- It prints "Admin password set." for a first password and "Admin password replaced. Signed out sessions: N." when `--reset` replaced one.
- Until a password is set, every sign-in fails with the wrong-password message, and the app logs `[admin] sign-in refused: no admin password is set. Run \`npm run set-admin-password\`.`

### Sessions and the guard (AD-10, AD-11)

- Migration `0009_admin_session.sql` adds `setting.admin_password_hash`, `booking.reply_done_at` (for Story 3.4; a plain `ALTER TABLE ADD` without a CHECK, so `booking` is not rebuilt) and `admin_session(id, created_at, expires_at)` with instant GLOB checks.
- The sign-in command (`src/lib/server/commands/admin-session.ts`) checks the password with argon2 outside the transaction. Inside the transaction it reads the hash again, so a password reset during the check wins, and inserts a session. The session id is `randomId()` (128 bits). It is stored as is and expires 30 days after its last use.
- The cookie is `admin_session`: `Path=/admin; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`. It is the only cookie besides the language cookie. Safari may refuse a `Secure` cookie on plain `http://localhost`; use Chrome or Firefox in development.
- `src/hooks.server.ts` runs the guard first (`sequence(guard, paraglide)`). Every `/admin` path except `/admin/login` needs a valid session. The guard decodes the path the way the router does, so `/%61dmin` is guarded too, and it also checks the route id.
  - Without a cookie, the request gets a 303 to `/admin/login?to=<path and query>`. No route code runs.
  - With an unknown or expired session, the cookie is deleted and the redirect adds `expired=1` ("Bitte melde dich wieder an.").
  - A valid session is extended (row and cookie) and set as `locals.adminSession`. Every `/admin` response gets `cache-control: private, no-store`.
- `safeReturnTarget` (`src/lib/server/admin-auth.ts`) accepts only a same-origin path under `/admin` (normalised, so `/admin/../x` is refused). It refuses the sign-in and sign-out paths, backslashes and control characters. Anything else goes to `/admin`.
- Sign-out is `POST /admin/logout`, a form styled as the last nav tab: a GET link could be preloaded. It deletes the row, clears the cookie and redirects to sign-in. With no or an ended session the guard just clears the cookie and redirects to plain `/admin/login` (no "Bitte melde dich wieder an."); a lock timeout on the delete still signs the browser out.
- A lock timeout during the guard's session check answers 503 with "Das hat nicht geklappt. Nichts wurde geändert. …" (never cached) instead of a 500. Each sign-in also deletes ended session rows.

### Rate limit (FR-15)

`src/lib/domain/sign-in-limit.ts` is the pure gate. The `Map` of records per client network lives in the sign-in command, in memory, so a restart resets it. The network is the IPv4 address or, for IPv6, the /56 (`src/lib/server/client-network.ts`): one IPv6 connection can use a new address for every try. From the 5th failure on, the next try is allowed only 60 s after the last failure. It is refused as `rate_limited` with `retryAt` and is not checked. A correct password deletes the record. Records are dropped 15 minutes after their last failure. A try is counted before the slow verify, so parallel tries cannot slip past the gate; if the session insert then throws, the record is put back. The map holds at most 10,000 records: past that, expired ones are pruned, then the oldest evicted (a full prune also runs at most once a minute). **Behind Caddy the client address is the proxy's unless adapter-node's `ADDRESS_HEADER`/`XFF_DEPTH` are set (Epic 5): without them every client shares one record, and wrong tries slow everyone's sign-in to one a minute.** The sign-in page then shows "Zu viele Versuche. …" and disables the button until `retryAt`, using a timer; without JavaScript, a reload brings the button back.

### Booking limits

Against scripts that book every start time or flood a mailbox with our emails (security audit, December 2026); no captcha. `src/lib/domain/booking-limit.ts` holds the numbers, `createBooking` checks them inside its transaction, after the offer check:

- one guest (same email in any case, or same mobile): at most 5 upcoming live bookings;
- one client network (IPv4 address or IPv6 /56): at most 10 bookings an hour, counted in memory, so a restart resets it;
- everyone together: at most 60 bookings an hour, deleted ones included, counted in the database.

A refused booking is `rate_limited` with `limit` `guest` or `busy`; the action answers 429 and the form keeps the input and says why. A resubmit of a booking already made always gets its confirmation. The form also has a field no guest sees (`TRAP_FIELD`): a post that fills it in is answered like any crafted form (400). Once 60 bookings came in within 24 hours, the admin home asks the admins to check that they are real.

The limits slow a script down, they do not stop one with many addresses and invented guests: that needs a confirmed email address.

### Admin shell and home

- `src/routes/admin/(portal)/+layout.svelte` holds the app header, the nav (Übersicht · Buchungen · Blocks · Einstellungen · Auswertung · Abmelden) and `main`, capped at `--admin-max`. Nav hrefs live in `src/lib/admin-nav.ts`. Buchungen opens the admin day view (Story 3.2), Blocks the blocks list (Story 3.5), Einstellungen the settings (Story 3.7); the target behind Auswertung comes with a later story and is a 404 until then.
- The Übersicht tab carries two badges: a phone icon with the call-list count and a mail icon with the reply-reminder count. Each shows "0" when empty and has a hidden singular/plural text. The counts come from `loadNavCounts` (`src/lib/server/admin-view.ts`):
  - calls: `deriveCallList(getCallFeed(now), now).length`;
  - replies: `countReplyReminders()` (`deleted_at IS NOT NULL AND reply_done_at IS NULL AND email IS NOT NULL`).
- The admin home has the `h1` "Übersicht" (visually hidden, as in the mockup) and the worker warning from `workerHealth`:
  - no heartbeat: "Der Versand läuft nicht.";
  - `stale`: "Der Versand läuft seit 09:55 nicht.";
  - `failing`: "Seit 09:45 geht keine Mail raus. …".
  The time is the clock time when it falls on today, else "Mo 11. Januar, 22:30". Below the warning is the empty two-column grid (two columns from 1024 px).

### Call list core (AD-21)

`deriveCallList(feed, now)` in `src/lib/domain/call-list.ts` derives the call list from `CallFeedEntry` (the send-problem entry plus `lastTold` and `current` notices). It is never stored.

- It drops bookings that have started.
- Trigger (a): only while the latest keybox row is in the keybox phase (`isKeyboxPhase`: accepted, refused, expired), `classifyHeatChange(lastTold, current)`. `urgent` is `call_required` and `good_news` is `optional`.
- Trigger (b): `sendProblems(…).callRequired` is `call_required`, with its reasons.
- Each booking gets one entry, and `call_required` wins. The list is ordered `call_required` first, then by start.
- `getCallFeed(now)` (`src/lib/server/db/queries/admin.ts`) reads each day once and selects no contact data. Story 3.6 displays the list.

## Admin bookings by day (Story 3.2)

Read-only pages behind the 3.1 guard. They read through `src/lib/server/db/queries/admin.ts` only (`getAdminBookings`, `getAdminBooking`, `adminDayAccepted`, `getAdminStripExtraDates`, `getFutureFlagCandidates`); the view models live in `src/lib/server/admin-day-view.ts` (day, rows, detail) and `src/lib/server/admin-view.ts` (home). Deleted bookings appear nowhere.

- **`/admin/day`** redirects (303) to today when it lies in a season, else to the first day of the next season, else to today.
- **`/admin/day/{yyyy-mm-dd}`** shows a day that lies in any season row (past ones too, by URL), has a live booking or a block, or is today. Anything else, and a malformed date, is an admin 404 (`(portal)/+error.svelte`, inside the shell, with a link to Buchungen).
  - The strip: the current season's days (else the next season's), plus every future day a live booking or a block overlaps (a block across midnight adds each day), in date order. Every cell is a link. A day with a booking outside the current times carries a dot and says so in its hidden name. The arrows go to the nearest strip day each side and are disabled at the ends.
  - Below 1024 px the bookings are rows (time range and heat state; the name with the tags; chevron). From 1024 px they are a table with `<th scope="col">` columns time · name · email · mobile · notice now · last told · code sent; one stretched link on the time makes the whole row clickable.
  - The skip link is "Zu den Buchungen" (`#bookings`). Switching days follows the guest pattern: the list dims with `aria-busy`, "Lädt …" shows after 1 s, and the status announces "Dienstag, 12. Januar: 2 Buchungen" or "Dienstag, 12. Januar: Keine Buchungen.". The shown day is always a strip cell (added when it is not a season or extra day), so one cell is selected.
- **`/admin/booking/{id}`** shows a live booking (unknown or malformed ids are an admin 404; since Story 3.3 a deleted one shows "Diese Buchung gibt es nicht mehr."): the back link to its day, the eyebrow date, the time range as `h1`, Name · E-Mail · Handy · Dauer · Schlüsselmail (email and mobile as text inside `mailto:`/`tel:` links), "Hinweis jetzt" and "Zuletzt gesagt" side by side (one column on phones), and the refused non-urgent emails.
- **Admin home**: "Nächste Buchungen" with one `h3` per day ("Heute · Di 12. Januar", "Morgen · Mi 13. Januar"), each with its rows or the empty line, and the flags above the grid with one link per booking.

Rules:

- "Hinweis geändert" comes only from `!noticeEquals(current, lastTold)`; there is no tag when no last-told notice is stored. Notice texts use `badgeText` (moved to `src/lib/server/notice-text.ts`, re-exported from `booked-view.ts`) with `now` as the "at" instant.
- The code shown is the keybox row's `snapshot_keybox_code` once accepted (a blank one counts as none): muted "Code 4711", or the tag "Alter Code 1234" when it differs from the current keybox code setting. With the setting unset there is no old-code tag. Keybox times read "Mo 16:00" within 6 days of today, else "Mo 1. März, 16:00".
- The out-of-times flag is `outsideCurrentTimes({ start, durationMin }, seasons, settings)` in `src/lib/domain/flags.ts`: the local date is in no season row, or the booking starts before opening or ends after closing. It is derived on every request, never stored, and only for bookings that have not started. Since Story 3.8 it sits on `outsideReason(…)` (`'season' | 'hours' | null`, season checked first), so the settings page can split it by cause; the home and the row tags stay combined.
- Refused emails listed on the detail and flagged on the home are unresolved refused confirmations and non-urgent heat-change emails. A refused keybox or urgent heat-change email belongs to the call list (Story 3.6).

## Admin deletes a booking (Story 3.3)

"Buchung löschen" on `/admin/booking/{id}` (only before the start) opens the impact dialog; confirming deletes the booking (FR-18). Without JavaScript the button does nothing (the dialog needs it; accepted for the admin tool).

- **Impact core**: `impactOn` in `src/lib/domain/impact.ts` takes the affected booking (or null), the live bookings and blocks *after* the change, the pre-heat window, the told notice and the affected booking's keybox state. It returns `{ affected, told, current, class, consequence }`: `none` (no affected booking, no told notice, or `classifyHeatChange` says `none`), `mail` (no keybox row, or one that does not end heat-change mail per `endsHeatChangeMail`) or `call`. `impactToken(impact)` is a deterministic string over the affected booking's id and start, the told and current notices, the class and the consequence; the guest's name and the `now`-dependent wording are deliberately left out. Blocks (3.5) and the pre-heat window (3.7) reuse both.
- **Told notice**: `toldNotice(bookingId)` (`db/queries/booking.ts`) is the snapshot of an in-flight heat-change email, else `last_told_notice`. The heat-change helper and the preview both use it.
- **One query for preview and command**: `getDeletionImpact(bookingId, now)` (`db/queries/impact.ts`) reads the deleted booking's day data, finds `affectedBooking({ end, bookingId })`, reads its told notice, keybox state and the guest's first name, and runs `impactOn` over the bookings without the deleted one.
- **Command**: `deleteBooking({ bookingId, impactToken }, { now })` (`commands/delete-booking.ts`), one `BEGIN IMMEDIATE`. Refusals in this order, writing nothing: `not_found` (unknown or deleted), `past` (start ≤ now), `stale` (the posted token differs from the recomputed one: a new booking, a block or a pre-heat change since the dialog opened). Then it sets `deleted_at = now`, cancels the booking's own `pending`/`transient_failure` outbox rows of every kind (`outcome_at = now`; finished and in-flight rows stay, the worker handles an in-flight one) and calls `enqueueHeatChanges([affected.id])`. The deleted guest is never emailed.
- **Route**: the `delete` action posts the token; success is a 303 to `/admin/day/{date}` with focus on its `h1`; `stale`/`past` are `fail(409, { code })`, `not_found` `fail(410)`, a lock timeout `fail(503, { code: 'failed' })`. On `stale` the page data reloads and the dialog shows the new impact with "Die Auswirkung hat sich geändert. Bitte prüf sie nochmal.", focus on the dialog title. On `past` the dialog says "Hat schon begonnen." without a confirm. On `not_found` the detail turns into "Diese Buchung gibt es nicht mehr." with the link to the day. A failure shows the inline "Das hat nicht geklappt …", focused.
- **Detail of a deleted booking**: no longer a 404. It shows "Diese Buchung gibt es nicht mehr." and the link to its day (`deletedBookingDate`). An unknown id is still a 404.
- **Dialog** (`src/lib/components/ImpactDialog.svelte`, `HeatChangeLine.svelte`; text model `src/lib/server/impact-view.ts`): native `<dialog>` with `showModal()`, focus on "Abbrechen", Esc or a scrim tap cancels, focus back to the trigger; `aria-labelledby` the title, `aria-describedby` the consequence line. Bottom-anchored with stacked buttons on phones; from 1024 px centred, at most 480 px, buttons side by side and right-aligned. The panel scrolls within 90 dvh; the scrim is `--scrim` (the dark scrim in dark mode). Targets are at least 44 px. Dialog focus, Esc/scrim, the inert background, the layouts and the dark scrim are checked by hand (no browser test layer yet, P3).
- **A8 decision**: a guest resubmit of a booking an admin deleted keeps returning `conflict` with the generic message. The resubmit window is seconds, the form re-renders with a new token and the time is offered again. No code change; AD-3's "never conflict" wording is amended with the S1 spine reconciliation.

## Admin answers cancelled guests (Story 3.4)

Every booking deletion leaves a reply reminder (FR-31): `deleted_at IS NOT NULL AND reply_done_at IS NULL AND email IS NOT NULL`. The admins answer the guest from their own mail program; the app never sends the reply.

- **Query**: `getReplyReminders({ date? })` (`db/queries/admin.ts`) lists the open reminders oldest deletion first (`deleted_at`, then `id`) with id, name, email, locale, start and duration; `date` limits it to bookings starting that local day. It shares its predicate with `countReplyReminders` (a blank or whitespace-only email counts as none), so the home's "Antworten" count (the length of the same list) and the nav badge always agree. `adminDayAccepted` also accepts a day whose deleted booking has an open reminder, so its day view never 404s while the reminder is open.
- **Command**: `markReplyDone({ bookingId }, { now })` (`commands/mark-reply-done.ts`), one `BEGIN IMMEDIATE`, the only writer of `reply_done_at`. Refusals, writing nothing: `not_found` (unknown id or a live booking), then `conflict` (already done, or the email was purged or is blank). Otherwise `reply_done_at = now`.
- **View model**: `src/lib/server/reply-view.ts`. The line "Di 12. Januar, 16:00–17:00 · gelöscht" is in the admin's locale; the prepared reply is in the booking's stored locale: subject, then the body lines greeting ("Hallo Lena,", the first word of the name; "Hallo," without one), a blank line, the sentence with `formatDateShort` + the start time, a blank line, the brand. `mailtoHref(email, { subject, body })` (`src/lib/mailto.ts`) encodes both with `encodeURIComponent` and joins the body lines with CRLF. "Text kopieren" copies address, subject, a blank line and the body.
- **Action**: `replyDone` on `/admin` and `/admin/day/{date}` (`src/lib/server/reply-action.ts`): `{ done: true }`, `fail(409, { code: 'already_done', bookingId })` for `conflict` or `not_found`, `fail(503, { code: 'failed', bookingId })` on a lock timeout, an admin 404 for a missing or malformed id. Without JavaScript the pages pass `form` down: "Schon erledigt." or "Erledigt. Antworten: {n}." in the status, or the failure line at the reminder `bookingId` names.
- **UI** (`ReplyReminders.svelte`, `ReplyReminder.svelte`): on the home, the left column's "Antworten" with its count badge, always shown, the empty line "Keine offenen Antworten." when none are open; on the day view, the day's reminders above the bookings, only while there are any (a deletion redirects to the booking's day, so the deleted guest's reminder is right there, also after a reload). Each reminder: the name (`h3`), the muted line, the address as text inside the `mailto:` link with the mail icon, "Text kopieren" and "Erledigt" (`aria-disabled` while it runs). After "Erledigt" the page data reloads (list and badges), focus moves to the next reminder's `h3`, else the section `h2`, else (day view, none left) the page `h1`, and the polite status says "Erledigt. Antworten: {n}." (every open reminder). Already done elsewhere: the same refresh and "Schon erledigt.". Only a failed command (503, an error result or a network error) shows the inline "Das hat nicht geklappt …" at the reminder, focused; the reminder stays. A failing reload after a written result never does. A redirect (an ended session) is applied with `applyAction`. The result mapping and the focus target live in `src/lib/reply-outcome.ts`. "Text kopieren" uses `navigator.clipboard.writeText` ("Kopiert."); without a clipboard, or when it refuses, a readonly textarea with the text appears, focused and selected, with the hint.
- **Checked by hand** (no browser test layer yet, P3): clipboard success and fallback, focus after "Erledigt", 320 px and dark mode.

## Admin creates and deletes blocks (Story 3.5)

Blocks (`/admin/blocks`) lists the upcoming blocks and deletes them; `/admin/blocks/new` creates one. Both go through an impact preview, like deleting a booking (FR-17, FR-19). No migration: the Story 1.3 `block` table (id, start, end, reason); deleting a block removes its row.

- **Conflict core**: `blockConflict(candidate, bookings)` in `src/lib/domain/block.ts` returns `{ kind: 'overlap', bookings }` (the live bookings intersecting [start, end), in start order), else `{ kind: 'gap' }` when the block intersects [earlier end, later start) of a back-to-back pair (the gap equals the changeover recorded on the later-made booking, AD-8), else null. Touching a booking's start or end is allowed (no changeover is needed next to a block), and so is overlapping another block. A block never heats and creates no kind-2 start time: after a block ending 11:10 the next offer is 11:30, a cold start.
- **One query per action for preview and command** (`db/queries/block.ts`): `getBlockCheck({ start, end }, now)` returns `{ date, past, conflict, impact, affectedFirstName }` over `getDayData` of the start's date, with the overlapped bookings' first names, the affected booking `affectedBooking({ end })` and `impactOn` with the block added. `getBlockDeletion(blockId, now)` returns `{ block, date, started, impact, affectedFirstName }` with one block of equal start and end removed, or null for an unknown block; it throws if the stored block is missing from its own day data (a broken invariant, never a wrong token). `getUpcomingBlocks(now)` (end > now, start order) feeds the list, `getAdminDayBlocks(from, to)` the day view. These admin queries select the reason; the guest queries still never do.
- **Commands**: `createBlock({ start, end, reason, impactToken }, { now })` (`commands/create-block.ts`), one `BEGIN IMMEDIATE`: `invalid` (malformed instants or reason, end not after start, across midnight, a time off the 5-minute local step or with seconds: `isValidBlockRange` does not trust the form), then `past` (start ≤ now), `conflict`, `stale` (the token differs from the recomputed impact: a booking, a block or a pre-heat change since "Prüfen"), then the insert and `enqueueHeatChanges([affected.id])`. `deleteBlock({ blockId, impactToken }, { now })` (`commands/delete-block.ts`): `not_found`, `past`, `stale`, then the row is deleted and the affected booking enqueued. Neither ever removes a booking. A block saved while a delete-booking dialog is open makes that delete `stale` (its impact reads the blocks).
- **Schema**: `src/lib/schemas/block.ts` (date, start, end as `HH:MM` on 5-minute steps, reason `cleaning | maintenance | private_use`). It imports nothing from the app, so `parseBlockForm(values, toInstant)` takes the converter from the caller. Error keys: `field_required`, `block_date_invalid`, `block_time_step`, `block_end_not_after_start`; the server adds `block_past` at the start and `block_time_missing`. A block lies on one local date (the end is at most 23:55). The actions convert through `toBlockInstants` (`block-view.ts`): a start or end that does not exist on that date (the spring clock change skips 02:00–02:59, e.g. 28 Mar 2027) is refused with `block_time_missing` at that field, detected as "the instant formatted back to local time differs from what was entered" (otherwise a skipped end would silently lengthen the block). A time the autumn change repeats takes the earlier one (summer time): 31 Oct 2027, 02:30 is `2027-10-31T00:30:00Z`.
- **View models**: `src/lib/server/block-view.ts` (the list, the form, the save and delete dialogs, the refusal texts); the admin day view (`admin-day-view.ts`) replaces its booking `rows` with `entries`, the bookings and blocks merged in start order (`compareEntries`: a block before a booking with the same start). The pages' result-to-UI decisions live in `src/lib/blocks-outcome.ts` (`deleteStep`, `afterDeleteReload`, `checkStep`, `saveStep`, `dialogOutdated`, `withoutBlocksFlags`), unit-tested.
- **`/admin/blocks`**: h1 "Blocks", the polite status, "Neuer Block", then one row per upcoming block ("Mo 11. Januar · 09:00–11:00 · Reinigung") with the destructive "Block löschen" (after hydration) and its impact dialog ("Block löschen?", the what line, the mini row or "Kein Effekt auf andere Buchungen."), or "Hat schon begonnen." for a running block; without blocks "Keine Blocks geplant.". Deleting needs JavaScript (the button appears after hydration and opens the dialog), as accepted in Story 3.3. The `?saved` / `?deleted` flag is announced on arrival and then removed from the address with `replaceState`, so a reload or a data reload does not show it again; the live region is emptied first, so a second identical status is announced again. The `delete` action posts `blockId` and `impactToken`: 303 to `/admin/blocks?deleted` ("Block gelöscht.", focus on the h1); `stale` and `past` `fail(409, { code, blockId })` (the dialog shows the new impact with the stale line, or "Hat schon begonnen." without a confirm); `not_found` `fail(410)` (the list reloads and the status says "Schon erledigt."); a lock timeout `fail(503, { code: 'failed' })`; a missing or malformed id is an admin 404.
- **`/admin/blocks/new`**: Datum (today), Von and Bis (`step=300`), the reason as a segmented control (Reinigung preselected) and "Prüfen". The `check` action: invalid fields `fail(400, { errors, values })`, a past start `fail(409, { errors: { start: 'block_past' }, values })`, an overlap or gap `fail(409, { refusal, values })` (shown above the button, focused), else `{ values, dialog }`: "Block speichern?" with "Reinigung · Mo 11. Januar, 16:00–17:25", the mini row and the primary "Block speichern". The `save` action posts the values and the token: 303 to `/admin/blocks?saved` ("Gespeichert."); `stale` `fail(409, { code: 'stale', dialog, values })` with the new impact; a past start or a conflict since "Prüfen" closes the dialog and shows the error or refusal in the form; a lock timeout `fail(503, { code: 'failed', values })`. Saving needs JavaScript (the dialog); without it "Prüfen" only validates, as accepted in Story 3.3. The dialog posts the values "Prüfen" checked, not the live fields: a field changed while the check ran opens no dialog, one changed afterwards drops the dialog. Values are always kept; focus goes to the first error (`autofocus` without JavaScript).
- **Day view**: the day's blocks are rows among the bookings in start order: the time range and "Block · Reinigung", not links (below 1024 px a plain row, in the table a row with the time as row header). A day with blocks and no bookings shows them and the empty line.
- **`SegmentedControl`** is generic over `string | number` values now (block reasons are strings).
- **Checked by hand** (no browser test layer yet, P3): dialog focus, Esc and scrim, the segmented control's arrow keys, 320 px and dark mode.

## Admin works the call list (Story 3.6)

The admin home's left column starts with "Anrufliste" (FR-13, FR-14, FR-21), above "Antworten". The list is derived on every request and never stored (AD-21): one entry per `deriveCallList(getCallFeed(now))` entry, the same derivation as the nav badge, so both always agree.

- **Queries** (`db/queries/admin.ts`): `getCallFeed(now, db, { bookingId? })` takes an optional booking filter (the command's fresh read; the entry equals the full feed's), passed on to `getSendProblemRows(now, db, { bookingId? })`, so the command reads only that booking inside its transaction. `getCallContacts(ids)` reads id, name and mobile for the listed bookings only; the feed and the nav count stay contact-free.
- **Command**: `markCalled({ bookingId, notice }, { now })` (`commands/mark-called.ts`), one `BEGIN IMMEDIATE`. Refusals, writing nothing, in order: `not_found` (unknown or deleted), `past` (start ≤ now), `conflict` (not on `deriveCallList` of its feed entry: already called, or the notice went back to the last-told one), `stale` (the token is not a notice, or not `noticeEquals` to the current notice; an empty token is stale unless the current notice is unknown too). Otherwise `last_told_notice = serializeNotice(token)` (skipped for an empty token) and `resolved_at = now` on the booking's unresolved rows that are `refused` or `expired` or listed in `sendProblems(entry, now).callRequired`: the overdue keybox row and an overdue urgent heat-change row (amended AD-21). The worker cancels such a pending heat-change row at claim, since its notice now equals the last-told one.
- **View model**: `src/lib/server/call-view.ts`, `loadCalls(locale, now)` → heading, count, empty line and items: the `h3` "17:15 · Tom Brunner" ("(ohne Name)" once erased), the marker, the date line ("Heute, Di 12. Januar" / "Morgen, …" / the short date), the heat-change line (only when last told and current differ), the notice to give in the confirmation-badge text (`badgeText` at `now`), "zuletzt gesagt: …" (whenever last told is known), the reasons, "Code durchgeben: 4711" (with a keybox reason and a set code only; the current setting, `getKeyboxSettings`), the `tel:` link with the number as text, and the canonical notice token "Angerufen" posts.
- **Action**: `called` on `/admin` (`src/lib/server/call-action.ts`): `{ called: true, bookingId, firstName }`; `fail(409, { code: 'already_done' })` for `conflict`, `not_found` and `past` (the entry is gone either way); `fail(409, { code: 'stale', bookingId })`; `fail(503, { code: 'failed', bookingId })` on a lock timeout; an admin 404 for a missing or malformed id. Every payload also carries `action: 'called'`: the home's `form` is shared with `replyDone`, and the page hands the call list only results with that discriminator (`isCallForm`, `src/lib/call-outcome.ts`) and the reply reminders only the others.
- **UI** (`CallList.svelte`, `CallEntry.svelte`): the `h2` with its count badge, always shown ("0" and "Niemand muss angerufen werden." when empty); each entry a box with the marker (*Anruf nötig*: 1.5 px `--error` border and text; *optional*: `line-strong` border, muted), the `h3` (tabindex -1), the muted date line, `HeatChangeLine`, "NEUER HINWEIS" over the notice, the muted last told, the reasons, the code line, then the `tel:` link (phone icon, number, 44 px) and the secondary "Angerufen" (`aria-disabled` while it runs), wrapping on narrow screens. After called or already done: `invalidateAll`, focus to the next entry's `h3`, else the section `h2`, and the polite status "Tom angerufen. Anrufliste: {n}." / "Schon erledigt.". Stale: the data reloads, the entry shows the new notice and the stale line, focused; if the entry has left meanwhile, the already-done path runs (focus moves on, "Schon erledigt."). The stale and the failure line never show together (`entryLine`: the latest result wins, and any enhanced result replaces a native POST's line). Failure (503, an error result or a network error): the inline "Das hat nicht geklappt …" at the entry, focused; the entry stays. A redirect (an ended session) is applied. Without JavaScript the same lines come from `form`.
- **Checked by hand** (no browser test layer yet, P3): focus after "Angerufen" and after a stale refusal, wrapping at 320 px, both themes.

## Admin changes the settings (Story 3.7)

Einstellungen (`/admin/settings`) changes operating hours, changeover, booking horizon, pre-heat window, the keybox instructions DE / EN, the contact address and the admin password without the database or the CLI (FR-15, FR-20). No migration: the Story 1.3 `setting` row and its CHECKs. One card per group, each its own form with its own "Speichern"; Story 3.8 adds Saison and Schlüsselbox-Code to the same page.

- **Schemas**: `src/lib/schemas/settings.ts`, `parseSettingsCard(card, values)` per card (pure Valibot, errors are message keys, the first problem per field): hours `open`/`close` `HH:MM` on 5-minute steps (`block_time_step`), close after open (`settings_hours_order` on "Bis"); a "Bis" of 00:00 is midnight at the end of the day (1440), and a stored close of 1440 is prefilled as 00:00, so it saves again; changeover 0–60 in steps of 5; horizon 1–180 (since the operator adjustments); pre-heat `min`/`max` 15–90 in steps of 5, min ≤ max (`settings_preheat_swapped` on `min`); instructions `de`/`en` trimmed, CRLF stored as LF, required, at most 4000 UTF-16 code units (what the textarea's `maxlength` counts); contact the booking form's `emailSchema` with its own key (`settings_contact_invalid`, without the example); password required plus `validateNewPassword` (`admin_password_too_short`/`_too_long`). `settingsValues(card, values)` keeps the posted strings; the password card keeps none.
- **Command**: `changeSettings(input, { now })` (`commands/change-settings.ts`), one `BEGIN IMMEDIATE`. The input is one card (`hours | changeover | horizon | preheat | instructions | contact`); the command rechecks the ranges itself (`invalid`) and updates only that card's columns. Only `preheat` enqueues: a window equal to the current one writes nothing; otherwise it recomputes `getPreheatImpact` with the posted window, refuses `stale` when its token differs, writes the window, then `enqueueHeatChanges` over every future live booking (an urgent change is due now + 10 min; a booking whose keybox email has ended heat-change mail gets no row and lands on the call list). The other cards write no outbox row and touch no booking (a booking keeps its recorded `changeover_min`; bookings outside new hours stay valid and are flagged). A pre-heat save makes an open delete-booking or block dialog `stale` (their tokens hold the current notice).
- **Pre-heat impact**: `getPreheatImpact({ minMin, maxMin }, now)` (`db/queries/impact.ts`): for each future (start > now) live booking, over its date's `getDayData` (read once per date), `impactOn` with the booking itself as `affected` and the new window, against `toldNotice` and `keyboxStateOf`. It returns `{ from, to, changed, token }`: `changed` holds the impacts with `class` ≠ `none`; the token is the JSON of `from`, `to` and each changed `impactToken`, so a change to a booking the window does not move never refuses the save.
- **Password**: `changeAdminPassword({ hash, keepSessionId })` (`commands/admin-session.ts`) checks the argon2id prefix (`invalid`), refuses with `not_found` when the admin's own session is already gone (another admin changed the password first; nothing written), else replaces the hash and deletes every `admin_session` row except the admin's own. The route answers `not_found` like the guard answers an ended session: the cookie is cleared and a 303 goes to sign-in with "Bitte melde dich wieder an."; an `invalid` (a hash that is not argon2id) is a programming error and throws (500), naming neither hash nor password. The route hashes outside the transaction; the password never appears in `values`, logs or results. The other admins' next request finds no session and goes to sign-in with "Bitte melde dich wieder an." (the Story 3.1 guard).
- **View model**: `src/lib/server/settings-view.ts`, `loadSettings(locale, now)`: the cards in order Betriebszeiten, Wechselzeit (note "Gilt nur für neue Buchungen."), Buchungshorizont, Vorheizzeit, Anleitung DE / EN, Kontaktadresse, Passwort (note "Alle anderen Admins werden abgemeldet."), the prefilled values (the password always empty), the labels and every error text. The hours card carries the home's "outside the times" flag (`buildHomeFlags` over `getFutureFlagCandidates`), derived on every load, so it stays until the flagged bookings start. `preheatDialog(impact, locale)` gives "Vorheizzeit ändern?", "30–40 → 40–50 Minuten · {n} Buchungen bekommen eine neue Ankunftszeit" (plural), "Speichern", "Abbrechen" and the token.
- **Route**: `admin/(portal)/settings/`, actions `hours`, `changeover`, `horizon`, `preheatCheck`, `preheat`, `instructions`, `contact`, `password`. Every result carries `card`: `{ card, saved: true }`; `fail(400, { card, errors, values })`; `preheatCheck` with an unchanged window saves nothing and answers saved, otherwise `{ card, values, dialog }`; `preheat` stale is `fail(409, { card, code: 'stale', dialog })` with the new impact; a lock timeout `fail(503, { card, code: 'failed' })`. Should the command answer `invalid` for a form the schema passed, the 400 carries the schema's errors on a rerun, else the card's fallback field. Guest pages read the settings on every request (no cache), so the next guest request sees a save.
- **UI**: `SettingsCard.svelte` (a `surface` block with a 1 px line, the section-label `h2`, the fields, the note, the hours flag with its links, the inline message, the secondary "Speichern" with `aria-disabled` while it runs). Paired fields (Von · Bis, Kürzeste · Längste Zeit) sit in two columns; textareas are at least 132 px and resize vertically. The cards are a CSS grid: one column with a 20 px gap on phones, two equal columns from 1024 px (`repeat(2, minmax(0, 1fr))`, `align-items: start`, 20 px gaps), capped at `--admin-max`; unlike CSS columns, a card never moves to the other column when a flag or an error appears. Errors set `aria-invalid`, focus the first error and keep the values; other cards keep what they show. "Gespeichert." is a `role="status"` line in that card; a failure is the inline "Das hat nicht geklappt …" in that card, focused. The pre-heat card opens `ImpactDialog` without a mini row (its `row` is optional now; without it the what line carries `{id}-consequence`); stale shows the new count with the stale line, focus on the title; after a save, focus returns to the card's "Speichern". The decisions live in `src/lib/settings-outcome.ts` (`cardStep`, `preheatSaveStep`, `cardOutcome`), unit-tested. Without JavaScript every card saves through a native POST (first error autofocused); the pre-heat window needs the dialog (as accepted in 3.3 and 3.5).
- **Checked by hand** (no browser test layer yet, P3): focus after save, error and stale, two columns at 1024 px, 320 px, both themes.

## Admin manages seasons and rotates the keybox code (Story 3.8)

Einstellungen gains two cards, Saison (first) and Schlüsselbox-Code (after Vorheizzeit), so the card order is Saison, Betriebszeiten, Wechselzeit, Buchungshorizont, Vorheizzeit, Schlüsselbox-Code, Anleitung DE / EN, Kontaktadresse, Passwort (FR-1, FR-11, FR-20). No migration. Both write through `changeSettings`; neither writes an outbox row or changes a booking (`season_id` included), and nothing is resent.

- **Schemas** (`src/lib/schemas/settings.ts`): `season` posts `start`, `end` (real `yyyy-mm-dd` dates; the block form's `isCalendarDate`, since schemas may not import `#lib/time`; a malformed date is `block_date_invalid`), end after start (`settings_season_order` on `end`), and an optional hidden `id` (a positive integer of at most 9 digits; empty creates). `keybox` posts `code`, trimmed, required, at most 32 characters and without line breaks (`settings_keybox_invalid`; the input has `maxlength` 32). `settings_season_overlap` is an error key the route sets, never the schema.
- **Command**: `changeSettings({ card: 'season', id, startDate, endDate })` reruns the schema (`invalid`), then inside the transaction reads `getSeasonRows`: an id with no row is `not_found`, a row that ended before today (Zurich) is `past` (ended rows are frozen: analytics and purge timing read them), an end before today is `past` with `field: 'end'`, a changed start on a row that started before today is `past` (the view renders that Beginn `readonly`), and dates overlapping any other row, inclusive, are `conflict` (a command check, no db constraint; a season may start the day after another ends). Then it updates the row in place or inserts the next one. `{ card: 'keybox', code }` writes the trimmed `keybox_code`; only later keybox claims snapshot it.
- **Queries**: `getSeasonRows` (`queries/calendar.ts`, the rows with ids, earliest first). `getOldCodeBookings(now)` (`queries/admin.ts`): live bookings starting after `now` whose accepted keybox row has a trimmed, non-empty `snapshot_keybox_code` other than the trimmed current code, in start order; nothing while the code is unset. Codes come only from the snapshots.
- **View model** (`settings-view.ts`): `seasonTarget(rows, today)` picks what the Saison card edits: the row containing today, else the earliest row starting after today (Beginn · Ende prefilled, hidden `id`, "Speichern"); else the latest ended row read-only ("Letzte Saison (vorbei)", dates with the year via `formatDateWithYear`) with empty fields and "Nächste Saison anlegen" (no `id`); with no row at all, the same without the read-only line. `buildSettingsFlags` splits the flag by `outsideReason`: the Saison card lists the bookings in no season, the Betriebszeiten card those outside the hours (both reuse `admin_flag_outside` and the home's link format via `flagLink`). `oldCodeGroups` groups the old-code bookings by code, ordered by first start: "{n} kommende Buchungen haben ihre Schlüsselmail noch mit dem alten Code {code} bekommen:" (plural) and one link per booking ("Di 12. Januar, 17:15 · Tom Brunner"), with the heading "Kommende Buchungen mit einem alten Code:" above two or more groups. The list shrinks as those bookings start.
- **Route**: actions `season` and `keybox`, 3.7's result shapes. A season `conflict` is `fail(400, { card, errors: { start: 'settings_season_overlap' }, values })`; `past` with `field: 'end'` is `fail(400, { card, errors: { end: 'settings_season_end_past' }, values })`; `not_found`, any other `past`, a malformed hidden `id` and a lock timeout are `fail(503, { card, code: 'failed' })`.
- **UI**: `SettingsCard.svelte` renders the read-only line, hidden fields, `type="date"` inputs (they shrink to fit two side by side at 320 px), the card's button label and the old-code groups. Focus and messages as in 3.7.
- **Checked by hand** (no browser test layer yet, P3): focus after save and error, date inputs at 320 px, both themes.

## Analytics records (Story 4.1)

On every tick, after the outbox drain, the worker runs `snapshotAnalytics` (`src/lib/server/commands/snapshot-analytics.ts`, FR-30, AD-12). It inserts whatever is missing in one transaction, so it catches up after downtime, and a second run writes nothing. Records are never changed or purged.

- **`analytics_booking`** (migration `0010_analytics.sql`): one row per live booking whose start has passed: `season_id`, Zurich `date`, `hhmm`, ISO `weekday` (1 = Monday) and `iso_week`, duration, heat state at the start, recorded changeover, `start_kind` (`bookingStartKind`: 1 full or half hour, 2 right after another booking, 3 otherwise) and `guest_key`. A booking deleted before its start never gets one.
- **`analytics_day`**: one row per passed season day: operating hours, `blocks` (JSON `[{ start, end, reason }]`) and `unbooked` (JSON `[{ start, heat }]`, `unbookedStartTimes`: kind-1 and kind-2 times nobody booked). Times are Zurich clock times; a block is clipped to the day ("00:00" to "24:00"). After downtime the settings current at snapshot time apply (accepted limitation).
- **Guest key** (AD-22, `src/lib/server/guest-key.ts`): HMAC-SHA256 of the trimmed, lowercased email with `GUEST_KEY_SECRET`. The secret must never change. The key is null only when the email was already erased at snapshot time.
- **Failures**: the job runs also when the drain failed. An error is logged as `[worker] analytics failed: <code>` and does not hold back the heartbeat, which is about mail. A successful run logs counts only.

## Contact data purge (Story 4.2)

On every tick, after the analytics snapshot, the worker runs `purgeContacts` (`src/lib/server/commands/purge-contacts.ts`, FR-28, AD-25): every booking, deleted ones included, whose purge date has come gets `name`, `email`, `mobile`, `street`, `postal_code` and `city` set to NULL; nothing else changes.

- **Rule** (`src/lib/domain/retention.ts`): the later of the booking's Zurich day and its season's current end, plus 30 days, due from local midnight. A season ending 31 March is purged from 30 April. Extending a season moves the date; a booking behind a shortened season counts from its own day.
- **Catch-up**: overdue bookings are purged on the first tick after downtime; purged ones are skipped. The purge runs even when the snapshot failed. The log holds the count only (`[worker] purge bookings=3`), an error its code.
- **Reply reminders** of purged deleted bookings disappear, because they need an email.
- **Admin views**: an erased (NULL) name, email or mobile shows `admin_contact_erased` in the day rows, the table and the detail, without a link. A blank value keeps "(ohne Name)" or "–".
- **Really gone**: the connection sets `secure_delete`, and a purge that changed rows truncates the WAL, so the erased values leave the database files too. Older backups still hold them until they expire: remote copies are deleted 30 days after they were made (Story 5.3, deploy notes "Backup and restore").
- **`DEV_NOW`** drives the jobs as well: a date past the purge erases the contact data in your dev database for good.

## Launch readiness check (Story 5.5)

Before the site opens to guests (and before every later season opening), nothing may be left at a seed or placeholder. `readinessItems` (`src/lib/domain/readiness.ts`, pure) lists one item per open point; `src/lib/server/readiness.ts` feeds it the settings and seasons (`getReadinessData`) and, in production, the env gaps (`envGaps`, `src/lib/server/env-parse.ts`).

- **Items:** keybox code empty; combination lock code empty; instructions DE or EN empty, or with any square bracket left (`[Code]`, `[]`, an unclosed `[`; reported as a placeholder, never the text); contact address empty or `platzhalter@sauna-luegisee.ch`; the seeded season (9 Jan – 30 Apr 2027) not confirmed and not ended (an ended season can no longer be saved); the seeded hours 10:00–22:00 not confirmed; no admin password; in production, whatever `parseEnv` would refuse: any `SMTP_*` or `MAIL_FROM` missing, an `SMTP_PORT` that is no port, `GUEST_KEY_SECRET` missing, still `dev-only-…` or under 32 characters, or `DEV_NOW` set. An item carries a code and a target (settings card, env variable or command), never a value.
- **Confirmed:** migration `0011` adds `setting.hours_confirmed_at` and `season.confirmed_at`, NULL for the seed. Every save of the Betriebszeiten or the Saison card sets the stamp, also when nothing changed, and "Nächste Saison anlegen" confirms the new season. So the seeded values, when they are right, are confirmed by saving them once.
- **`npm run readiness`** (`scripts/readiness.ts`, the work in `scripts/readiness-run.ts`) prints one line per item and exits 1, or `ready` and exits 0. It reads the env raw, so a missing production value is named rather than a crash, and the settings at `DATABASE_PATH` (migrated first, like `set-admin-password`). A path with no database behind it is reported and nothing is created there; a database that cannot be read gives a fixed line with the error code, never the path or a stack. In production: `docker compose exec app npm run readiness`. The check never stops the app from starting.
- **Admin home:** an error inline message at the top, "Vor dem Start noch offen:", lists the items. It has the error look but no live role (a standing to-do list, not news, unlike the worker warning's `role="alert"`), and the list takes that first line as its accessible name; a settings item links to its card (`/admin/settings#settings-{card}-title`), the others name what to change. It disappears once the check is clean. If the lookup itself fails, the home leaves the message out and logs `[admin] readiness check failed: <code>`. The password item cannot show there (nobody can sign in without one), and in production a missing env value stops the app, so the CLI is where those show.
- **Failing jobs (retro D3):** after the analytics snapshot and the contact purge, the worker records each job's outcome in `job_health` in a transaction of its own: the first failure since the last success, cleared by the next success; the heartbeat and the other job are untouched, and a failed write is logged (`[worker] purge health failed: <code>`) while the tick goes on. Once a job has failed for 15 minutes (`jobHealth`, `src/lib/domain/job-health.ts`) the admin home shows a warning for it beside the worker warning, with the time of the first failure and what it means. No error text, no guest data.

## Operator adjustments (2026-12)

Six changes the operators asked for before launch, in migration `0012_operator_adjustments.sql`:

- **No party size.** The booking form, the confirmation page and email, the admin views and `analytics_booking` drop it; the migration rebuilds `booking` without `party_size` and drops the analytics column.
- **Durations as a setting.** `setting.durations` holds the offered durations as text (`'60,120,180'`, seeded). The card Buchungsdauer offers checkboxes for 30–240 minutes in steps of 30 (`DURATION_OPTIONS`); at least one must stay checked. The booking CHECK allows exactly those values. Each has a price beside it in whole CHF (1–9999), required for a checked duration and kept for an unchecked one: `setting.duration_prices` (`'60:35,120:65,180:90'`, set by migration 0015). A booking does not record its price. The website shows its own copy of the prices.
- **Start-time grid.** `setting.slot_interval_min` (15–240 in steps of 15, seeded 60; card Startzeiten): a start time every so many minutes from opening. There are no more starts right after a booking (the old second and third kind) off the grid. A start is still hot when it lies exactly one changeover after a booking ends, so with the seeded changeover 15 and an hourly grid no start is hot unless the operators set changeover 0 or an interval that meets it (for example 15).
- **Combination lock code.** `setting.lock_code` (card Zahlenschloss-Code), required like the keybox code: without it the keybox email is held and readiness reports it. The keybox email now lists both codes under "Deine Zugangscodes", the combination lock first; the claim freezes it as `outbox.snapshot_lock_code`.
- **Horizon up to 180 days.** The CHECK and the card allow 1–180; the migration sets the stored horizon to 180.
- **Editable confirmation text.** `setting.confirmation_info_de` / `_en` (card Bestätigungsmail DE / EN), seeded with the former fixed text. In the email a blank line separates paragraphs and a line starting with `#` becomes a heading (`infoBlocks` in `mail/confirmation.ts`). A blank text leaves the block out.

The settings card order is now Saison, Betriebszeiten, Buchungsdauer, Startzeiten, Wechselzeit, Buchungshorizont, Vorheizzeit, Schlüsselbox-Code, Zahlenschloss-Code, Anleitung DE / EN, Bestätigungsmail DE / EN, Kontaktadresse, Passwort.

SQLite cannot change a CHECK in place, so the migration rebuilds `booking` and `setting` (and recreates the trigger `booking_notice_at_booking_immutable`, which the rebuild drops). drizzle runs all pending migrations in one transaction, where `PRAGMA foreign_keys` is a no-op, so `applyMigrations` turns foreign keys off around the migrator and runs `foreign_key_check` before turning them back on.

## Heat notices on or off (2026-12)

The hot/cold-start feature is a setting, `setting.heat_notices` (migration `0013_heat_notices.sql`, **off by default**, also for an existing database), switched on the card "Kalt- / Heissstart" (`heat`) of Einstellungen. Every section above that mentions hot, cold start, notices or heat-change emails describes the feature switched **on**. While it is off:

- **Guests**: a free start time reads "Frei" with its duration limit only; the booking form has no state badge and no notice; the confirmation page shows no badge but `calendar_hint` ("Schau kurz vor deinem Besuch in den Buchungskalender: …") with a link to the booked day, until the start.
- **Emails**: the confirmation and the keybox email carry the same hint with the URL of the booked day (`calendarBlock`, `BOOKING_ORIGIN` in `src/lib/content/website.ts`) instead of the notice. No heat-change email is enqueued, and the next claim cancels the open ones.
- **Admins**: no heat states or notice columns, no warnings on the call list, and every impact is "Kein Effekt auf andere Buchungen.". The pre-heat window stays editable, with a note that it has no effect.
- **Data**: a booking made while it is off stores no notice (`notice_at_booking` and `last_told_notice` stay null), because the guest was told none. Stored notices are kept but not shown. The analytics record still derives the heat state.

The gates sit in the queries (`currentNotice`, `toldNotice`, `getConfirmation`, `getCallFeed`, `getSendProblemRows`, `adminBookings`), in `createBooking` and `claimDueRow`, and in the day and booking-form view models (`Settings.heatNotices`). Switching it on compares every future booking with what its guest was last told, so guests who were told a notice before and whose heat state changed meanwhile get a heat-change email; bookings made while it was off learn their notice from the keybox email.

## Helpers-only note (until 25 January 2027)

Until the end of 24 January 2027 (Zurich) the calendar, including the season notice, shows on top that only helpers can book and that booking is public from 25 January. It is information only: no booking is refused. The date is `PUBLIC_BOOKING_FROM` in `src/lib/server/day-view.ts`; the note goes away by itself, and the code can be removed afterwards.

## Scaffold decisions

1. **Instants are UTC ISO 8601 text** with seconds and `Z`, e.g. `2027-01-12T17:00:00Z`, everywhere, including the notice JSON. It is readable in the database and in logs, sorts correctly as text, and round-trips through Temporal without loss. Wall-clock dates in URLs stay `yyyy-mm-dd`, times `hhmm`.
2. **Valibot** is the validation library for `src/lib/schemas`. It is small and tree-shakeable, so the shared schemas cost little in the client bundle.
3. **The first admin password is set with a one-off CLI command**, `npm run set-admin-password`. It reads the password from stdin and stores only an argon2 hash, so no extra env variable or plaintext secret is needed. The command and the hash column are built in Story 3.1.
4. **Migrations** are generated with `drizzle-kit generate` (or `--custom` for hand-written SQL), committed as SQL under `src/lib/server/db/migrations`, and applied by the app in the `init` server hook before it serves requests. The deploy is a single step and the schema can never lag behind the code. The production image must ship that folder; the path is relative to the app's working directory.

### Environment: production vs development

- Production means `NODE_ENV=production`, set in the `Dockerfile`. There, all seven variables (`DATABASE_PATH`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `GUEST_KEY_SECRET`) are required. The app fails at startup and names every missing variable.
- Anything else is development. `SMTP_*` and `MAIL_FROM` are optional, and the mail transport is **always the local sink**, even if production-like SMTP values are present, so development can never email a real guest.
- `.env.example` works for `npm run dev` as is. Its `GUEST_KEY_SECRET` is for development only and must never be used in production. Tests pass their own values to `parseEnv`.

### Clean stop (Story 5.1)

On SIGTERM or SIGINT the worker claims nothing more (`src/hooks.server.ts`), while adapter-node takes no new requests, lets the running ones finish (at most `SHUTDOWN_TIMEOUT` seconds) and emits `sveltekit:shutdown`. Then the mail being sent is awaited and recorded, at most until 12 s after the signal, the database is closed after its WAL checkpoint (`closeDb`) and the process exits: with 0, or with 1 and a `[shutdown]` line when the worker or the checkpoint failed (for example because another connection was reading). The whole stop fits into compose's 30 s. A mail that takes longer is cut off; its row stays `in_flight` and is released as stale later, so it may be sent twice (AD-23). A hard stop (SIGKILL, power loss) loses no committed data: the next start replays the WAL. `browser/shutdown.spec.ts` checks this on the built app.

### Origin

`kit.paths.origin` is `https://buchen.luegiseesauna.ch` for builds only (except the browser-test build, see Browser tests). The apex domain `luegiseesauna.ch` serves the static website from the same Caddy. In `vite dev` the request origin is localhost, and a fixed origin would make SvelteKit's CSRF check reject form posts. As a result, `npm run preview` on localhost also rejects form posts.
