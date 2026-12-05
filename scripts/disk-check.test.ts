// Story 5.4 matrix, "Disk": scripts/disk-check.sh against stand-ins for `df` and `docker` on PATH,
// so no real disk and no Docker daemon decide the outcome.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const SCRIPT = resolve(import.meta.dirname, 'disk-check.sh');
const stubs = mkdtempSync(join(tmpdir(), 'sauna-disk-check-'));
const asked = join(stubs, 'df-asked');

// `df -P DIR`: the header and one file system whose capacity is DF_USE; DF_OUT replaces the output,
// DF_FAIL makes it fail, DF_HANG makes it hang. It notes the folder it was asked about.
writeFileSync(
	join(stubs, 'df'),
	`#!/bin/sh
printf '%s\\n' "$*" > "${asked}"
[ -n "$DF_HANG" ] && sleep 30
[ -n "$DF_FAIL" ] && { echo "df: cannot read" >&2; exit 1; }
if [ -n "$DF_OUT" ]; then printf '%s\\n' "$DF_OUT"; exit 0; fi
printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n/dev/vda1 20509264 16000000 4509264 %s /\\n' "$DF_USE"
`
);
// `docker info --format {{.DockerRootDir}}`: DOCKER_ROOT, or fails without it (no daemon). It always
// writes to stderr, as the real one does without a daemon; DOCKER_HANG makes it hang.
writeFileSync(
	join(stubs, 'docker'),
	`#!/bin/sh\necho "Cannot connect to the Docker daemon" >&2\n[ -n "$DOCKER_HANG" ] && sleep 30\n[ -n "$DOCKER_ROOT" ] || exit 1\nprintf '%s\\n' "$DOCKER_ROOT"\n`
);
for (const name of ['df', 'docker']) chmodSync(join(stubs, name), 0o755);

afterAll(() => rmSync(stubs, { recursive: true, force: true }));

function run(env: Record<string, string>) {
	const from = performance.now();
	const result = spawnSync('bash', [SCRIPT], { env: { PATH: `${stubs}:/usr/bin:/bin`, ...env }, encoding: 'utf8', timeout: 20_000 });
	const lines = result.stdout.split('\n').filter(Boolean);
	return { code: result.status, lines, stderr: result.stderr, asked: readFileSync(asked, 'utf8').trim(), ms: performance.now() - from };
}
const quiet = ({ ms: _ms, ...rest }: ReturnType<typeof run>) => rest;

const WARNING = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ sauna-disk: WARNING /;

describe('disk-check.sh', () => {
	it.each(['0%', '79%', '80%'])('is silent at %s and exits 0', (use) => {
		expect(quiet(run({ DF_USE: use, DOCKER_ROOT: '/var/lib/docker' }))).toEqual({ code: 0, lines: [], stderr: '', asked: '-P -- /var/lib/docker' });
	});

	it.each(['81%', '100%'])('prints one warning line at %s and exits 0', (use) => {
		const { code, lines, stderr } = run({ DF_USE: use, DOCKER_ROOT: '/var/lib/docker' });
		expect(code).toBe(0);
		expect(stderr).toBe('');
		expect(lines).toHaveLength(1);
		expect(lines[0]).toMatch(WARNING);
		expect(lines[0]).toContain(`the disk of /var/lib/docker is ${use.replace('%', ' %')} full (more than 80 %)`);
	});

	it.each([
		['df fails', { DF_FAIL: '1' }],
		['df prints no file system', { DF_OUT: 'Filesystem 1024-blocks Used Available Capacity Mounted on' }],
		['df prints no number', { DF_OUT: 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/vda1 1 1 1 -% /' }]
	])('warns when the usage cannot be read (%s), and exits 0', (_what, env) => {
		const { code, lines, stderr } = run({ DOCKER_ROOT: '/var/lib/docker', ...env });
		expect(code).toBe(0);
		expect(stderr).toBe('');
		expect(lines).toHaveLength(1);
		expect(lines[0]).toMatch(WARNING);
		expect(lines[0]).toContain('the disk usage of /var/lib/docker could not be read');
	});

	it('gives up on a hanging df within the timeout: one warning, nothing on stderr, exit 0', () => {
		const { code, lines, stderr, ms } = run({ DOCKER_ROOT: '/var/lib/docker', DF_HANG: '1', DISK_CHECK_TIMEOUT: '1' });
		expect({ code, stderr, lines: lines.length }).toEqual({ code: 0, stderr: '', lines: 1 });
		expect(lines[0]).toContain('the disk usage of /var/lib/docker could not be read');
		expect(ms).toBeLessThan(8000);
	});

	it('gives up on a hanging docker within the timeout and looks at /var/lib/docker', () => {
		const { code, lines, stderr, asked: dir, ms } = run({ DOCKER_ROOT: '/srv/docker', DOCKER_HANG: '1', DF_USE: '50%', DISK_CHECK_TIMEOUT: '1' });
		expect({ code, lines, stderr, dir }).toEqual({ code: 0, lines: [], stderr: '', dir: '-P -- /var/lib/docker' });
		expect(ms).toBeLessThan(8000);
	});

	it("looks at Docker's root dir, else /var/lib/docker, unless DISK_CHECK_DIR names one", () => {
		expect(run({ DF_USE: '50%', DOCKER_ROOT: '/srv/docker data' }).asked).toBe('-P -- /srv/docker data');
		expect(run({ DF_USE: '50%' }).asked).toBe('-P -- /var/lib/docker');
		expect(run({ DF_USE: '50%', DOCKER_ROOT: '/srv/docker', DISK_CHECK_DIR: '/mnt/x' }).asked).toBe('-P -- /mnt/x');
	});

	it('is valid bash with strict mode', () => {
		expect(spawnSync('bash', ['-n', SCRIPT]).status).toBe(0);
		expect(readFileSync(SCRIPT, 'utf8')).toMatch(/^#!\/usr\/bin\/env bash\n[\s\S]*^set -euo pipefail$/m);
	});
});
