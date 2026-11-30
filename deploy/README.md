# Deployment

One Infomaniak VPS Lite (1 vCPU, 2 GB RAM, 20 GB) runs the booking app and serves the website, behind one Caddy (AD-17). The operator does everything below on the VPS.

| Address | Served by |
| --- | --- |
| `buchen.luegiseesauna.ch` | this app (`app`, port 3000 on the compose network only) |
| `luegiseesauna.ch` | the static website, from `/opt/sauna-luegisee/site` |
| `www.luegiseesauna.ch` | redirect to the apex |

The GitHub repository is and stays **public** (decided 2026-11-30), so the VPS clones it without a token. Nothing secret may ever be committed: no password, no key, no `.env`, no keybox or gate code, no guest data, not even for a moment, because the history stays readable.

**How to read the blocks**

- Every block is for a **bash shell on the VPS, as your normal login user**; what needs root says `sudo`. The first line says the folder, or nothing when the folder does not matter.
- Paste one block at a time and read its output before the next. When it says `STOP`, `fatal` or `error`, or looks different from the text, stop and do not go on.
- Never use `sudo -E`, and never paste the output of `docker compose config` or `docker inspect` (without `-f`) anywhere: they show the secrets.
- **Never run** `docker compose down -v`, `docker volume prune`, `docker system prune` or `docker image prune -a`: they delete the database, the certificates or the image you would go back to.

## Order

1. **Story 5.2 comes first** (sender address, mailbox, SMTP user and password, SPF/DKIM/DMARC). In production the app refuses to start without all of `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM`, so there is no first start before the mailbox exists. The delivery tests of Story 5.2 follow after the first start.
2. DNS and the host, then the code, the secrets, the first deploy.
3. The site is up but **not announced** until the readiness check (Story 5.5) runs clean on the VPS, and backups (5.3) and hardening (5.4) are done.

## Folders

| Path | What |
| --- | --- |
| `/opt/sauna-booking` | a checkout of this repository, owned by root, so `git` there needs `sudo`; `docker compose` runs here |
| `/opt/sauna-booking/.env` | the secrets, owner root, mode 600, never in git |
| `/opt/sauna-luegisee/site` | the website, copied there by its own rsync |
| `/opt/sauna-luegisee/deploy` | the website's deploy folder with the one `Caddyfile` for all three names |

Caddy mounts the two website **directories** read-only. Never mount the `Caddyfile` as a single file: rsync replaces it, and Caddy would keep the old one.

Volumes: `sauna-booking_app_data` (the database), `sauna-booking_caddy_data` (certificates), `sauna-booking_caddy_config`.

## DNS

At Infomaniak, `A` records of `luegiseesauna.ch`, `www` and `buchen` on the VPS address. **No `AAAA` record** on any of the three. Let's Encrypt prefers IPv6, so a wrong or old `AAAA` makes the certificate fail. And without IPv6 on the compose network, Docker's proxy may hand Caddy one and the same address for all IPv6 visitors, who would then share one sign-in limit. Only add `AAAA` later, together with server check 10 over IPv6. The mail records stay untouched.

```bash
for n in luegiseesauna.ch www.luegiseesauna.ch buchen.luegiseesauna.ch; do
  for r in 1.1.1.1 9.9.9.9; do
    echo "$n @$r  A: $(dig +short A "$n" "@$r" | tr '\n' ' ') AAAA: $(dig +short AAAA "$n" "@$r" | tr '\n' ' ')"
  done
done
```

Go on only when all six lines show the VPS address after `A:` and nothing after `AAAA:`. Caddy asks Let's Encrypt as soon as it starts, and failed tries are rate limited. (`dig` is in the package `dnsutils` or `bind9-dnsutils`.)

## Preparing the host (once)

**Docker and Compose 5.7.0.** The commands assume Debian or Ubuntu with Docker's own apt repository (<https://docs.docker.com/engine/install/>). First see what is there:

```bash
docker --version
docker compose version
apt-cache madison docker-compose-plugin
```

If `docker compose version` is not 5.7.0, copy the version text of the 5.7.0 line from the last command in place of `VERSION-TEXT`. If there is no such line, stop and ask: do not take another version silently.

```bash
sudo apt-get update
sudo apt-get install docker-compose-plugin=VERSION-TEXT
docker compose version
```

Docker must start at boot:

```bash
sudo systemctl enable --now docker
systemctl is-enabled docker
```

**Swap**, 2 GB, also after a reboot. The image is built on the box, and without swap the build can get the running app killed. This block changes nothing when there is swap or a `/swapfile` already:

```bash
if [ -n "$(sudo swapon --show --noheadings)" ] || [ -e /swapfile ] || grep -q swap /etc/fstab; then
  echo "STOP: there is swap, a /swapfile or an fstab entry already. Nothing was changed:"
  sudo swapon --show
  grep swap /etc/fstab || true
else
  sudo fallocate -l 2G /swapfile &&
    sudo chmod 600 /swapfile &&
    sudo mkswap /swapfile &&
    sudo swapon /swapfile &&
    echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
fi
```

```bash
sudo swapon --show
grep swap /etc/fstab
```

**Firewall**: only SSH, 80 and 443 (TCP) from outside, both in the Infomaniak Manager and in UFW. Docker bypasses UFW for published ports, so the app never gets a `ports:` entry. UDP 443 (HTTP/3) is not published.

```bash
sudo ufw status verbose
```

## The code (once)

```bash
test ! -e /opt/sauna-booking && sudo git clone https://github.com/mororu/sbc.git /opt/sauna-booking || echo "STOP: /opt/sauna-booking exists already, or the clone failed"
```

## Secrets (once, after the clone)

Decided 2026-11-29: one file `/opt/sauna-booking/.env`, owner root, mode 600, which Docker Compose reads. Compose hands each service only the variables named in `docker-compose.yml`: the app its seven, Caddy `ACME_EMAIL` and nothing else.

This creates the file only when there is none. An existing `.env` is never overwritten, and with it `GUEST_KEY_SECRET`:

```bash
cd /opt/sauna-booking &&
  if sudo test -e .env; then echo "STOP: .env exists already, nothing was changed"; else sudo install -o root -g root -m 600 .env.production.example .env; fi
```

```bash
cd /opt/sauna-booking && sudoedit .env
```

- `GUEST_KEY_SECRET`: run `openssl rand -hex 32` **once**, put the value into `.env` and into the operators' password manager the same day, and never make a new one (AD-22).
- The SMTP values come from Story 5.2, also kept in the password manager.
- `ACME_EMAIL` must be set: with an empty value Caddy rejects its Caddyfile and the website would be down. Compose therefore refuses to run when it is missing or empty.
- **Put every value in single quotes**: `SMTP_PASS='pa$$w#1 x'`. Compose then takes it as it is, with `$`, `#`, spaces and backslashes. Only a single quote inside the value needs a backslash: `\'`.
- **A value that ends in a backslash** cannot be in single quotes (`\'` would not close them), and Compose then refuses the whole file. Better make a new password. If it has to stay, use double quotes and write `\` as `\\`, `"` as `\"` and `$` as `\$`: the value `ab$c\` becomes `"ab\$c\\"`.
- A variable of the same name in your shell would win over `.env`; plain `sudo` drops those, `sudo -E` does not.

Check it, without showing a value:

```bash
cd /opt/sauna-booking
sudo stat -c '%U:%G %a' .env
sudo docker compose config --quiet && echo "compose can read it"
echo "empty values: $(sudo grep -cE "^[A-Z_]+=(''|\"\")?[[:space:]]*$" .env || true)"
```

Expected: `root:root 600`, `compose can read it`, `empty values: 0`.

## First deploy

**1. Build**, while the website keeps running:

```bash
cd /opt/sauna-booking && sudo docker compose build --build-arg COMMIT="$(sudo git rev-parse HEAD)" app
```

**2. The Caddyfile.** The website's notes keep the `buchen` block commented out until this deploy, so check that it is active. Expected: one line each, and neither starts with `#`.

```bash
grep -n '^buchen\.luegiseesauna\.ch' /opt/sauna-luegisee/deploy/Caddyfile
grep -nE '^[[:space:]]*reverse_proxy app:3000' /opt/sauna-luegisee/deploy/Caddyfile
```

If a line is missing, change it in the website's own folder and copy it over the usual way, not on the server. Then let the real Caddy read it, with the mounted directory and the real environment. It publishes no port and asks for no certificate:

```bash
cd /opt/sauna-booking && sudo docker compose run --rm --no-deps -T caddy caddy validate --config /etc/caddy/Caddyfile && echo "Caddyfile is valid"
```

**3. DNS**: run the block under "DNS" once more.

**4. Think about HSTS.** From the first visit over HTTPS, browsers refuse plain HTTP for these names for a year (`Strict-Transport-Security`). The interim project `sauna-website` serves plain HTTP only. Going back to it later means that everyone who has visited since sees an error on the domain; only the IP address still works. So from here on a problem of the app is **never** a reason to go back: stop only the app (below).

**5. Stop the interim website project** (it holds ports 80 and 443) **and start everything:**

```bash
cd /opt/sauna-luegisee/deploy && sudo docker compose -f compose.website.yml down
```

```bash
cd /opt/sauna-booking && sudo docker compose up -d --no-build
sudo docker compose ps
sudo docker compose logs --tail 50 app caddy
```

**6. The admin password**, typed at the prompt, twice, never shown:

```bash
cd /opt/sauna-booking && sudo docker compose exec app npm run set-admin-password
```

If something is wrong:

- **The app:** `docker compose ps` says `Restarting` and the log names the missing variable. The website is served all the same. To stop the app alone (the website stays, `buchen` answers 502):

  ```bash
  cd /opt/sauna-booking && sudo docker compose stop app
  ```

- **Caddy itself**, right after step 5, before anyone has visited over HTTPS: go back to the interim project. Later only as a last resort, see 4. Note: without `-v`.

  ```bash
  cd /opt/sauna-booking && sudo docker compose down
  ```

  ```bash
  cd /opt/sauna-luegisee/deploy && sudo docker compose -f compose.website.yml up -d
  ```

From now on `sauna-website` stays stopped. After a change of the `Caddyfile`, validate (the block in 2) and then:

```bash
cd /opt/sauna-booking && sudo docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
```

## Password

- Change it on `/admin/settings`. Forgotten: the block below replaces it and signs out every admin. Without `--reset` the command refuses to replace one.
- Type it at the prompt. Never `echo … |` it: that leaves it in the shell history.

```bash
cd /opt/sauna-booking && sudo docker compose exec app npm run set-admin-password -- --reset
```

## Update

Before: `npm test`, `npm run test:browser` and `npm run deploy:check` (both platforms) pass on the dev machine for the commit.

Do all of it in **one terminal session**; the blocks share the variable `RUNNING`.

**1. Which commit runs now?** Write it down: it is where a rollback goes to. The block also keeps its image under the commit, and never moves a tag that exists, so a second attempt cannot replace the good image.

```bash
RUNNING=$(sudo docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' sauna-booking-app-1)
IMAGE=$(sudo docker inspect -f '{{.Image}}' sauna-booking-app-1)
echo "running commit: $RUNNING"
```

It must be 40 characters of hex. If not, the image was built without its commit; stop and ask.

```bash
sudo docker image inspect -f 'kept already' "sauna-booking-app:$RUNNING" 2> /dev/null || sudo docker tag "$IMAGE" "sauna-booking-app:$RUNNING"
sudo docker image ls sauna-booking-app
```

**2. Is there a migration?** Compared with the commit that **runs**, not with the last pull, and before anything is built:

```bash
cd /opt/sauna-booking && sudo git fetch origin && sudo git diff --stat "$RUNNING" origin/main -- src/lib/server/db/migrations && echo "compared with $RUNNING"
```

Only `compared with …`: no migration. Files listed above it: there is a migration; note that for step 4.

**3. Build, while the app keeps serving:**

```bash
cd /opt/sauna-booking && sudo git status --short && sudo git checkout main && sudo git merge --ff-only origin/main && sudo docker compose build --build-arg COMMIT="$(sudo git rev-parse HEAD)" app
```

**4. Only with a migration: stop, look, copy.** Migrations only go forward, and old code may not run on the new tables. Without a migration skip to 5.

```bash
cd /opt/sauna-booking && sudo docker compose stop app
sudo docker inspect -f 'running {{.State.Running}}, exit code {{.State.ExitCode}}' sauna-booking-app-1
sudo docker run --rm -v sauna-booking_app_data:/data caddy:2.11.9-alpine ls -la /data
```

Expected: `running false, exit code 0`, and `app.sqlite` without `app.sqlite-wal`. Otherwise the stop was not clean: `sudo docker compose start app` (the old container), wait a minute, and do this step again. If it stays unclean, go on all the same; the copy takes the `-wal` along, and the files belong together.

<!-- deploy-check: copy -->
```bash
[ "$(sudo docker inspect -f '{{.State.Running}}' sauna-booking-app-1)" = false ] &&
  sudo docker run --rm -e RUNNING="$RUNNING" -v sauna-booking_app_data:/data caddy:2.11.9-alpine sh -c '
    set -e
    d="/data/before-update-${RUNNING:?}"
    test ! -e "$d"
    rm -rf /data/copying
    mkdir -m 700 /data/copying
    cp -p /data/app.sqlite* /data/copying/
    sync
    mv /data/copying "$d"
    ls -la "$d"
    echo "copied to $d"' || echo "STOP: not copied. The app is running, or there is a copy for this commit already"
```

**5. Start the new image.** It replaces only `app`; migrations run at the start.

```bash
cd /opt/sauna-booking && sudo docker compose up -d --no-build
sudo docker compose ps
sudo docker compose logs --tail 30 app
```

Try a page, a sign-in and the day view. The app is away for a few seconds (with a migration, since step 4); Caddy answers 502 meanwhile. A stop normally takes no time and at most 30 s: running requests (10 s), the mail being sent (until 12 s after the signal), the last write and the WAL checkpoint (5 s each).

**6. When you are sure the update stays** (a day or two later): remove the copy. It holds personal data that the purge (FR-28) cannot reach.

<!-- deploy-check: remove -->
```bash
sudo docker run --rm -v sauna-booking_app_data:/data caddy:2.11.9-alpine sh -c '
  rm -rf /data/before-update-* /data/replaced-* /data/copying
  ls -la /data'
```

And the images that are not needed any more. Keep `latest` and the commit that ran before it; remove older commits one by one, by their full name. The second line only removes images without a name.

```bash
sudo docker image ls sauna-booking-app
sudo docker image prune -f
```

```bash
sudo docker image rm sauna-booking-app:OLDER-COMMIT
```

The build downloads the npm packages and, through Paraglide, the two inlang plugins named in `project.inlang/settings.json` from jsDelivr.

## Rollback

The commit to go back to is the one written down in step 1 of the update. Put it in place of `COMMIT`:

```bash
GOOD=COMMIT
sudo docker image inspect -f 'image is there: {{.Created}}' "sauna-booking-app:$GOOD"
```

**Was there a migration between that commit and the one running now?** (Step 2 of the update.) If **yes**, do the stop and the restore below first. If **no**, skip them.

**Only with a migration. A.** Know what the restored copy undoes, everything since the copy was made:

- Bookings made since are **lost**. Call those guests; their confirmations are out. Read them off the day view **before** you stop the app, if it still shows it.
- Bookings deleted since are back, blocks made or deleted since too; calls marked as done and replies marked as sent are open again.
- Settings, seasons, the keybox code and the admin password are as they were; sign-ins since then are gone.
- Contact data purged since is back, until the worker purges it again at its next tick.
- Mails that were still waiting at the time of the copy are **sent again** as soon as the app starts, confirmations, keybox codes (with the old code) and heat changes alike.

**B.** Stop, and look:

```bash
cd /opt/sauna-booking && sudo docker compose stop app
sudo docker inspect -f 'running {{.State.Running}}, exit code {{.State.ExitCode}}' sauna-booking-app-1
sudo docker run --rm -v sauna-booking_app_data:/data caddy:2.11.9-alpine sh -c 'ls -la /data /data/before-update-*'
```

`running false` must be there, and the folder `before-update-` of the good commit with `app.sqlite` in it.

**C.** Put the copy back. The present files move to a folder of their own, with their `-wal` and `-shm`: a leftover `-wal` next to the restored file would damage it.

<!-- deploy-check: restore -->
```bash
[ "$(sudo docker inspect -f '{{.State.Running}}' sauna-booking-app-1)" = false ] &&
  sudo docker run --rm -e GOOD="$GOOD" -v sauna-booking_app_data:/data caddy:2.11.9-alpine sh -c '
    set -e
    d="/data/before-update-${GOOD:?}"
    r="/data/replaced-$GOOD"
    test -s "$d/app.sqlite"
    test ! -e "$r"
    mkdir -m 700 "$r"
    mv /data/app.sqlite* "$r"/
    cp -p "$d"/app.sqlite* /data/
    sync
    ls -la /data
    echo "restored from $d"' || echo "STOP: not restored. The app is running, there is no copy for this commit, or this was done before"
```

**With and without a migration.** First the checkout, so that `docker-compose.yml` belongs to the image, then the image, then the start:

```bash
cd /opt/sauna-booking && sudo git checkout --detach "$GOOD" && sudo docker tag "sauna-booking-app:$GOOD" sauna-booking-app:latest && sudo docker compose up -d --no-build
sudo docker compose ps
sudo docker compose logs --tail 30 app
```

Do not build now. When a fix is on `main`, the next update brings the checkout back to `main` (its step 3). Its step 4 refuses to make a second copy for the same commit, so first check that the rollback stays, and remove the copy and the replaced files with the block in step 6 of the update.

The copy is no backup; backups are Story 5.3.

## Local check

`npm run deploy:check` on the dev machine (Docker running) builds the image from the committed state for linux/arm64 and linux/amd64 and runs the compose file behind a test Caddy with its own certificate authority: no published port, no real certificate, secrets made for the run, everything of its own removed afterwards. It also runs the copy, restore and remove blocks of these notes on its own volume. `-- --static` needs no daemon, `-- --native` skips the other platform. `npm run test:browser` covers a stop while a mail hangs.

It cannot check: real DNS and certificates, the firewall, the build under 2 GB, a reboot, real client addresses (IPv6 included), real mail, the password prompt at a terminal, Compose 5.7.0, and the `git`, `apt`, `swap` and `.env` commands of these notes.

### Memory limit

`mem_limit: 512m`. Measured on 2026-11-29 (linux/arm64, Docker Desktop): peak 305 to 307 MiB with five argon2 checks at once (64 MiB each, at most four run side by side) and 100 pages. Node's own heap limit in such a container is 268 MiB, so heap and argon2 could together go above 512 MiB; nothing in the measurement came near, and swap takes the rest. Measure again on the VPS (check 14).

## Checks on the server

Fill in the date and what was seen. Story 5.1 stays in review until every row has a result. Commands run in `/opt/sauna-booking` unless another machine is named.

| # | Check | How | Date | Result |
| --- | --- | --- | --- | --- |
| 1 | DNS of the three names | the block under "DNS", before Caddy starts: `A` only | | |
| 2 | Firewall | from another network: `nc -vz VPS-ADDRESS 3000` fails, 22, 80 and 443 answer | | |
| 3 | Versions and ports | `docker compose version` is 5.7.0; `sudo docker ps`: only `caddy` publishes ports, 80 and 443; `sauna-website` is gone | | |
| 4 | Certificates | `https://` on all three names without a warning; `www` ends on the apex | | |
| 5 | HTTP | `curl -sI http://buchen.luegiseesauna.ch/` is a 308 to `https://`; `/admin` only over HTTPS | | |
| 6 | Forms | a booking and a sign-in work (not refused as cross-origin); then delete the test booking | | |
| 7 | Secrets | the check block under "Secrets"; `GUEST_KEY_SECRET` is in the password manager | | |
| 8 | Missing variable | with `SMTP_PASS=''` in `.env`: `sudo docker compose up -d --no-build app`, the log names it, the website is served; put it back, the same command again | | |
| 9 | Password | prompt stores it; a second run refuses; sign-in works; nothing in `history` or the logs | | |
| 10 | Rate limit | the block below from a laptop: five times 400, then 429 (the spoofed address is ignored). Right after it, a phone on mobile data still signs in. With an `AAAA` record: again with `curl -6` | | |
| 11 | Logs | after 6, 9 and 10: `sudo docker compose logs app caddy` holds no name, email, mobile, code or password, and no client address or URL per request, **except** Caddy's error lines (`http.log.error`) for requests while the app was away: they name address and URL. Whether they stay is an open decision (see "Known"), not a failure of this check | | |
| 12 | Build under load | `sudo swapon --show` has 2 GB; during `sudo docker compose build --no-cache --build-arg COMMIT="$(sudo git rev-parse HEAD)" app` the site keeps answering; afterwards `sudo docker inspect -f '{{.State.OOMKilled}} {{.RestartCount}}' sauna-booking-app-1` is `false 0` | | |
| 13 | Update | an update by the notes replaces only `app`; earlier bookings are there | | |
| 14 | Memory | `sudo docker compose exec app cat /sys/fs/cgroup/memory.peak` after a day | | |
| 15 | Stop | `time sudo docker compose stop app` is well below 30 s; `sudo docker inspect -f '{{.State.ExitCode}}' sauna-booking-app-1` is 0; then `sudo docker compose start app` | | |
| 16 | Reboot | `sudo reboot`: `caddy` and `app` come back by themselves | | |

For check 10, on a laptop, with made-up passwords only:

```bash
for i in 1 2 3 4 5 6; do
  curl -s -o /dev/null -w '%{http_code}\n' -H 'Accept: text/html' -H 'Origin: https://buchen.luegiseesauna.ch' -H "X-Forwarded-For: 203.0.113.$i" --data "username=admin&to=/admin&password=not-the-password-$i" https://buchen.luegiseesauna.ch/admin/login
done
```

## Known

- **Open decision:** while the app cannot be reached (an update, a crash), Caddy writes an **error** log line per request with the client address and the URL (seen in the local check). It is not an access log, and no URL of the app holds contact data, but a confirmation URL holds the booking's public id. Turning it off would be a change of the website's `Caddyfile` (`log default { exclude http.log.error }` in the global options).
- A mail cut off by a stop may go out twice (AD-23).
