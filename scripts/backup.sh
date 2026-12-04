#!/usr/bin/env bash
# The nightly database backup (Story 5.3, AD-18). Runs on the host as root from cron
# (/etc/cron.d/sauna-booking-backup; deploy/README.md, "Backup and restore"):
#   1. `npm run backup:db` in the app container: an online copy, checked with PRAGMA integrity_check;
#   2. the copy to the host, its sha256 compared, then encrypted with age to the recipient public key;
#      the plain copy is deleted on both sides;
#   3. uploaded with rclone under `db/app-<UTC time>.sqlite.age`, through a temporary name;
#   4. the newest LOCAL_KEEP encrypted copies stay in BACKUP_DIR; remote copies older than
#      RETENTION_DAYS are deleted, never tonight's or the newest one, and not at all when the clock,
#      a copy from the future or a much smaller copy tonight says something is wrong.
# A run prints one line. A failed run exits non-zero, keeps nothing local of tonight and deletes nothing
# on the remote but its own wrong upload; the tools' output is in BACKUP_DIR/last-db.log (it names no
# credential). When retention or the clean-up of incoming/ fails after a good upload, the night is ok
# and its line ends with a WARNING.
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
# It also removes what a killed or failed earlier run left in the container.
out=$(docker exec "$APP_CONTAINER" node scripts/backup-db.ts 2>>"$LOG")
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

# Seconds since 1970 → `20261204T021500Z`, the form of the names.
at() { date -u -d "@$1" +%Y%m%dT%H%M%SZ; }

# Only now, with tonight's copy on the remote: the old ones go. Sets RESULT; returns 0 when done,
# 2 when it chose to delete nothing, 1 on a failure. Never exits: tonight's backup is good either way.
retention() {
	local now tonight listing line size object stamp previous=0 deleted=0 count=0
	local -a copies=() sizes=()
	local i cutoff
	now=$(date -u +%s) || return 1
	tonight=${name#app-}
	tonight=${tonight%.sqlite}
	if [[ $tonight < $(at $((now - CLOCK_SLACK))) || $tonight > $(at $((now + CLOCK_SLACK))) ]]; then
		RESULT="retention skipped: the copy's time $tonight is not the host's time $(at "$now")"
		return 2
	fi
	listing=$(rclone lsf --files-only --format sp --separator ' ' "$BACKUP_REMOTE/db" 2>>"$LOG") || return 1
	while read -r size object; do
		if [[ $object =~ ^app-([0-9]{8}T[0-9]{6}Z)\.sqlite\.age$ ]]; then
			copies+=("${BASH_REMATCH[1]}")
			sizes+=("$size")
		fi
	done < <(sort -k 2 <<<"$listing")
	count=${#copies[@]}
	((count > 0)) && [[ ${copies[count - 1]} == "$tonight" ]] || {
		RESULT="retention skipped: tonight's copy is not the newest on the remote (a copy from the future?)"
		return 2
	}
	((count > 1)) && previous=${sizes[count - 2]}
	if ((sizes[count - 1] * 2 < previous)); then
		RESULT="retention skipped: tonight's copy has ${sizes[count - 1]} bytes, less than half of the one before (${previous})"
		return 2
	fi
	cutoff=$(at $((now - RETENTION_DAYS * 86400))) || return 1
	for ((i = 0; i < count - 1; i++)); do
		stamp=${copies[i]}
		if [[ $stamp < $cutoff ]]; then
			run rclone deletefile "$BACKUP_REMOTE/db/app-$stamp.sqlite.age" || return 1
			deleted=$((deleted + 1))
		fi
	done
	RESULT="$((count - deleted)) copies on the remote, $deleted older than $RETENTION_DAYS days deleted"
}

STEP=retention
RESULT=
retention && status=0 || status=$?
case $status in
	0) note=$RESULT ;;
	2) note="WARNING: $RESULT; nothing deleted" ;;
	*) note="WARNING: retention failed, nothing more deleted; details in $LOG" ;;
esac
clear_incoming || note+="; WARNING: the clean-up of incoming/ failed; details in $LOG"

STEP=done
log_line "ok: db/$name.age ($(stat -c %s "$BACKUP_DIR/$name.age") bytes), $note"
