#!/usr/bin/env bash
# The encrypted copy of the secrets (Story 5.3, AD-18): encrypts /opt/sauna-booking/.env with age to the
# recipient public key and uploads it with rclone under `secrets/env-<UTC time>.age`, through a temporary
# name. Only when .env changed since the last upload or the remote holds no copy, or always with --force:
#   sudo /opt/sauna-booking/scripts/backup-secrets.sh [--force]
# Runs nightly from cron too. The plain file never leaves this server; secret copies are never deleted
# by this script. A run prints one line; a failed run exits non-zero and uploads again next time.
set -euo pipefail
JOB=secrets
# shellcheck source=scripts/backup-lib.sh
source "$(dirname "$(readlink -f "$0")")/backup-lib.sh"

force=0
if (($# == 1)) && [[ $1 == --force ]]; then force=1; elif (($# > 0)); then fail "the only option is --force"; fi

preflight
[[ -f $ENV_FILE ]] || fail "no $ENV_FILE"
mode_is "$ENV_FILE" 600 || fail "$ENV_FILE must be owned by root with mode 600"

STEP="change check"
state="$BACKUP_DIR/env.sha256"
hash=$(sha256sum <"$ENV_FILE")
listing=$(remote_list)
# A remote without any copy (a new bucket, copies deleted by hand) gets one whatever the state says.
if ! grep -qE '^secrets/env-[0-9]{8}T[0-9]{6}Z\.age$' <<<"$listing"; then force=1; fi
if ((force == 0)) && [[ -f $state && "$(<"$state")" == "$hash" ]]; then
	log_line "unchanged since the last upload, nothing uploaded"
	exit 0
fi

STEP=encryption
name="env-$(utc_stamp).age"
run age -R "$BACKUP_RECIPIENT_FILE" -o "$WORK/$name" "$ENV_FILE"

upload "$WORK/$name" "secrets/$name"
# Only after the upload: a failed one is tried again on the next run.
printf '%s\n' "$hash" >"$state"

clear_incoming

STEP=done
log_line "ok: secrets/$name"
