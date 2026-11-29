# Deployment

One Infomaniak VPS Lite (1 vCPU, 2 GB RAM, 20 GB) runs the booking app and serves the website, behind one Caddy (AD-17). Everything below is done by the operator on the VPS. No secret value belongs in this file, in git or in a chat.

| Address | Served by |
| --- | --- |
| `buchen.luegiseesauna.ch` | this app (`app`, port 3000 on the compose network only) |
| `luegiseesauna.ch` | the static website, from `/opt/sauna-luegisee/site` |
| `www.luegiseesauna.ch` | redirect to the apex |

## Order

1. **Story 5.2 comes first** (sender address, mailbox, SMTP user and password, SPF/DKIM/DMARC). In production the app refuses to start without all of `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM`, so there is no first start before the mailbox exists. The delivery tests of Story 5.2 follow after the first start.
2. DNS, then the preparation below, then the first deploy.
3. The site is up but **not announced** until the readiness check (Story 5.5) runs clean on the VPS, and backups (5.3) and hardening (5.4) are done.

## Folders

| Path | What |
| --- | --- |
| `/opt/sauna-booking` | a checkout of this repository; `docker compose` runs here |
| `/opt/sauna-booking/.env` | the secrets, owner root, mode 600, never in git |
| `/opt/sauna-luegisee/site` | the website, copied there by its own rsync |
| `/opt/sauna-luegisee/deploy` | the website's deploy folder with the one `Caddyfile` for all three names |

Caddy mounts the two website **directories** read-only. Never mount the `Caddyfile` as a single file: rsync replaces it, and Caddy would keep the old one.

Volumes: `sauna-booking_app_data` (the database), `sauna-booking_caddy_data` (certificates), `sauna-booking_caddy_config`. **Never run `docker compose down -v`**: it deletes them.

## DNS

At Infomaniak, `A` records of `luegiseesauna.ch`, `www` and `buchen` on the VPS address. Wait until all three resolve from public resolvers before Caddy starts (it asks Let's Encrypt at once, and failed tries are rate limited):

```bash
for n in luegiseesauna.ch www.luegiseesauna.ch buchen.luegiseesauna.ch; do dig +short A $n @1.1.1.1; dig +short A $n @9.9.9.9; done
```

Set no `AAAA` record unless IPv6 is checked: without IPv6 on the compose network, Docker's proxy hands Caddy its own address for every IPv6 visitor. They would then share one sign-in limit. Check it with "Rate limit" below over IPv6 before keeping an `AAAA` record. The mail records stay untouched.

## Preparing the host (once)

**Docker** with Compose 5.7.0, started at boot: `sudo systemctl enable --now docker`, `docker compose version`.

**Swap**, 2 GB, also after a reboot. The image is built on the box, and without swap the build can get the running app killed:

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
swapon --show
```

**Firewall**: only SSH, 80 and 443 (TCP) from outside, both in the Infomaniak Manager and in UFW. Docker bypasses UFW for published ports, so the app never gets a `ports:` entry. UDP 443 (HTTP/3) is not published.

```bash
sudo ufw status verbose
```

## Secrets

Decided 2026-11-29: one file `/opt/sauna-booking/.env`, owner root, mode 600, which Docker Compose reads. Compose hands each service only the variables named in `docker-compose.yml`: the app its seven, Caddy `ACME_EMAIL` and nothing else.

```bash
cd /opt/sauna-booking
sudo install -o root -g root -m 600 .env.production.example .env
sudoedit .env
sudo stat -c '%U:%G %a' .env     # root:root 600
```

- `GUEST_KEY_SECRET`: run `openssl rand -hex 32` **once**, put the value into `.env` and into the operators' password manager the same day, and never make a new one (AD-22).
- The SMTP values come from Story 5.2, also kept in the password manager.
- `ACME_EMAIL` must be set: with an empty value Caddy rejects its Caddyfile and the website would be down. Compose therefore stops when it is missing.
- **Put every value in single quotes.** Compose then takes it as it is, with `$`, `#` and spaces. Without them, `$…` in a password disappears. A single quote in a value is written `\'`.
- Because of mode 600, every `docker compose` command below runs with `sudo`. Do not use `sudo -E`: a variable of the same name in your shell would win over `.env`.
- `sudo docker compose config` and `docker inspect` show the values: never paste their output anywhere.

## First deploy

```bash
# 1. The code
sudo git clone <repository> /opt/sauna-booking     # or copy a clean checkout there
cd /opt/sauna-booking
# 2. .env as above, and the website's folders in /opt/sauna-luegisee
# 3. Build while the website keeps running
sudo docker compose build app
# 4. Stop the interim website project: it holds ports 80 and 443
cd /opt/sauna-luegisee/deploy && sudo docker compose -f compose.website.yml down
# 5. Start
cd /opt/sauna-booking && sudo docker compose up -d
sudo docker compose ps
sudo docker compose logs app caddy
# 6. The admin password: typed at the prompt, twice, never shown
sudo docker compose exec app npm run set-admin-password
```

- If the app stops at the start, `docker compose ps` says `Restarting` and `docker compose logs app` names the missing variable. The website is served all the same.
- If step 5 goes wrong, the website is back with `sudo docker compose down` here (**without** `-v`) and `sudo docker compose -f compose.website.yml up -d` in `/opt/sauna-luegisee/deploy`.
- From now on `sauna-website` stays stopped. After a change of the `Caddyfile`: `cd /opt/sauna-booking && sudo docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile`.

## Password

- Change it on `/admin/settings`. Forgotten: `sudo docker compose exec app npm run set-admin-password -- --reset` replaces it and signs out every admin. Without `--reset` the command refuses to replace one.
- Type it at the prompt. Never `echo … |` it: that leaves it in the shell history.

## Update

Before: `npm test`, `npm run test:browser` and `npm run deploy:check` pass on the dev machine for the commit.

```bash
cd /opt/sauna-booking
sudo docker tag sauna-booking-app:latest sauna-booking-app:previous
sudo git pull --ff-only
git diff --stat ORIG_HEAD HEAD -- src/lib/server/db/migrations   # anything here: see Rollback first
sudo docker compose build app      # the running app keeps serving
sudo docker compose up -d          # replaces app only; migrations run at the start
sudo docker compose logs --since 2m app
```

The app is away for a few seconds; Caddy answers 502 meanwhile. `docker compose stop`/`up` give it 30 s to finish: running requests (10 s), the mail being sent (10 s), the WAL checkpoint (5 s). It normally ends at once.

The build downloads the npm packages and, through Paraglide, the two inlang plugins named in `project.inlang/settings.json` from jsDelivr.

## Rollback

**No migration in between:**

```bash
sudo docker tag sauna-booking-app:previous sauna-booking-app:latest
sudo docker compose up -d --no-build
```

Then bring the checkout back to the same commit (`sudo git checkout <commit>`), so the next build does not bring the fault back.

**With a migration:** migrations only go forward, and old code may not run on the new tables. So make a copy before such an update. After a clean stop the one file is complete:

```bash
sudo docker compose stop app
sudo docker run --rm -v sauna-booking_app_data:/data caddy:2.11.9-alpine cp -p /data/app.sqlite /data/before-update.sqlite
```

To go back: `stop app`, put the file back the same way (`cp -p /data/before-update.sqlite /data/app.sqlite`, and make sure no `app.sqlite-wal` or `-shm` is left), then the two commands above. Bookings made since the copy are lost; call those guests. **Delete the copy** (`rm /data/before-update.sqlite`) once the update is accepted: it holds personal data that the purge (FR-28) cannot reach. This is no backup; backups are Story 5.3.

## Local check

`npm run deploy:check` on the dev machine (Docker running) builds the image from the committed state for linux/arm64 and linux/amd64 and runs the compose file behind a test Caddy with its own certificate authority: no published port, no real certificate, secrets made for the run, everything of its own removed afterwards. `-- --static` needs no daemon, `-- --native` skips the other platform. `npm run test:browser` covers a stop while a mail hangs.

It cannot check: real DNS and certificates, the firewall, the build under 2 GB, a reboot, real client addresses (IPv6 included), real mail, the password prompt at a terminal.

### Memory limit

`mem_limit: 512m`. Measured on 2026-11-29 (linux/arm64, Docker Desktop): peak 305 to 307 MiB with five argon2 checks at once (64 MiB each, at most four run side by side) and 100 pages. Node's own heap limit in such a container is 268 MiB, so heap and argon2 could together go above 512 MiB; nothing in the measurement came near, and swap takes the rest. Measure again on the VPS (below).

## Checks on the server

Fill in the date and what was seen. Story 5.1 stays in review until every row has a result.

| # | Check | How | Date | Result |
| --- | --- | --- | --- | --- |
| 1 | DNS of the three names | the `dig` loop above, before Caddy starts | | |
| 2 | Firewall | from another network: `nc -vz <ip> 3000` fails, 22, 80 and 443 answer | | |
| 3 | Versions and ports | `docker compose version` is 5.7.0; `docker ps`: only `caddy` publishes ports, 80 and 443; `sauna-website` is gone | | |
| 4 | Certificates | `https://` on all three names without a warning; `www` ends on the apex | | |
| 5 | HTTP | `curl -sI http://buchen.luegiseesauna.ch/` is a 308 to `https://`; `/admin` only over HTTPS | | |
| 6 | Forms | a booking and a sign-in work (not refused as cross-origin); then delete the test booking | | |
| 7 | Secrets | `stat` of `.env` is `root:root 600`; `GUEST_KEY_SECRET` is in the password manager | | |
| 8 | Missing variable | with `SMTP_PASS` blank in `.env`: `up -d app`, the log names it, the website is served; put it back, `up -d app` | | |
| 9 | Password | prompt stores it; a second run refuses; sign-in works; nothing in `history` or the logs | | |
| 10 | Rate limit | 5 wrong passwords from a phone on mobile data: the phone is limited, the laptop signs in (each over IPv4, and over IPv6 if there is an `AAAA`) | | |
| 11 | Logs | after 6, 9 and 10: `docker compose logs` holds no name, email, mobile, code, password or client address | | |
| 12 | Build under load | `swapon --show` has 2 GB; during `docker compose build --no-cache app` the site keeps answering; afterwards `docker inspect -f '{{.State.OOMKilled}} {{.RestartCount}}' sauna-booking-app-1` is `false 0` | | |
| 13 | Update | `up -d` with a new image replaces only `app`; earlier bookings are there | | |
| 14 | Memory | `docker compose exec app cat /sys/fs/cgroup/memory.peak` after a day | | |
| 15 | Stop | `time docker compose stop app` is well below 30 s, exit code 0 (`docker inspect -f '{{.State.ExitCode}}' …`), then `up -d` | | |
| 16 | Reboot | `sudo reboot`: `caddy` and `app` come back by themselves | | |

## Known

- While the app cannot be reached (an update, a crash), Caddy writes an **error** log line per request with the client address and the URL (seen in the local check). It is not an access log, and no URL of the app holds contact data, but a confirmation URL holds the booking's public id. Turning it off would be a change of the website's `Caddyfile` (`log default { exclude http.log.error }` in the global options); undecided.
- A mail cut off by a stop may go out twice (AD-23).
