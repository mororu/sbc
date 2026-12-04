#!/usr/bin/env bash
# The nightly database backup (Story 5.3, AD-18). Runs on the host as root from cron
# (/etc/cron.d/sauna-booking-backup; deploy/README.md, "Backup and restore"):
#   1. `npm run backup:db` in the app container: an online copy, checked with PRAGMA integrity_check;
#   2. the copy to the host, its sha256 compared, then encrypted with age to the recipient public key;
#      the plain copy is deleted on both sides;
#   3. uploaded with rclone under `db/app-<UTC time>.sqlite.age`, through a temporary name;
#   4. the newest LOCAL_KEEP encrypted copies stay in BACKUP_DIR; remote copies older than
#      RETENTION_DAYS are deleted, never tonight's or the newest one.
# A run prints one line. A failed run exits non-zero, keeps nothing local of tonight and deletes nothing
# on the remote; the tools' output is in BACKUP_DIR/last-db.log (it names no credential).
set -euo pipefail
JOB=db
# shellcheck source=scripts/backup-lib.sh
source "$(dirname "$(readlink -f "$0")")/backup-lib.sh"

(($# == 0)) || fail "backup.sh takes no argument"

CONTAINER_COPY=
cleanup_hook() {
	if [[ -n $CONTAINER_COPY ]]; then docker exec "$APP_CONTAINER" rm -f "$CONTAINER_COPY" >/dev/null 2>&1; fi
}

preflight

STEP="copy in the app container"
out=$(docker exec "$APP_CONTAINER" npm run -s backup:db 2>>"$LOG")
read -r copy sha <<<"$out"
name=${copy##*/}
[[ $copy =~ ^/[A-Za-z0-9/_.-]+$ && $name =~ ^app-[0-9]{8}T[0-9]{6}Z\.sqlite$ && $sha =~ ^[0-9a-f]{64}$ ]] ||
	fail "backup:db printed something unexpected"
CONTAINER_COPY=$copy

STEP="copy to the host"
run docker cp "$APP_CONTAINER:$CONTAINER_COPY" "$WORK/$name"
run docker exec "$APP_CONTAINER" rm -f "$CONTAINER_COPY"
CONTAINER_COPY=
[[ "$(sha256sum <"$WORK/$name")" == "$sha  -" ]] || fail "the copy changed on its way to the host"

STEP=encryption
run age -R "$BACKUP_RECIPIENT_FILE" -o "$WORK/$name.age" "$WORK/$name"
rm -f "$WORK/$name"

upload "$WORK/$name.age" "db/$name.age"

STEP="local copies"
mv "$WORK/$name.age" "$BACKUP_DIR/"
shopt -s nullglob
# A glob comes sorted, and the names sort by time.
local_copies=("$BACKUP_DIR"/app-*.sqlite.age)
for ((i = 0; i < ${#local_copies[@]} - LOCAL_KEEP; i++)); do rm -f "${local_copies[i]}"; done

# Only now, with tonight's copy on the remote: the old ones go.
STEP=retention
cutoff=$(date -u -d "@$(($(date -u +%s) - RETENTION_DAYS * 86400))" +%Y%m%dT%H%M%SZ)
listing=$(remote_list)
mapfile -t copies < <(grep -E '^db/app-[0-9]{8}T[0-9]{6}Z\.sqlite\.age$' <<<"$listing" | sort || true)
grep -qxF "db/$name.age" <<<"$listing" || fail "tonight's copy is not on the remote"
newest=${copies[${#copies[@]} - 1]}
deleted=0
for object in "${copies[@]}"; do
	stamp=${object#db/app-}
	stamp=${stamp%.sqlite.age}
	if [[ $object != "db/$name.age" && $object != "$newest" && $stamp < $cutoff ]]; then
		run rclone deletefile "$BACKUP_REMOTE/$object"
		deleted=$((deleted + 1))
	fi
done

clear_incoming

STEP=done
log_line "ok: db/$name.age ($(stat -c %s "$BACKUP_DIR/$name.age") bytes), $((${#copies[@]} - deleted)) copies on the remote, $deleted older than $RETENTION_DAYS days deleted"
