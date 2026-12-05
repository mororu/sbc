# Shared by scripts/backup.sh and scripts/backup-secrets.sh (Story 5.3); sourced, never run.
# Each setting can come from the environment; /etc/cron.d/sauna-booking-backup sets BACKUP_REMOTE
# (deploy/README.md, "Backup and restore").
# shellcheck shell=bash

# The rclone remote and bucket, e.g. `swissbackup:BUCKET`. Required.
BACKUP_REMOTE=${BACKUP_REMOTE:-}
# Root only: the last two encrypted copies, the run log and the lock.
BACKUP_DIR=${BACKUP_DIR:-/var/backups/sauna-booking}
# The age public key the copies are encrypted to (root, 644). Its private key is never on this server.
BACKUP_RECIPIENT_FILE=${BACKUP_RECIPIENT_FILE:-/etc/sauna-booking/backup-recipient.txt}
# rclone's credentials for Swiss Backup (root, 600).
export RCLONE_CONFIG=${RCLONE_CONFIG:-/root/.config/rclone/rclone.conf}
APP_CONTAINER=${APP_CONTAINER:-sauna-booking-app-1}
ENV_FILE=${ENV_FILE:-/opt/sauna-booking/.env}

# Remote database copies older than this are deleted (privacy statement, `privacy_backups_body`).
readonly RETENTION_DAYS=30
readonly LOCAL_KEEP=2
# How far the time in tonight's copy name may be from the host's clock, in seconds.
readonly CLOCK_SLACK=600

JOB=${JOB:?}
STEP=start
WORK=
LOGGED=0
LOG=

# One line per run: the result, or what failed. The tools' own output goes to $LOG only.
log_line() { printf '%s sauna-backup %s: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$JOB" "$*"; }

fail() {
	log_line "FAILED: $*"
	LOGGED=1
	exit 1
}

# Runs a tool with its output into the run log.
run() { "$@" >>"$LOG" 2>&1; }

# Called on every exit: removes this run's local leftovers, and logs the step a failure happened in.
cleanup_hook() { :; }
on_exit() {
	local status=$?
	set +e
	cleanup_hook
	[[ -n $WORK ]] && rm -rf "$WORK"
	if ((status != 0 && LOGGED == 0)); then
		log_line "FAILED: $STEP (exit $status); details in ${LOG:-no log}"
	fi
	exit "$status"
}
trap on_exit EXIT

mode_is() { [[ "$(stat -c '%u %a' "$1" 2>/dev/null)" == "0 $2" ]]; }

# Everything a run needs, checked before anything is copied or sent.
preflight() {
	STEP=preflight
	((EUID == 0)) || fail "run as root (sudo)"
	local tool
	for tool in docker rclone age flock sha256sum stat; do
		command -v "$tool" >/dev/null || fail "$tool is not installed"
	done
	[[ $BACKUP_REMOTE =~ ^[A-Za-z0-9_.-]+:[^[:space:]]+$ ]] || fail "BACKUP_REMOTE must be set to REMOTE:BUCKET"
	[[ -f $RCLONE_CONFIG ]] || fail "no rclone config at $RCLONE_CONFIG"
	mode_is "$RCLONE_CONFIG" 600 || fail "$RCLONE_CONFIG must be owned by root with mode 600"
	[[ -f $BACKUP_RECIPIENT_FILE ]] || fail "no age recipient at $BACKUP_RECIPIENT_FILE"
	mode_is "$BACKUP_RECIPIENT_FILE" 644 || fail "$BACKUP_RECIPIENT_FILE must be owned by root with mode 644"
	if grep -q 'AGE-SECRET-KEY' "$BACKUP_RECIPIENT_FILE"; then
		fail "$BACKUP_RECIPIENT_FILE holds a private key: it belongs in the password manager only. Delete it from this server"
	fi
	grep -Eqx 'age1[0-9a-z]{58}' "$BACKUP_RECIPIENT_FILE" || fail "$BACKUP_RECIPIENT_FILE holds no age public key (age1...)"
	if grep -Evx 'age1[0-9a-z]{58}|#.*|[[:space:]]*' "$BACKUP_RECIPIENT_FILE" >/dev/null; then
		fail "$BACKUP_RECIPIENT_FILE holds a line that is not an age public key"
	fi
	umask 077
	mkdir -p "$BACKUP_DIR"
	chmod 700 "$BACKUP_DIR"
	# One job at a time: both jobs use the remote's `incoming/`.
	exec 9>"$BACKUP_DIR/.lock"
	flock -w 900 9 || fail "another backup job still runs"
	# What a run that was killed left behind; never a backup.
	rm -rf "$BACKUP_DIR"/work.*
	LOG="$BACKUP_DIR/last-$JOB.log"
	: >"$LOG"
	WORK=$(mktemp -d "$BACKUP_DIR/work.XXXXXX")
}

utc_stamp() { date -u +%Y%m%dT%H%M%SZ; }

# Every object of the bucket, as `folder/name`.
remote_list() { rclone lsf -R --files-only "$BACKUP_REMOTE" 2>>"$LOG"; }

# Uploads a local file to `folder/name` in the bucket: first under a name in `incoming/`, renamed only
# when the upload is complete, so the final name never stands for half a file.
upload() {
	local file=$1 dest=$2 listing size
	local temp="incoming/${dest##*/}.partial"
	STEP="upload of $dest"
	listing=$(remote_list)
	if grep -qxF "$dest" <<<"$listing"; then fail "$dest exists on the remote already"; fi
	run rclone copyto "$file" "$BACKUP_REMOTE/$temp"
	run rclone moveto "$BACKUP_REMOTE/$temp" "$BACKUP_REMOTE/$dest"
	size=$(rclone lsf --format s "$BACKUP_REMOTE/$dest" 2>>"$LOG") || size=none
	if [[ $size != "$(stat -c %s "$file")" ]]; then
		# Never leave a final name on an object that is not the whole file.
		run rclone deletefile "$BACKUP_REMOTE/$dest" || true
		fail "$dest had $size bytes on the remote, not $(stat -c %s "$file"); it was deleted"
	fi
}

# After a complete upload: what earlier runs left in `incoming/` more than a day ago was never a backup.
# A younger object may be another run's upload. Returns non-zero on a failure, never exits.
clear_incoming() {
	local listing
	listing=$(remote_list) || return 1
	if grep -q '^incoming/' <<<"$listing"; then
		run rclone delete --min-age 24h "$BACKUP_REMOTE/incoming" || return 1
	fi
	return 0
}
