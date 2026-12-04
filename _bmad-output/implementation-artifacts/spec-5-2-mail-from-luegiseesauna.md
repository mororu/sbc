---
title: 'Story 5.2: Emails reach mailboxes from luegiseesauna.ch'
type: 'feature'
created: '2026-12-04'
status: 'in-review'
baseline_commit: '84d53ebf502f1e4c20192eb6d1d390c2695aeb45'
review_loop_iteration: 0
context:
  - '{project-root}/_bmad-output/planning-artifacts/epics.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** A wrong SMTP password or sender gets SMTP 5xx, which the transport treats as a refused recipient: the rows end `refused` for good and nothing is sent once the setting is fixed. And nothing yet tells the operator how to set up the mailbox, the DNS records and the delivery tests.

**Approach:** Classify a failure by the SMTP step it happened in, add a command that sends one test email, and write the operator's part into the deploy notes. Delivery itself is checked by the operator.

## Boundaries & Constraints

**Always:**
- **Refused** only when the server rejects this recipient or this message: a 5xx at `RCPT TO` or `DATA`, or a rejected recipient in the result. Everything before (connection, TLS, `AUTH`, `MAIL FROM`) is a problem of the installation and **transient**: the row retries with the Epic 2 backoff, `failing_since` is set, the admin home warns, and an urgent warning still reaches the call list when it is overdue (AD-21).
- The reason stays `smtp <code>` or a code such as `EAUTH`; never server text, an address or a password.
- **`npm run mail:test -- <address>`** sends one test email in German and English through the configured transport and prints `accepted`, `refused` or `transient` with the reason. It runs in the container like `set-admin-password`, writes no outbox row and no booking, and never prints a value of `.env`. Outside production it writes to the sink.
- **Deploy notes, section "Mail":** sender address and mailbox; the five values into `.env`; SPF, DKIM and DMARC at Infomaniak, checked with `dig`; the test email and its `Authentication-Results`; the provider tests of the story (Gmail, Outlook.com, iCloud, Bluewin, GMX, DE and EN, heat change, `Reply-To`) as a table with date and result; deleting the test bookings; what to do when a mail lands in spam.
- Statements about Infomaniak's records point to Infomaniak's own guide and are checked there by the operator; the notes give the target, not invented record values.

**Ask First:** a DMARC policy stricter than the operators choose; changes to mail content; a new dependency.

**Never:** SMTP credentials anywhere but the server's `.env`; sending to real guests in a test; running anything against the VPS or Infomaniak from here.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Wrong password | 535 at `AUTH` | `transient_failure`, reason `smtp 535`, retried | heartbeat stays fresh, `failing` after 15 min |
| Fixed password | next retry | `accepted` | `failing_since` cleared |
| Wrong sender | 553 at `MAIL FROM` | transient | same |
| Unknown recipient | 550 at `RCPT TO` | `refused` | call list rules as before |
| Message rejected | 554 at `DATA` | `refused` | same |
| Server down, TLS fails | connection, `ETLS` | transient | same |
| Dev with SMTP values | `NODE_ENV` not production | sink only | N/A |
| `mail:test` | valid; refused; bad password | prints outcome and reason, exit 0 / 1 / 1 | no secret printed |

</frozen-after-approval>

## Code Map

- `src/lib/server/mail/transport.ts` `classifySendError` -- today any 5xx is `refused`. nodemailer sets `code` (`EAUTH`, `EENVELOPE`, `EMESSAGE`, `ECONNECTION`, `ETLS`, `ESOCKET`, `EPROTOCOL`, `EDNS`) and `command` (the SMTP step). `info.rejected` handles per-recipient rejection.
- `src/lib/server/commands/outbox.ts` `recordSendOutcome` -- transient sets `failing_since`; backoff in `domain/outbox.ts` `retryAt`.
- `scripts/set-admin-password.ts` -- pattern for a CLI in the image (stdin, env through `env.ts`, no secrets printed).
- Tests: `mail/mail.test.ts` (transport), `worker/worker.test.ts`; a local fake SMTP server with `node:net` answers 535/553/550/554 at the right step.
- `deploy/README.md` -- "Order" names 5.2 as the precondition of the first start; "DNS" says the mail records stay untouched (correct it).

## Tasks & Acceptance

**Execution:**
- [x] `transport.ts` (+ tests with the fake server) -- classify by step.
- [x] `scripts/mail-test.ts`, `package.json` (+ tests) -- the test email.
- [x] `deploy/README.md`, `README.md`, epics, spine -- mail section and corrections.

**Acceptance Criteria:**
- Given `npm test`, `check`, `lint`, `build`, `test:browser` and `deploy:check`, when they run, then all are clean and every matrix row has a test.
- Given the operator's mail and delivery tests, when they are done, then each has a dated result in the notes; until then the story stays in review.

## Spec Change Log

- 2026-12-04, review (iteration 1): no change to the frozen intent. Findings fixed in "Fix the review findings of story 5.2": `forceAuth` so a server without `AUTH` fails at the login (transient) instead of refusing every guest at `RCPT TO`; `mail:test` sends to the trimmed address, reports a mailer that cannot be created or a send that throws as transient without a stack, has a default branch and no longer overwrites an earlier sink file; deploy check skips empty private values and names a timed-out `mail:test`; the fake server undoes dot-stuffing and `closedPort` checks for ECONNREFUSED; deploy notes state the limit of `refused` (a server that reports a sender, quota or spam problem only at `RCPT TO` or after `DATA`; unverified for Infomaniak), the real reach of the retries, `EDNS` and TLS rows, `dmarc=pass` as the criterion, and a DKIM check for `p=`. Matrix row "Server down, TLS fails": nodemailer 10.4.0 reports both as `ESOCKET` (a wrong host as `EDNS`), not `ETLS`; the outcome is transient as specified. Deferred: 552 at `MAIL FROM`, 5xx without a `command`, a flaky lint-boundary test (deferred-work.md).

## Design Notes

**Why by step:** before `RCPT TO` the server says nothing about the guest. A 535 there means our login is wrong; refusing the mail for good would lose every confirmation and keybox email of an outage.

## Verification

- `npm test`, `npm run check`, `npm run lint`, `npm run build`, `npm run test:browser`, `npm run deploy:check`.

## Suggested Review Order

**Classification**

- Entry point: refused only at RCPT TO or DATA; everything earlier retries.
  [`transport.ts:51`](../../src/lib/server/mail/transport.ts#L51)

- Login is required, never skipped.
  [`transport.ts:94`](../../src/lib/server/mail/transport.ts#L94)

- A fake server answers at each SMTP step.
  [`fake-smtp.ts:1`](../../src/lib/server/test/fake-smtp.ts#L1)

**Test email**

- One email, no booking, no secret printed.
  [`mail-test-run.ts:31`](../../scripts/mail-test-run.ts#L31)

**Operator**

- Mailbox, DNS records and delivery tests, with the limits.
  [`README.md:39`](../../deploy/README.md#L39)
