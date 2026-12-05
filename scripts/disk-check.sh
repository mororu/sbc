#!/usr/bin/env bash
# The nightly disk check (Story 5.4). Runs on the host as root from cron, after the backup
# (deploy/README.md, "Quiet months"): it looks at the file system that holds Docker's data (images,
# volumes, logs) and prints one warning line when it is more than LIMIT % full, or when its usage
# cannot be read. Otherwise it prints nothing. It always exits 0: it only warns, and never fails a
# cron line it runs in.
#   DISK_CHECK_DIR      the folder to look at; default: Docker's root dir, else /var/lib/docker
#   DISK_CHECK_TIMEOUT  seconds for `docker info` and for `df` each (default 20): a hung daemon or
#                       mount must not hold the cron job
set -euo pipefail

LIMIT=80
TIMEOUT_S=${DISK_CHECK_TIMEOUT:-20}

warn() { printf '%s sauna-disk: WARNING %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

# Runs a command, prints its stdout, drops its stderr, and kills it after TIMEOUT_S seconds. In bash, so
# it works the same where coreutils' `timeout` is missing. The output goes through a file: nothing left
# behind (the watchdog's `sleep`, a child of a killed command) holds the caller's `$(…)` open.
bounded() {
	local out pid watchdog status=0
	out=$(mktemp)
	"$@" > "$out" 2> /dev/null &
	pid=$!
	(sleep "$TIMEOUT_S" && kill -9 "$pid") > /dev/null 2>&1 &
	watchdog=$!
	wait "$pid" 2> /dev/null || status=$?
	kill "$watchdog" 2> /dev/null || true
	wait "$watchdog" 2> /dev/null || true
	cat "$out"
	rm -f "$out"
	return "$status"
}

dir=${DISK_CHECK_DIR:-}
if [[ -z $dir ]]; then
	dir=$(bounded docker info --format '{{.DockerRootDir}}' || true)
	[[ -n $dir ]] || dir=/var/lib/docker
fi

# POSIX output: one header line, then the file system; the fifth field is "81%".
used=$(bounded df -P -- "$dir" | awk 'NR == 2 { sub(/%$/, "", $5); print $5 }' || true)
if [[ ! $used =~ ^[0-9]+$ ]]; then
	warn "the disk usage of $dir could not be read"
elif ((used > LIMIT)); then
	warn "the disk of $dir is $used % full (more than $LIMIT %): see \"Quiet months\" in deploy/README.md"
fi
exit 0
