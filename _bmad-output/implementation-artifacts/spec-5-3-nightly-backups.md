---
title: 'Story 5.3: Nightly backups go to Swiss Backup with a tested restore'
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

**Problem:** The bookings and the secret that ties the analytics together live only on one VPS. Nothing copies them off the box, and no one has ever restored them.

**Approach:** A nightly host job takes an online SQLite backup inside the app container, checks it, encrypts it and uploads it to Swiss Backup with rclone; the secrets go up encrypted too. Everything is tested locally against a stand-in remote; the operator sets up Swiss Backup, runs the restore test and records it.

## Boundaries & Constraints

**Always:**
- **Copy:** `npm run backup:db` in the app container uses better-sqlite3's online backup API into `/data/backups/`, then `PRAGMA integrity_check` on the copy; a failed check exits non-zero and nothing is uploaded. App writes wait at most the busy timeout.
- **Encryption:** database copies and the `.env` copy are encrypted with `age` to a recipient public key stored on the host. The private key lives only in the operators' password manager, so the server cannot read its own backups. Nothing personal or secret leaves the VPS unencrypted.
- **Upload:** `scripts/backup.sh` (host, root, cron) uploads with rclone to the Swiss Backup S3 remote. Objects are named with UTC date and time. An upload goes to a temporary name and is renamed only after it completed, so a failed night leaves nothing a restore could mistake for a backup. A failed run exits non-zero with one log line and deletes nothing remote.
- **Retention:** at most 2 local copies; remote database copies older than **30 days** are deleted, but only after a newer copy uploaded tonight, and never the newest one. The period goes into the deploy notes and the privacy statement's `[Frist]`/`[period]` (still marked `[PLATZHALTER]` for the operators).
- **Credentials:** rclone config and the age recipient file owned by root, mode 600 / 644; no credential in the repository, the image or a log line.
- **Secrets copy:** `scripts/backup-secrets.sh` encrypts and uploads `.env` when it changed (and on demand).
- **Restore:** `deploy/README.md` "Backup and restore" gives the steps on a clean machine and a check that compares bookings, blocks, settings, seasons, analytics counts, an admin sign-in and the guest key of a known test email; then the test copy is destroyed. A table records the date.
- **Local test:** `npm run backup:check` runs the whole job in Docker against an rclone `local` remote: online backup under write load, integrity failure, encryption, naming, half-written upload, retention, a failed night, restore with the right key and refusal with a wrong one.

**Ask First:** a retention period other than 30 days; storing the age private key or a passphrase on the server; S3 tools other than rclone; changes to app behavior.

**Never:** connecting to Swiss Backup, the VPS or any real S3 from here; real secrets in tests.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Nightly run | app serving and writing | encrypted copy uploaded, integrity ok, app writes not blocked > 5 s | N/A |
| Corrupt copy | integrity_check fails | nothing uploaded, exit ≠ 0 | log line |
| Upload fails | no network / remote down | exit ≠ 0, no object under the final name, old copies untouched | log line |
| Next night | remote reachable again | a copy ≤ 1 day old | N/A |
| Retention | 40 days of copies | ≤ 30 days remain, newest always kept; 2 local | N/A |
| Disk full | copy cannot be written | exit ≠ 0, partial file removed | log line |
| Secrets | `.env` changed | encrypted copy uploaded; plain never | N/A |
| Restore | right key | same data; guest key matches | N/A |
| Restore | wrong key | refuses, nothing written | clear message |

</frozen-after-approval>

## Code Map

- `src/lib/server/db/index.ts` -- `openDatabase` (WAL, busy timeout, secure_delete); better-sqlite3 `db.backup(path)` is online and page-based.
- `Dockerfile` final stage -- ships `scripts/` and `src/`: a new `scripts/backup-db.ts` runs there like `set-admin-password`; `/data` is the app volume.
- `docker-compose.yml` -- `app` volume `app_data`; `docker compose cp` gets the copy to the host.
- `scripts/deploy-check.ts` -- pattern for a Docker-based local check (own project name, cleanup, leftovers fail).
- `messages/{de,en}.json` `privacy_backups_body` -- `[Frist]` / `[period]`; `src/lib/content/pages.test.ts` checks placeholder slots.
- `deploy/README.md` -- "Order", "Checks on the server"; `deferred-work.md`.

## Tasks & Acceptance

**Execution:**
- [x] `scripts/backup-db.ts` (+ tests) -- online copy, integrity check.
- [x] `scripts/backup.sh`, `scripts/backup-secrets.sh` -- host job, encryption, upload, retention.
- [x] `scripts/backup-check.*`, `package.json` -- the local test of the matrix.
- [x] `deploy/README.md`, `messages/*.json`, README, epics, spine -- setup, cron, restore steps and table, period.

**Acceptance Criteria:**
- Given `npm test`, `check`, `lint`, `build`, `test:browser`, `deploy:check` and `backup:check`, when they run, then all are clean and every matrix row has a check.
- Given the operator's setup and restore test, when done, then each has a dated result in the notes; until then the story stays in review.

## Spec Change Log

- 2026-12-05, review 1 (no blocker; 16 patches, frozen block unchanged): no plain copy outlives its night in the container (`backup:db` removes earlier copies and partials first, and the copy when anything fails after its rename) and the switch out of WAL mode is verified; an upload of the wrong size is deleted again and fails the night; a failing retention or `incoming/` clean-up only warns, and `incoming/` loses only objects older than a day; retention skips with a warning on a clock that is off, a copy from the future or a copy less than half the one before, and the restore block takes the newest copy not in the future; the secrets copy is uploaded whenever the remote has none; `backup:summary` reads stdin only with `--guest-key`, one line; `backup:check` runs the restore test's steps 3 to 6 from marked blocks, kills a run during the container copy and scans for a dummy rclone secret; the deploy notes add cron, a seven-night weekly look, a portable prompt run in bash, a real restore for a lost VPS (key pair kept), the rollback warning and the cases in which a copy stays longer than 30 days. `backup.sh` calls `node scripts/backup-db.ts` directly.

## Design Notes

**Why age with a public key:** the server only ever encrypts. A thief of the VPS gets no readable backup, and the private key that decrypts sits in the password manager with the other secrets.

**Why rename after upload:** S3 has no partial objects, but a client can leave a final name behind with old content or a multi-part upload; a temporary name keeps restores from picking up anything unfinished.

## Verification

- All seven commands above.

## Suggested Review Order

**Copy and encryption**

- Entry point: online copy, integrity check, no plain copy left.
  [`backup-db-run.ts:45`](../../scripts/backup-db-run.ts#L45)

- Host job: copy out, encrypt to the public key, upload, retention.
  [`backup.sh:44`](../../scripts/backup.sh#L44)

- Upload under a temporary name, rename when complete, size check.
  [`backup-lib.sh:97`](../../scripts/backup-lib.sh#L97)

**Retention and guards**

- Deletes old copies only after tonight, with clock, future and size guards.
  [`backup.sh:62`](../../scripts/backup.sh#L62)

**Restore**

- Steps the operator follows; the check runs the marked blocks.
  [`README.md:494`](../../deploy/README.md#L494)

- The whole matrix in Docker against a local remote.
  [`backup-check.ts:1`](../../scripts/backup-check.ts#L1)
