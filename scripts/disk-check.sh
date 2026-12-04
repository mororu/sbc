#!/usr/bin/env bash
# The nightly disk check (Story 5.4). Runs on the host as root from cron, after the backup
# (deploy/README.md, "Quiet months"): it looks at the file system that holds Docker's data (images,
# volumes, logs) and prints one warning line when it is more than LIMIT % full, or when its usage
# cannot be read. Otherwise it prints nothing. It always exits 0: it only warns, and never fails a
# cron line it runs in.
#   DISK_CHECK_DIR  the folder to look at; default: Docker's root dir, else /var/lib/docker
set -euo pipefail

LIMIT=80

warn() { printf '%s sauna-disk: WARNING %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

dir=${DISK_CHECK_DIR:-}
if [[ -z $dir ]]; then
	dir=$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || true)
	[[ -n $dir ]] || dir=/var/lib/docker
fi

# POSIX output: one header line, then the file system; the fifth field is "81%".
used=$(df -P -- "$dir" 2>/dev/null | awk 'NR == 2 { sub(/%$/, "", $5); print $5 }' || true)
if [[ ! $used =~ ^[0-9]+$ ]]; then
	warn "the disk usage of $dir could not be read"
elif ((used > LIMIT)); then
	warn "the disk of $dir is $used % full (more than $LIMIT %): see \"Quiet months\" in deploy/README.md"
fi
exit 0
