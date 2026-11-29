---
title: 'Story 5.7: The app carries the Lueg i See Sauna brand on buchen.luegiseesauna.ch'
type: 'feature'
created: '2026-11-29'
status: 'done'
baseline_commit: '0e539baf64921c58878bf85f794b74f171b3e124'
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** `main` is built for `sauna-luegisee.ch` under the name "Sauna Luegisee". The app goes live on `buchen.luegiseesauna.ch` as part of "Lueg i See Sauna", whose website already runs on the same VPS.

**Approach:** Cherry-pick `9a3aad9` (local branch `chore/brand-domain-ci`) onto `main`, resolve its four conflicts, and extend it to everything added since.

## Boundaries & Constraints

**Always:**
- **Take over as written:** brand texts, palette, Manrope, logo, favicons, visit information and signature. `main` wins for everything newer; the branch wins for brand, domain and look.
- **Name:** no "Sauna Luegisee" and no `sauna-luegisee.ch` in `messages/`, `src/`, `scripts/`, `browser/`, `vite.config.ts` or living documents. Exceptions: migration `0003` and whatever tests its seeded placeholder address; done specs, retros and memlogs; the folder name `Sauna-Luegisee`.
- **Origin:** `https://buchen.luegiseesauna.ch` for normal builds only; the mode `browser` of Story 5.6 keeps omitting it, with its tests.
- **Copy list:** changed and new drafted strings are in the epics' one list (Story 5.6), with the mark that they come from the operators or are drafts.
- **No codes:** no keybox, gate or bike-lock code in the repo. The keybox-instructions draft in the README keeps `[Code]`.
- **Documents:** AD-17 and Story 5.1 follow the website's deploy notes: one Caddy for `luegiseesauna.ch`, `www` and `buchen`; website in `/opt/sauna-luegisee`, app in `/opt/sauna-booking`; app port never published.

**Ask First:** any new copy or colour beyond the branch; a contrast test that fails; any change to app behavior; reading `Sauna-Luegisee` beyond `deploy/` and `README.md`.

**Never:** Docker, compose or Caddy files (Story 5.1); DNS or mail setup (5.2); CSP (5.4); the website's `assets/` folder.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Normal build | `vite build` | origin `https://buchen.luegiseesauna.ch` | N/A |
| Browser build | `--mode browser` | no origin, `build-browser/` | N/A |
| Page title | any route, DE/EN | ends in "· Lueg i See Sauna" | N/A |
| Header | 320 px, 200 % text, both themes | logo, name and switches fit without sideways scrolling | N/A |
| Font missing | woff2 blocked | system font, page usable | N/A |
| Confirmation | DE / EN | visit information in that language, no code | N/A |
| Other emails | keybox, heat change | new signature, no visit information | N/A |
| Contrast | every role, both themes | 4.5:1 text, 3:1 boundary | test fails → ask |

</frozen-after-approval>

## Code Map

- `9a3aad9` -- 35 files; test merge conflicts in `README.md`, `ARCHITECTURE-SPINE.md`, `epics.md`, `vite.config.ts`.
- New since the branch: `browser/guest.spec.ts` (subjects), `scripts/vite-config.test.ts` (origin), `routes/admin/render.test.ts` (11 hits), `reply-view.test.ts`, the copy list in `epics.md`, README sections 3.x to 5.6.
- `src/lib/styles/tokens.css` + `tokens.test.ts` -- contrast floors. `primary` and `cold-start` share `#3a5d57` in light mode.
- `mail/layout.ts:75` appends `mail_signature` to every email; it now has two lines.
- `AppHeader.svelte` -- the logo is decorative (`alt=""`); the admin shell has its own header, check it.
- Website notes: `../Sauna-Luegisee/deploy/README.md`, `Caddyfile`.

## Tasks & Acceptance

**Execution:**
- [x] Cherry-pick and resolve -- app, assets, tests.
- [x] `browser/*`, `scripts/*`, tests and README sections added since -- name and origin.
- [x] `browser/guest.spec.ts` -- title, logo, font from the own origin, header at 320 px.
- [x] `mail.test.ts` -- visit information per locale, no code, signature in every kind.
- [x] PRD, spine, epics, DESIGN.md, EXPERIENCE.md -- brand, domain, AD-17, Stories 5.1 and 5.2, copy list.

**Acceptance Criteria:**
- Given `npm test`, `check`, `lint`, `build` and `test:browser`, when they run, then all are clean and every matrix row has a test.
- Given a search for the old name and domain, when it runs over the scope above, then only the listed exceptions remain.

## Spec Change Log

**2026-11-29, review patches (no loopback).** No blocker; every finding held.

- **Tests:** visit information on a late claim and without an admin contact; Manrope's weight range 200–800; contrast of rows on `line-subtle`; the admin day table at 1024 px. Each was proven by a break.
- **Documents:** dark scrim in Story 1.2, the signature's exception to the voice rule, FR-10 with the visit information, the website served by IP and without HTTPS until DNS exists, two copy notes for the operators, the Caddyfile mounted as a directory (Story 5.1, AD-17).
- **Deferred:** several `<h1>` in emails, Manrope's latin subset, and the day table, which long email addresses widen beyond 1024 px (also with the system font, so not restyled here).

**2026-11-29, user decision after the review.** The header stays one row from 360 px up: below 400 px the logo is 32 px, the gap 8 px and the brand tracking 0.08em. Tested at 360, 375, 390, 399, 400 and 412 px; without the media query 360, 375 and 390 fail. At 320 px the logo expectation changed from 36 to 32 px. Decided by the user: Story 5.5 also checks for a forgotten `[Code]` in the keybox instructions (added to its criteria and copy list entry #37).

## Design Notes

**Why cherry-pick:** the branch is one commit by the user with the operators' decisions; redoing it would lose its details, and its author.

## Verification

- `npm test`, `npm run check`, `npm run lint`, `npm run build`, `npm run test:browser`; screenshots of home, booking, confirmation and admin in both themes at 360 and 1280 px.

## Suggested Review Order

**Brand on pages**

- Entry point: the palette; contrast is tested.
  [`tokens.css:12`](../../src/lib/styles/tokens.css#L12)

- Logo and brand; tighter below 400 px for one row.
  [`AppHeader.svelte:55`](../../src/lib/components/AppHeader.svelte#L55)

- Manrope from the own origin.
  [`app.css:7`](../../src/app.css#L7)

**Domain**

- Production origin; the browser mode omits it.
  [`vite.config.ts:21`](../../vite.config.ts#L21)

- One VPS, one Caddy for website and app.
  [`ARCHITECTURE-SPINE.md:189`](../../_bmad-output/planning-artifacts/architecture/architecture-sauna-booking-2026-11-08/ARCHITECTURE-SPINE.md#L189)

**Emails**

- Visit information in every confirmation, no codes.
  [`confirmation.ts:36`](../../src/lib/server/mail/confirmation.ts#L36)

**Tests**

- Header, font, titles and logo in the browser.
  [`guest.spec.ts:284`](../../browser/guest.spec.ts#L284)

- Contrast also on the pressed and hover fill.
  [`tokens.test.ts:90`](../../src/lib/styles/tokens.test.ts#L90)
