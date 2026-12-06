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

1. **Mail comes first** (Story 5.2, "Mail" below, steps 1 to 3: sender address, mailbox, SMTP values, SPF/DKIM/DMARC). In production the app refuses to start without all of `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM`, so there is no first start before the mailbox exists. The test email and the delivery tests (steps 4 to 6) follow after the first start.
2. DNS and the host, then the code, the secrets, the first deploy.
3. The site is up but **not announced** until the readiness check (Story 5.5) runs clean on the VPS, and backups (5.3, "Backup and restore", with a restore test) and hardening (5.4) are done.

## Folders

| Path | What |
| --- | --- |
| `/opt/sauna-booking` | a checkout of this repository, owned by root, so `git` there needs `sudo`; `docker compose` runs here |
| `/opt/sauna-booking/.env` | the secrets, owner root, mode 600, never in git |
| `/opt/sauna-luegisee/site` | the website, copied there by its own rsync |
| `/opt/sauna-luegisee/deploy` | the website's deploy folder with the one `Caddyfile` for all three names |

Caddy mounts the two website **directories** read-only. Never mount the `Caddyfile` as a single file: rsync replaces it, and Caddy would keep the old one.

Volumes: `sauna-booking_app_data` (the database), `sauna-booking_caddy_data` (certificates), `sauna-booking_caddy_config`.

## Mail

The app sends the confirmation, keybox and heat-change emails over SMTP from one mailbox at Infomaniak (AD-15). Steps 1 to 3 come **before the first start**, 4 to 6 after it. Fill in the tables as you go: Story 5.2 stays in review until every row has a date and a result.

Statements here about Infomaniak are **targets**, not record values: take the exact values from the Infomaniak Manager and from Infomaniak's own guides in its help centre, and check them there. Write down which guide you used.

**1. Sender and mailbox.** The operators choose the sender address on `luegiseesauna.ch` (PRD OQ1). Create a mailbox for exactly that address in Infomaniak's Mail Service on the domain, with a long random password, stored in the password manager the same day. The app sends **as** this mailbox, so Infomaniak lets it use the address as sender. The From name "Lueg i See Sauna" is set by the app. Replies of guests go to the admin contact address from the settings (`Reply-To`), not here; bounces and auto-replies do arrive here (the app does not read them, FR-14), so someone looks into this mailbox now and then.

| What | Chosen | Date |
| --- | --- | --- |
| Sender address (`MAIL_FROM`) | | |
| Mailbox created in Infomaniak's Mail Service | | |
| Guide used for the SMTP settings | | |

**2. The five values into `.env`**, with `sudoedit` as under "Secrets", every value in single quotes:

| Variable | Value |
| --- | --- |
| `SMTP_HOST` | Infomaniak's SMTP server, `mail.infomaniak.com` by AD-15; check it in the guide for sending from a mail client |
| `SMTP_PORT` | `587`, with STARTTLS. The app requires TLS and does not send without it |
| `SMTP_USER` | the login of the mailbox as the guide names it (check: usually the full address) |
| `SMTP_PASS` | the mailbox password |
| `MAIL_FROM` | the sender address of step 1 |

After a change of `.env` while the app runs, recreate it (`restart` would keep the old values): `cd /opt/sauna-booking && sudo docker compose up -d --no-build app`.

**3. SPF, DKIM and DMARC** in the DNS zone of `luegiseesauna.ch` at Infomaniak. Check first whether the Manager offers to set the mail records of the Mail Service itself; either way, the result must be:

- **SPF:** exactly **one** `TXT` record on `luegiseesauna.ch` that starts with `v=spf1`, authorises Infomaniak's senders the way Infomaniak's SPF guide says, and ends in `~all` (softfail) or `-all` (fail). A second `v=spf1` record breaks SPF: if there is one already, merge them into one.
- **DKIM:** DKIM signing switched on for the domain in Infomaniak's Mail Service, and its public key published in the zone under the selector the Manager shows (`SELECTOR._domainkey.luegiseesauna.ch`).
- **DMARC:** one `TXT` record on `_dmarc.luegiseesauna.ch` that starts with `v=DMARC1`. The policy (`p=none` only reports, `quarantine` and `reject` make receivers file away or drop mail that fails) is the operators' choice: write it into the table. Do not make it stricter than chosen.
- Leave the `MX` records as the Mail Service needs them; do not change the `A` records of "DNS" here.

Check from outside, after the zone has been saved (it may take a while to show). Put the selector from the Manager in place of `SELECTOR`:

```bash
SELECTOR=SELECTOR
for r in 1.1.1.1 9.9.9.9; do
  echo "@$r SPF:   $(dig +short TXT luegiseesauna.ch "@$r" | grep -i 'v=spf1')"
  dkim=$(dig +short TXT "$SELECTOR._domainkey.luegiseesauna.ch" "@$r" | tr -d '" \n')
  echo "@$r DKIM:  $(echo "$dkim" | grep -o 'v=DKIM1') key $(echo "$dkim" | grep -o 'p=[A-Za-z0-9+/=]*' | cut -c1-20)"
  echo "@$r DMARC: $(dig +short TXT _dmarc.luegiseesauna.ch "@$r")"
  echo "@$r MX:    $(dig +short MX luegiseesauna.ch "@$r" | tr '\n' ' ')"
done
```

Expected on both resolvers: one SPF line as above; a DKIM line with `v=DKIM1` and a key `p=…` with characters after the `=` (cut after 20; a bare `p=` means the key was revoked, nothing at all means no key is published); one DMARC line with `v=DMARC1` and the chosen policy; the `MX` the Manager shows for the Mail Service.

| What | Seen | Date |
| --- | --- | --- |
| SPF (qualifier at the end) | | |
| DKIM on, selector | | |
| DMARC (policy chosen by the operators) | | |
| Guide(s) used | | |

**4. The test email**, after the first start, to an address of your own (never a guest's), first at Gmail:

```bash
cd /opt/sauna-booking && sudo docker compose exec app npm run -s mail:test -- YOUR-OWN-ADDRESS
```

It sends one email in German and English with the app's settings, writes no booking and no outbox row, and prints no value of `.env`. The first line is the outcome:

| Output | Meaning | What to do |
| --- | --- | --- |
| `accepted smtp 250` | Infomaniak took it (exit 0) | look in the inbox, then the headers below |
| `transient smtp 535` or `transient EAUTH` | the login was refused | `SMTP_USER`, `SMTP_PASS` |
| `transient smtp` with another 5xx, e.g. 553 | the sender (or the TLS start) was refused before any recipient | `MAIL_FROM` must be the mailbox's own address |
| `transient EDNS` | the host name does not resolve | `SMTP_HOST` |
| `transient ESOCKET`, `ECONNECTION`, `ETIMEDOUT` | no connection | `SMTP_HOST`, `SMTP_PORT`, outgoing port 587 from the VPS |
| `transient ETLS` or `ESOCKET`, right after connecting | the TLS start failed (nodemailer reports a broken handshake as `ESOCKET`) | `SMTP_HOST` must be the server whose certificate it is; `SMTP_PORT` 587 |
| `transient smtp 4xx` | the server asks to try later | again in a few minutes |
| `refused smtp 5xx` | the server refused this address or this message, **or** see below | to your own address: first `MAIL_FROM`, the mailbox and its login; then another address |

**A limit of `refused`.** The app calls a send `refused` when the server rejects it at `RCPT TO` or after `DATA`. Some servers report a wrong sender, a full quota or a block of outgoing spam only there, not at login or `MAIL FROM`; then `mail:test` and the app say `refused` although the guest's address is fine, and the app does not retry. Whether Infomaniak does this is **not verified**. So when `mail:test` to your own address says `refused`, check `MAIL_FROM`, the mailbox (not full, not blocked in the Manager) and its login first.

In the received email, open the original message (Gmail: "Show original") and find `Authentication-Results`. What counts is `dmarc=pass`: it needs SPF or DKIM to pass **for** `luegiseesauna.ch`, the From domain. Also note `spf=pass` and `dkim=pass` with `header.d=luegiseesauna.ch` (some providers write `header.i=@luegiseesauna.ch`). Copy that line into the table without addresses.

| Test email | Date | Result (`Authentication-Results`, inbox or spam) |
| --- | --- | --- |
| Gmail | | |

While the login, the sender (refused at `MAIL FROM`) or the connection is wrong, the app's own emails are retried until the booking's start, then they expire: the rows are `transient_failure`, the admin home says after 15 minutes that no mail goes out, and a keybox email that is overdue puts the booking on the call list. Fix `.env`, recreate the app (step 2) and the next retry (at most 15 minutes later) sends. A problem the server reports only at `RCPT TO` or after `DATA` is `refused` and not retried (above).

**5. Delivery tests.** With addresses of your own at each provider, one booking in German and one in English. The keybox email carries the **real** keybox code, so only your own mailboxes. For each booking:

- Book a start a little more than 24 hours ahead, in the language of the row, with the address of the row. The confirmation comes at once.
- Then create a block next to it that the impact dialog shows as **emailed** (not "call"); the heat-change email comes after the settle delay (10 minutes). Afterwards delete the block again.
- The keybox email comes 24 hours before the start (keybox code and instructions must be set). Book a start less than 24 hours ahead if it should come at once; a heat change of such a booking is no longer emailed.
- Check for each email: in the **inbox**, not spam or junk; in the booking's language; with an HTML and a plain-text part (the original message shows `multipart/alternative`); "Reply" addresses the admin contact address from the settings.

Write `inbox` or `spam` per email, and anything else seen. No addresses in this file: the repository is public.

| Provider | Language | Confirmation | Keybox | Heat change | Reply-To | HTML + text | Date | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Gmail | DE | | | | | | | |
| Gmail | EN | | | | | | | |
| Outlook.com | DE | | | | | | | |
| Outlook.com | EN | | | | | | | |
| iCloud | DE | | | | | | | |
| iCloud | EN | | | | | | | |
| Bluewin | DE | | | | | | | |
| Bluewin | EN | | | | | | | |
| GMX | DE | | | | | | | |
| GMX | EN | | | | | | | |

**6. Delete the test bookings** in the admin portal (booking detail, "Buchung löschen") and the test blocks, before their start. Deleting sends the guest nothing. Then check the day views: no test booking is left.

| Test bookings and blocks deleted | Date |
| --- | --- |
| | |

**When an email lands in spam:**

1. Open the original message: does `Authentication-Results` show `spf=pass`, `dkim=pass` and `dmarc=pass`, with `header.d` and the From domain both `luegiseesauna.ch`? If not, the record that fails is the cause: check it with the block in step 3 and in the Manager.
2. All three pass: the cause is the content or the young domain. Compare with the provider's own help on junk mail; do not change the wording of the emails without the operators (it is the product's copy).
3. Fix the cause, then repeat the test **for that provider** until the email reaches the inbox. Moving it out of spam by hand fixes nothing for the guests.
4. If it stays in spam, write the provider, the date and the remaining risk under "Known".

## DNS

At Infomaniak, `A` records of `luegiseesauna.ch`, `www` and `buchen` on the VPS's IPv4 address and `AAAA` records on its IPv6 address (`ip -6 addr show scope global` on the VPS). An `AAAA` that points anywhere else makes the certificate fail, because Let's Encrypt prefers IPv6. The compose network has IPv6 (decided 2026-12-05), so Docker forwards IPv6 visitors with their own address and each has their own sign-in limit; server check 10 runs over IPv6 too. The mail records (`MX`, SPF, DKIM, DMARC) are set under "Mail"; this block neither checks nor changes them.

```bash
for n in luegiseesauna.ch www.luegiseesauna.ch buchen.luegiseesauna.ch; do
  for r in 1.1.1.1 9.9.9.9; do
    echo "$n @$r  A: $(dig +short A "$n" "@$r" | tr '\n' ' ') AAAA: $(dig +short AAAA "$n" "@$r" | tr '\n' ' ')"
  done
done
```

Go on only when all six lines show the VPS's IPv4 address after `A:` and its IPv6 address (or nothing) after `AAAA:`. Caddy asks Let's Encrypt as soon as it starts, and failed tries are rate limited. (`dig` is in the package `dnsutils` or `bind9-dnsutils`.)

## Preparing the host (once)

**Docker and Compose.** Docker must be 27 or later (IPv6 forwarding with ip6tables). The VPS runs Ubuntu's own packages, Docker 29.1 and Compose 2.40.3; that Compose version is accepted (decided 2026-12-05), because the compose file uses nothing newer and `docker compose config` must accept it (step 4 of "First deploy"). The commands below are only for a host with Docker's own apt repository (<https://docs.docker.com/engine/install/>). First see what is there:

```bash
docker --version
docker compose version
apt-cache madison docker-compose-plugin
```

On Ubuntu's packages (the VPS) skip the next block. On Docker's repository, if `docker compose version` is older than 2.40, copy a newer version text from the last command in place of `VERSION-TEXT`; if there is none, stop and ask.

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
- The five mail values: "Mail", step 2. `SMTP_PASS` is also kept in the password manager.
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

**2. The Caddyfile.** The website's notes keep the `buchen` block commented out until this deploy, so check that it is active. Expected: one line each, and neither starts with `#`. The **active** `buchen` block of the interim notice page sets a CSP of its own (with `form-action 'none'`), which would block the app's scripts and forms: **replace that whole block** with the commented one (`reverse_proxy app:3000`, no CSP), never add `reverse_proxy` into it. The check under "Quiet months", "Headers" catches a CSP left in it.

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

## Opening to guests

Before the first opening (Story 5.5), and again before every later season opening, two checks run clean, in this order, and their dates go into the table below. Until both are clean the site is up but not announced.

**1. Browser tests**, on the dev machine, for the commit the running app was built from. Take it from the image's label, not from the checkout (which can be ahead of or behind what runs):

```bash
sudo docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' sauna-booking-app-1
```

It must be 40 characters of hex; if not, stop: the image was built without its commit. Check out that commit on the dev machine and run `npm run test:browser` (README, "Browser tests"). All pass. Write the commit into the table.

**2. The readiness check**, on the VPS:

```bash
cd /opt/sauna-booking && sudo docker compose exec app npm run readiness; echo "exit $?"
```

It prints one line per open point and `exit 1`, or `ready` and `exit 0`. It never prints a value of a setting or a secret. Fix each line and run it again:

- a line with `/admin/settings#…`: on that card of the settings page (the admin home lists the same points with links). The season dates and the operating hours count once the card is saved, also unchanged;
- `Page texts still hold a placeholder`: the named texts in `messages/de.json` and `messages/en.json` (README, "For the operators: filling a slot"), then an update;
- `… missing from the production env` or `… is still the development value`: the value in `.env` (see "Secrets"), then `sudo docker compose up -d --no-build app`;
- `No admin password set`: "First deploy", step 6.

Open the site only after `ready` and `exit 0`.

| Opening | Commit | `npm run test:browser` clean (date) | `npm run readiness` exit 0 on the VPS (date) |
| --- | --- | --- | --- |
| First opening, season 2027 | | | |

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

**A rollback to a commit before Story 5.3 stops the backups**: that checkout has no `scripts/backup.sh` and its image no `scripts/backup-db.ts`, so every night fails (cron's line says the file is missing, or `FAILED: copy in the app container`) until an update brings them back. The copies on Swiss Backup stay, and none is deleted meanwhile.

The copy is no backup; the backups are under "Backup and restore".

## Backup and restore

Every night the host's cron runs two scripts from this checkout as root (Story 5.3, AD-18):

- `scripts/backup.sh` takes an online copy of the database in the app container (`node scripts/backup-db.ts`, also `npm run backup:db`: SQLite's backup API while the app keeps serving, then `PRAGMA integrity_check`), encrypts it with `age` and uploads it with `rclone` to Swiss Backup as `db/app-<UTC date and time>.sqlite.age`. An upload goes to `incoming/` first and gets its final name only when it is complete. Then the remote copies older than **30 days** are deleted, never tonight's and never the newest. The two newest encrypted copies stay in `/var/backups/sauna-booking`; the plain copy is deleted on both sides.
- `scripts/backup-secrets.sh` encrypts `/opt/sauna-booking/.env` and uploads it as `secrets/env-<UTC date and time>.age`, but only when it changed since the last upload (or with `--force`). Secret copies are never deleted by the scripts.

Both encrypt to an **age public key**. Its private key exists only in the operators' password manager, so the server cannot read its own backups, and a thief of the VPS gets none. Nothing personal or secret leaves the VPS unencrypted.

**The retention period, 30 days**, is what the privacy statement must say (on the website since 2026-12-06: `https://luegiseesauna.ch/datenschutz.html`): personal data purged on the server (30 days after the season, FR-28) is gone from Swiss Backup about 30 days later. Another period is the operators' decision and changes `RETENTION_DAYS` in `scripts/backup-lib.sh` and the privacy statement together.

**When a copy stays longer than 30 days.** Weigh these when the operators word the privacy statement:

- A copy is deleted by the first good night after it is 30 days old: up to a day later, by the time of day the job runs.
- Old copies are deleted only after a new one is up. While nights fail (network, Swiss Backup, a full disk), nothing is deleted.
- The script deletes nothing while it sees a reason to distrust the night: the server's clock is wrong, a copy on the remote is named with a time in the future, or tonight's copy is less than half the size of the one before. The log line says `WARNING` until it is fixed ("Every week").
- Whether Swiss Backup itself keeps deleted objects for a while (versioning, a trash, snapshots of the storage) is not known here: look it up in Infomaniak's guide and write the answer into the table of step 1 below.
- Outside Swiss Backup: the two encrypted copies on the VPS (at most two days), the copy of "Update", step 4, until it is removed in step 6, and the restore test's copy until the end of that day.
- The copies of `.env` are never deleted; they hold no guest data.

Statements here about Swiss Backup are **targets**: take the exact values from the Infomaniak Manager and from Infomaniak's own Swiss Backup guide for S3 and rclone, and write down which guide you used.

| Path | What |
| --- | --- |
| `/etc/sauna-booking/backup-recipient.txt` | the age public key, `root:root 644` |
| `/root/.config/rclone/rclone.conf` | the Swiss Backup credentials, `root:root 600` |
| `/var/backups/sauna-booking` | the two newest encrypted copies, the last run's tool output (`last-db.log`, `last-secrets.log`), `root 700` |
| `/etc/cron.d/sauna-booking-backup` | the two nightly jobs |
| `/var/log/sauna-backup.log` | one line per run |

### Setting up (once)

**1. Swiss Backup.** In the Infomaniak Manager, set up Swiss Backup storage for **S3** (not Swift) and the access keys for it, as Infomaniak's guide says. Look up in that guide, and do not guess: the S3 **endpoint**, the **region**, how buckets are created (in the Manager, or by the client), and the **rclone settings** it gives (which `provider` to choose and any other option). Choose a bucket name. Put the access key and its secret into the password manager the same day.

| What | Value or note | Date |
| --- | --- | --- |
| Guide used | | |
| Endpoint and region (from the guide) | | |
| rclone provider (from the guide) | | |
| Bucket name | | |
| Access keys in the password manager | | |
| Does Swiss Backup keep deleted objects (versioning, trash)? For how long? | | |

**2. The tools**, then their versions, and cron running (expected last lines: `enabled`, `active`). If the guide names a minimum rclone version that Debian's package does not have, stop and ask.

```bash
sudo apt-get update && sudo apt-get install rclone age cron
rclone version | head -n 1
age --version
systemctl is-enabled cron && systemctl is-active cron
```

**3. The remote.** `sudo rclone config`: a new remote named exactly `swissbackup`, of type `s3`, with the provider, endpoint, region and keys from step 1, everything else as the guide says. As root it is written to `/root/.config/rclone/rclone.conf`. Then, with your bucket name in place of `BUCKET` (create the bucket first if the guide says the client does it: `sudo rclone mkdir swissbackup:BUCKET`):

```bash
sudo stat -c '%U:%G %a' /root/.config/rclone/rclone.conf
sudo rclone lsf swissbackup:BUCKET && echo "the bucket answers"
```

Expected: `root:root 600` and `the bucket answers`. If the mode is not 600: `sudo chmod 600 /root/.config/rclone/rclone.conf` (the scripts refuse to run otherwise).

**4. The key pair, on your own computer, never on the server.** With `age` installed there:

```bash
age-keygen -o sauna-backup-key.txt
```

It prints `Public key: age1…`. Put the **whole file** (it holds the line `AGE-SECRET-KEY-1…`) into the password manager as "Sauna backup key", check that it is there, then delete the file (`rm sauna-backup-key.txt`). Without this key no backup can be read, not even by you. On the server, with the public key in place of `AGE-PUBLIC-KEY`:

```bash
sudo install -d -m 755 /etc/sauna-booking
printf '%s\n' 'AGE-PUBLIC-KEY' | sudo tee /etc/sauna-booking/backup-recipient.txt > /dev/null
sudo chmod 644 /etc/sauna-booking/backup-recipient.txt
sudo stat -c '%U:%G %a' /etc/sauna-booking/backup-recipient.txt && cat /etc/sauna-booking/backup-recipient.txt
```

Expected: `root:root 644` and the one `age1…` line. The scripts refuse a file that holds a private key.

**5. The first runs, by hand**, with your bucket name in place of `BUCKET`:

```bash
sudo env BACKUP_REMOTE=swissbackup:BUCKET /opt/sauna-booking/scripts/backup-secrets.sh --force
sudo env BACKUP_REMOTE=swissbackup:BUCKET /opt/sauna-booking/scripts/backup.sh
sudo rclone lsf -R swissbackup:BUCKET
```

Expected: one line each, starting with the time and ending in `ok: secrets/env-….age` and `ok: db/app-….sqlite.age (… bytes), 1 copies on the remote, 0 older than 30 days deleted`; the listing shows `db/` and `secrets/` with one file each. A line with `FAILED` names the step; see "When a run fails".

**6. Cron.** The time is the server's time zone (`timedatectl` shows it); a night between 02:00 and 05:00 is right in UTC and in Zurich time.

```bash
printf '%s\n' \
  'SHELL=/bin/bash' \
  'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin' \
  'BACKUP_REMOTE=swissbackup:BUCKET' \
  '30 2 * * * root /opt/sauna-booking/scripts/backup-secrets.sh >> /var/log/sauna-backup.log 2>&1' \
  '45 2 * * * root /opt/sauna-booking/scripts/backup.sh >> /var/log/sauna-backup.log 2>&1' |
  sudo tee /etc/cron.d/sauna-booking-backup > /dev/null
sudo chmod 644 /etc/cron.d/sauna-booking-backup && cat /etc/cron.d/sauna-booking-backup
```

Put your bucket name in place of `BUCKET` in the block before pasting it. The log grows by two short lines a night; it needs no rotation.

**After every change of `.env`** (and after `sudoedit .env` in "Secrets"), upload it at once instead of waiting for the night:

```bash
sudo env BACKUP_REMOTE=swissbackup:BUCKET /opt/sauna-booking/scripts/backup-secrets.sh
```

### Every week, and when a run fails

```bash
sudo grep ' db: ' /var/log/sauna-backup.log | tail -n 7
sudo grep ' secrets: ' /var/log/sauna-backup.log | tail -n 2
sudo rclone lsf swissbackup:BUCKET/db | tail -n 3
```

Expected: seven `ok` lines of `db`, one for each of the last seven nights, and copies named with the last nights. Compare the byte counts in the `ok` lines: they grow slowly over a season. A count that drops to half or less, or a line with `WARNING`, needs a look before the next night. A failed night prints one line, `FAILED: <step> (exit N); details in …`, keeps nothing local of that night and deletes nothing on the remote; the next good night is a full backup again. The tools' output of the last run is in `sudo cat /var/backups/sauna-booking/last-db.log` (or `last-secrets.log`); it names no credential.

| Line | What to do |
| --- | --- |
| `FAILED: run as root`, `… must be owned by root with mode …`, `… holds a private key …`, `BACKUP_REMOTE must be set` | the setup steps 3 to 6 |
| `FAILED: copy in the app container` | the app container is not running, the database failed its integrity check, or its disk is full: the log says which. A failed integrity check is serious: stop and ask, and do not delete older backups |
| `FAILED: copy to the host` | the host disk is full (`df -h /var/backups`) |
| `FAILED: upload of …` | network or Swiss Backup: the log has rclone's error; the next night tries again. A copy that arrived with the wrong size was deleted again |
| `FAILED: another backup job still runs` | one hangs: `ps aux | grep backup` |
| `ok: … WARNING: retention skipped: the copy's time … is not the host's time …` | the server's clock is wrong (`timedatectl`); tonight's copy is up, nothing was deleted |
| `ok: … WARNING: retention skipped: tonight's copy is not the newest …` | a copy on the remote is named with a time in the future: `sudo rclone lsf swissbackup:BUCKET/db | tail -n 3`, then stop and ask |
| `ok: … WARNING: retention skipped: tonight's copy has … bytes, less than half …` | the database shrank suddenly: check the app and the bookings before anything else; old copies are kept until a night is normal again |
| `ok: … WARNING: retention failed …` or `… clean-up of incoming/ failed` | tonight's copy is up; the log has rclone's error; the next night tries again |

### Restore test (before each season opens)

On a **clean machine**: your own computer with Docker, git, rclone, age, sqlite3 and curl, or a second VPS. Never on the production VPS. It needs the age key and the Swiss Backup keys from the password manager. The restored copy holds personal data: it is destroyed at the end, the same day. Story 5.3 stays in review until the table at the end has a dated result.

**Run the blocks of steps 2 to 6 in bash**, in one terminal: on a Mac, type `bash` first (its default shell, zsh, reads input differently). The blocks share the variables `R`, `REMOTE`, `KEY`, `P` and the function `c`.

**1. On production: the summary, a fresh backup, the summary again.** Put an email address in place of `TEST-EMAIL`: the address of an operator's own test booking (for example one of "Mail", step 5). The summary prints no address and no value, only counts, short digests and the start of that email's guest key.

```bash
cd /opt/sauna-booking && printf '%s\n' 'TEST-EMAIL' | sudo docker compose exec -T app node scripts/backup-summary.ts --guest-key
sudo env BACKUP_REMOTE=swissbackup:BUCKET /opt/sauna-booking/scripts/backup.sh
printf '%s\n' 'TEST-EMAIL' | sudo docker compose exec -T app node scripts/backup-summary.ts --guest-key
sudo docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' sauna-booking-app-1
```

The two summaries must be the same (a booking in between: run the block again). Keep that summary and the commit for the next steps. The guest key line shows how many analytics records carry the key of that email; with no record yet it says `in 0 analytics records` on both sides, and the start of the key still proves the secret.

**2. On the clean machine: a folder, the code of that commit, the key.** In place of `COMMIT` the commit of step 1. Set up the rclone remote `swissbackup` there as in step 3 of the setup (`rclone config`, the keys from the password manager).

```bash
R=~/sauna-restore && mkdir -m 700 "$R" && git clone -q https://github.com/mororu/sbc.git "$R/code" && git -C "$R/code" checkout -q COMMIT && echo ready
```

Then the key: run the next line, paste the `AGE-SECRET-KEY-1…` line from the password manager, press Enter and then Ctrl-D.

```bash
(umask 077 && cat > "$R/key.txt")
```

**3. Fetch and decrypt the newest copy and secrets.** Set the two variables first (your bucket name in place of `BUCKET`), then the block. It takes the newest copy whose time is not in the future, decrypts to temporary names and keeps nothing when the key is wrong.

```bash
REMOTE=swissbackup:BUCKET
KEY=$R/key.txt
```

<!-- backup-check: fetch -->
```bash
cd "${R:?}" && now=$(date -u +%Y%m%dT%H%M%SZ) &&
  db=$(rclone lsf "${REMOTE:?}/db" | grep -E '^app-[0-9]{8}T[0-9]{6}Z\.sqlite\.age$' | awk -v max="app-$now" '$0 <= max' | sort | tail -n 1) &&
  env=$(rclone lsf "$REMOTE/secrets" | grep -E '^env-[0-9]{8}T[0-9]{6}Z\.age$' | awk -v max="env-$now" '$0 <= max' | sort | tail -n 1) &&
  [ -n "$db" ] && [ -n "$env" ] && echo "newest: db/$db secrets/$env" &&
  rclone copyto "$REMOTE/db/$db" "$db" && rclone copyto "$REMOTE/secrets/$env" "$env" &&
  age -d -i "${KEY:?}" -o app.sqlite.part "$db" && age -d -i "$KEY" -o env.part "$env" &&
  chmod 600 app.sqlite.part env.part && mv app.sqlite.part app.sqlite && mv env.part .env &&
  [ "$(sqlite3 app.sqlite 'pragma integrity_check')" = ok ] &&
  echo "restored $db and $env" ||
  { rm -f app.sqlite.part env.part app.sqlite .env; echo "STOP: not restored. Read the error above (a wrong key says: no identity matched any of the recipients)"; }
```

Expected: `newest: …` with the time of step 1's backup, then `restored …`.

**4. The restored copy, before the app starts** (the app's worker would start changing it). First the image and the shortcut `c` for this restore project; `deploy/restore.compose.yml` keeps the restored app from sending email and opens it on this machine only (`127.0.0.1:3000`).

```bash
cd "$R/code" && P=sauna-restore && c() { docker compose -p "$P" --env-file "$R/.env" -f docker-compose.yml -f deploy/restore.compose.yml "$@"; } && c build app
```

Then the copy into the app's volume, and its summary, with the email of step 1 in place of `TEST-EMAIL`:

<!-- backup-check: restore-copy -->
```bash
c create app && docker cp "$R/app.sqlite" "$P-app-1:/data/app.sqlite" &&
  c run --rm --no-deps -T --user root app sh -c 'chown -R node:node /data && chmod 600 /data/app.sqlite' &&
  printf '%s\n' 'TEST-EMAIL' | c run --rm --no-deps -T app node scripts/backup-summary.ts --guest-key
```

The summary must be **the same** as the one of step 1, line by line.

**5. Start it**, then **sign in** with the current admin password (typed at the prompt, not shown):

<!-- backup-check: restore-start -->
```bash
c up -d --no-build app && sleep 10 && c logs --tail 5 app
```

<!-- backup-check: restore-sign-in -->
```bash
printf 'Admin password: ' && stty -echo 2> /dev/null; IFS= read -r PW; stty echo 2> /dev/null; echo
printf '%s' "$PW" | curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' -H 'Origin: https://buchen.luegiseesauna.ch' -H 'Accept: text/html' -H 'X-Forwarded-For: 203.0.113.1' --data 'username=admin&to=%2Fadmin' --data-urlencode 'password@-' http://127.0.0.1:3000/admin/login
unset PW
```

Expected: `303` and an address ending in `/admin`. `400` means the password was refused.

**6. Destroy the test copy**, the same day:

<!-- backup-check: restore-destroy -->
```bash
cd "$R/code" && c down -v && cd / && rm -rf "$R" && echo destroyed
```

On a computer that keeps no Swiss Backup access, also remove the remote: `rclone config delete swissbackup`.

| Restore test | Date | Commit | Summary the same | Sign-in | Guest key | Destroyed |
| --- | --- | --- | --- | --- | --- | --- |
| | | | | | | |

### Real restore (the VPS is lost)

The data comes from Swiss Backup and the code from `main`: there is no production to ask for a commit. Everything below is on the new VPS.

1. These notes from "Preparing the host" to "The code" (one clone, into `/opt/sauna-booking`), and the tools of "Setting up", step 2.
2. A root shell for the rest: `sudo -i`, then in bash `R=/root/restore && mkdir -m 700 "$R"`. The rclone remote as in "Setting up", step 3. The key into `$R/key.txt` as in step 2 of the restore test.
3. The fetch block of step 3 above, with `REMOTE` and `KEY` set as there.
4. The secrets and the public key, both from what was stored. **Never make a new key pair**: the backups on Swiss Backup can only be read with the old one.

   ```bash
   install -o root -g root -m 600 "$R/.env" /opt/sauna-booking/.env &&
     install -d -m 755 /etc/sauna-booking &&
     age-keygen -y "$R/key.txt" > /etc/sauna-booking/backup-recipient.txt && chmod 644 /etc/sauna-booking/backup-recipient.txt && echo ok
   ```

5. The build of "First deploy", step 1. Then the database into the volume, with the block `restore-copy` of step 4 above after `cd /opt/sauna-booking && P=sauna-booking && c() { docker compose "$@"; }` (its summary line may use any email, or be left out).
6. "First deploy", steps 2 to 6 (the Caddyfile, DNS, the start; the admin password is in the database already, so step 6 is not needed).
7. `rm -rf "$R"` (it holds the key and plain data), then "Setting up", steps 5 and 6 (the first runs and cron).

Bookings made after the last backup (at most a day) are lost: compare with the confirmations guests show.

## Quiet months

Between seasons nobody looks at the server for weeks (Story 5.4). It patches itself, reboots at night when a patch needs it, comes back on its own, rotates its logs and warns when the disk fills up. What stays with the operators: the base images before each season, a look after a reboot and at the certificate, and the server checks at the end of this section. Statements here about Debian, Ubuntu and `unattended-upgrades` are **targets**: check them against your distribution's own documentation.

### Headers

The app sends the **Content-Security-Policy** itself (SvelteKit, `vite.config.ts`): only its own origin, no inline script but the theme script (by its hash) and SvelteKit's own (by a nonce per response), no framing. **Caddy** sends `Strict-Transport-Security`, `X-Content-Type-Options` and `Referrer-Policy` (the website's `(sicherheit)` snippet) and **no** CSP for `buchen`: two CSP headers would both apply, and the stricter one of the interim notice page would block the app's scripts. One place each, never both. Check it after each change of the `Caddyfile` and after an update:

```bash
curl -s -o /dev/null -D - https://buchen.luegiseesauna.ch/ | grep -iE '^(content-security-policy|strict-transport-security|x-content-type-options|referrer-policy):'
awk '/^buchen\.luegiseesauna\.ch/,/^}/' /opt/sauna-luegisee/deploy/Caddyfile | grep -c 'Content-Security-Policy'
```

Expected: exactly one `content-security-policy` line, with `frame-ancestors 'none'`, a `'sha256-…'` and a `'nonce-…'` and no other host; `strict-transport-security: max-age=31536000`; `x-content-type-options: nosniff`; `referrer-policy: strict-origin-when-cross-origin`; then `0`. A second CSP line, or not `0`, means the `buchen` block still sets one, most likely the interim block with `reverse_proxy` added into it: replace the whole block with the commented one in the website's own folder (as under "First deploy", step 2), not on the server.

### Logs

Docker keeps each service's output in files of at most 10 MB, three per service (`logging` in `docker-compose.yml`). A changed `logging` applies when compose recreates the container: the first `sudo docker compose up -d --no-build` after this change recreates **caddy** too, so the website is away for a few seconds; the certificates stay on their volume. Check:

```bash
sudo docker inspect -f '{{.Name}} {{.HostConfig.LogConfig.Type}} {{json .HostConfig.LogConfig.Config}}' sauna-booking-app-1 sauna-booking-caddy-1
```

Expected for both: `json-file {"max-file":"3","max-size":"10m"}`.

### Disk

`scripts/disk-check.sh` looks at the file system of Docker's data (`docker info`: images, volumes, logs) and prints **one line** with `WARNING` when it is more than **80 %** full or when its usage cannot be read; otherwise nothing. It always ends with exit 0. Cron runs it every night after the backup of Story 5.3, into the same log:

```bash
printf '%s\n' \
  'SHELL=/bin/bash' \
  'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin' \
  '15 3 * * * root /opt/sauna-booking/scripts/disk-check.sh >> /var/log/sauna-backup.log 2>&1' |
  sudo tee /etc/cron.d/sauna-booking-disk > /dev/null
sudo chmod 644 /etc/cron.d/sauna-booking-disk && cat /etc/cron.d/sauna-booking-disk
sudo /opt/sauna-booking/scripts/disk-check.sh; echo "exit $?"
sudo df -h "$(sudo docker info -f '{{.DockerRootDir}}')"
```

Expected: the cron line, then only `exit 0` (a `WARNING` line now means the disk is full already), and the usage below 80 %. Read `/var/log/sauna-backup.log` with the backup lines. A rollback to a commit before Story 5.4 removes the script, and cron then fails on it every night: remove `/etc/cron.d/sauna-booking-disk` until the update is back.

**When it warns**, see what takes the space, then free it in this order. Never the commands under "How to read the blocks".

```bash
sudo docker system df
sudo docker image ls sauna-booking-app
```

1. Old images of the app: keep `latest` and the commit that ran before it (the rollback image, "Update", step 1); remove older commits one by one by their full name, and the images without a name, as in "Update", step 6.
2. The build cache (`Build Cache` above): `sudo docker builder prune -f`. The next build then downloads and compiles everything again and takes longer.
3. Copies left from an update (`before-update-*`, `replaced-*`): "Update", step 6, once the update stays.
4. Still above 80 %: `sudo du -xh --max-depth=2 / 2> /dev/null | sort -h | tail -20` shows where; ask before deleting anything else.

### Patches

**The host** installs security updates by itself (`unattended-upgrades`) and reboots at night when one needs it. Once:

```bash
sudo apt-get update && sudo apt-get install -y unattended-upgrades
sudo dpkg-reconfigure -plow unattended-upgrades
```

Answer **Yes** to automatic updates. Then the reboot at night, after the backup (02:45) and the disk check (03:15):

```bash
printf '%s\n' \
  'Unattended-Upgrade::Automatic-Reboot "true";' \
  'Unattended-Upgrade::Automatic-Reboot-Time "04:30";' |
  sudo tee /etc/apt/apt.conf.d/52sauna-booking-reboot > /dev/null
apt-config dump | grep -E '^(APT::Periodic::(Update-Package-Lists|Unattended-Upgrade)|Unattended-Upgrade::(Automatic-Reboot|Automatic-Reboot-Time|Allowed-Origins|Origins-Pattern))'
sudo unattended-upgrade --dry-run && echo "dry run ok"
```

Expected: both `APT::Periodic` values `"1"`, `Automatic-Reboot "true"`, `Automatic-Reboot-Time "04:30"`, origins that name the distribution's **security** archive, and `dry run ok`. On the VPS, Docker and Compose are Ubuntu's own packages (`docker.io`, `docker-compose-v2`), so their security updates install automatically too: the daemon restarts at night and both containers come back by their restart policy (a few seconds without the site), and a Docker update can need the same checks as after a reboot.

**The base images** `node:26.13.0-alpine3.24` and `caddy:2.11.9-alpine` are pinned and change only by a commit. Bump them **before each season opens**, and at once when a **critical security advisory** concerns Node, Caddy or Alpine. Where to watch: the security releases on the Node.js blog (nodejs.org), the security advisories and releases of Caddy on GitHub (`caddyserver/caddy`), Alpine's security news (alpinelinux.org) and the tags on Docker Hub (`node`, `caddy`). On the dev machine:

1. Pick the newest tags of the same lines (Node 26 LTS on the newest Alpine, Caddy 2 on Alpine) and find every place of the old ones: `git grep -n -e 'node:26' -e '26\.13\.0' -e 'caddy:2'`. Node's version is also in `.nvmrc`, `package.json` (`engines`, strict) and the README, and the notes' blocks above use the Caddy image.
2. Change them all in one commit, then `npm ci`, `npm test`, `npm run check`, `npm run lint`, `npm run test:browser` and `npm run deploy:check` (both platforms).
3. Deploy it as under "Update". The new Caddy image is pulled by `up` and caddy is recreated: the website is away for a few seconds.

**A fix under the same tag.** Alpine and Node fixes often come as a rebuild of the same tag on Docker Hub: then nothing changes in the repository, and Docker keeps using the copy it has. Fetch the new ones before the start, in place of step 3 of "Update" (steps 1, 2 and 5 as usual):

```bash
cd /opt/sauna-booking && sudo docker compose build --pull --build-arg COMMIT="$(sudo git rev-parse HEAD)" app && sudo docker compose pull caddy
sudo docker compose up -d --no-build
sudo docker image ls --format '{{.Repository}}:{{.Tag}} {{.CreatedSince}}' | grep -E '^(node|caddy|sauna-booking-app):'
```

Expected: the image of the app built just now, `caddy` with the date of the new upstream build; both containers recreated.

Docker and Compose themselves: check Docker's release notes before the season and update by hand as under "Preparing the host", Compose staying at the version these notes name.

### After a reboot

The services start by themselves (`restart: unless-stopped`, Docker enabled at boot). After an unattended reboot, look the next morning; after one of your own, at once. Before your own reboot, note the certificate dates of "Certificates" below.

```bash
cd /opt/sauna-booking
uptime -s
sudo docker compose ps
sudo docker inspect -f '{{.Name}} started {{.State.StartedAt}}, restarts {{.RestartCount}}' sauna-booking-app-1 sauna-booking-caddy-1
sudo docker compose exec -T app node -e "const D = require('better-sqlite3'); const d = new D('/data/app.sqlite'); d.pragma('busy_timeout = 5000'); console.log('now', new Date().toISOString(), d.prepare('select beat_at, failing_since from worker_heartbeat').get())"
sudo docker compose logs --since 12h app | grep -E 'Listening on|\[worker\] outbox' | tail -20
sudo docker compose logs --since 12h caddy | grep -cE 'obtaining certificate|certificate obtained successfully'
```

Expected:

- `app` and `caddy` up, started after the boot time, restarts `0`: one app container, so one worker.
- `beat_at` at most a few minutes before `now`, `failing_since` `null`: the worker ticks. Admin home shows no warning.
- One `Listening on` since the boot. `[worker] outbox` lines only when mail was due: keybox emails that came due while the server was down go out late, as long as the booking has not started; later ones expire, and an overdue keybox email puts the booking on the call list (as after any outage).
- `0` lines about obtaining a certificate: Caddy reused the one on its volume. The dates below are the same as before the reboot.

### Certificates

Caddy renews the certificates by itself, well before they expire. Look once a month, and before and after your own reboot:

```bash
for n in buchen.luegiseesauna.ch luegiseesauna.ch www.luegiseesauna.ch; do
  echo "$n: $(echo | openssl s_client -connect "$n:443" -servername "$n" 2> /dev/null | openssl x509 -noout -startdate -enddate | tr '\n' ' ')"
done
cd /opt/sauna-booking && sudo docker compose logs --since 720h caddy | grep -iE 'renew|obtained' | tail -5
```

Expected: for each name, at least a third of the certificate's lifetime (`notAfter` minus `notBefore`) still ahead. After a renewal `notBefore` is recent, `notAfter` later than before, and the log has a line about renewing the name. Less than a third ahead and no renewal in the log: read `sudo docker compose logs --tail 200 caddy` for the error (DNS, port 80 closed, rate limit) before anything else.

### Heartbeat drill

On the **restored copy** of the restore test (Story 5.3, on the laptop, never on the VPS), while its app runs: set the heartbeat ten minutes back, open admin home, then reload after a minute. Put its app container's name in place of `CONTAINER`:

```bash
docker exec -i CONTAINER node -e "const D = require('better-sqlite3'); const d = new D('/data/app.sqlite'); d.pragma('busy_timeout = 5000'); d.prepare(\"update worker_heartbeat set beat_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-10 minutes') where id = 1\").run(); console.log(d.prepare('select beat_at from worker_heartbeat').get())"
```

Expected: admin home shows "Der Versand läuft seit … nicht." with the time ten minutes back; after the worker's next tick (at most about a minute) a reload shows no warning. `npm run test:browser` runs the same drill on every run.

### Server checks for the quiet months

Story 5.4 stays in review until every row has a date and a result.

| # | Check | How | Date | Result |
| --- | --- | --- | --- | --- |
| Q1 | Headers through Caddy | the block under "Headers" | | |
| Q2 | iOS Safari (current) | on an iPhone, in light and dark (the theme switch, then reload: no flash of the other theme): day view, booking form, a booking and its confirmation, admin home, the impact dialog (delete the test booking with it), settings (save one card). Safari's Web Inspector on a Mac shows no message about the Content Security Policy | | |
| Q3 | Android Chrome (current) | the same on an Android phone; the console through `chrome://inspect` on a desktop Chrome | | |
| Q4 | Log rotation | the block under "Logs" | | |
| Q5 | Disk check | the block under "Disk"; a night later `sudo journalctl -u cron --since yesterday \| grep disk-check` shows cron ran it at 03:15, and `/var/log/sauna-backup.log` holds no `WARNING` | | |
| Q6 | Unattended upgrades | the blocks under "Patches" | | |
| Q7 | Reboot | `sudo reboot`, then the block under "After a reboot" | | |
| Q8 | Certificate renewal | the block under "Certificates", once after the first renewal (the dates have moved) | | |
| Q9 | Heartbeat drill | the block under "Heartbeat drill", on the restored copy | | |

## Local check

`npm run deploy:check` on the dev machine (Docker running) builds the image from the committed state for linux/arm64 and linux/amd64 and runs the compose file behind a test Caddy with its own certificate authority: no published port, no real certificate, secrets made for the run, everything of its own removed afterwards. It also runs the copy, restore and remove blocks of these notes on its own volume, and checks that the app's CSP arrives through Caddy on a page and a 404, and comes with a 500 the check causes straight at the app (not through Caddy), without HSTS, nosniff or Referrer-Policy from the app, and the log rotation of both containers. `-- --static` needs no daemon, `-- --native` skips the other platform. `npm run test:browser` covers a stop while a mail hangs, CSP violations on the pages of "Quiet months", the theme before first paint and the heartbeat drill; `npm test` covers `scripts/disk-check.sh` with stand-ins for `df` and `docker`.

It runs `npm run mail:test` in the container against an SMTP host where nothing listens: it must load, report `transient` with exit 1, write no outbox row and print no secret.

It cannot check: real DNS and certificates (and their renewal), the firewall, the build under 2 GB, a reboot, real client addresses (IPv6 included), real mail (SPF, DKIM, DMARC, delivery: "Mail", steps 3 to 5), the password prompt at a terminal, Compose 2.40.3 instead of a newer one, the website's real `Caddyfile` and its headers, Safari and Chrome on phones, cron and `unattended-upgrades`, and the `git`, `apt`, `swap` and `.env` commands of these notes.

`npm run backup:check` (Docker running) runs the backup scripts unchanged in a throwaway Alpine container with rclone, age and sqlite, against the app image built from the working tree and an rclone `local` remote on a volume: no connection to Swiss Backup or any S3, keys and secrets made for the run, everything of its own removed afterwards. It covers a backup while the app writes and serves, a corrupt copy, a full disk in the container and on the host, a remote that is down, an upload that arrives with the wrong size, an upload cut off in the middle, a run killed during the copy, the next night, 40 days of copies and the retention guards (clock, a copy from the future, a much smaller copy, a failing delete), the secrets, the file modes, and the restore test's blocks of these notes (marked `backup-check: …`, steps 3 to 6) with the right and a wrong key. rclone and `date` are replaced by small shims in the cases that need a failure or another clock. It cannot check Swiss Backup itself, cron, the server's time zone, steps 1 and 2 and the build of step 4 of the restore test, and the real restore.

### Memory limit

`mem_limit: 512m`. Measured on 2026-11-29 (linux/arm64, Docker Desktop): peak 305 to 307 MiB with five argon2 checks at once (64 MiB each, at most four run side by side) and 100 pages. Node's own heap limit in such a container is 268 MiB, so heap and argon2 could together go above 512 MiB; nothing in the measurement came near, and swap takes the rest. Measure again on the VPS (check 14).

## Checks on the server

Fill in the date and what was seen. Story 5.1 stays in review until every row has a result. Commands run in `/opt/sauna-booking` unless another machine is named.

| # | Check | How | Date | Result |
| --- | --- | --- | --- | --- |
| 1 | DNS of the three names | the block under "DNS", before Caddy starts: `A` only | | |
| 2 | Firewall | from another network: `nc -vz VPS-ADDRESS 3000` fails, 22, 80 and 443 answer | | |
| 3 | Versions and ports | `docker compose version` is 2.40.3 or later and `docker version` 27 or later; `sudo docker ps`: only `caddy` publishes ports, 80 and 443; `sauna-website` is gone | | |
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
