# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

An unattended email agent for the hotel reservations mailbox (reservas@gehsuites.com). It polls Gmail, answers booking requests with an OpenAI tool-calling loop against the GEH booking API, and leaves everything else for a person. In `auto` mode it emails real customers and creates or cancels real bookings.

Code comments, test names, log messages, prompts, tool descriptions and customer-facing text are in Spanish. `README.md` is the operator's reference for setup and business rules; update it when those change. Design spec and original plan are in `docs/superpowers/`.

## Commands

```bash
npm test                                   # vitest run (offline, uses fakes)
npx vitest run tests/guards.test.ts        # one file
npx vitest run -t "part of the test name"  # by test name
npm run typecheck                          # tsc --noEmit; there is no linter or build step (tsx runs the TS)
npm run audit                              # last 30 processed emails with their tool calls, from DB_PATH
```

On Windows, run vitest from a path with an uppercase drive letter (`C:\...`, e.g. `Set-Location C:\Users\...` in PowerShell). From `c:\...` (the VS Code default) or Git Bash's `/c/...`, every test file fails with `Cannot read properties of undefined (reading 'config')` and no tests run.

These need real credentials in `.env`:

| Command | Effect |
|---|---|
| `npm run simulate [-- booking]` | real OpenAI and availability API, fake mailbox, dry-run |
| `npm run replay [-- 50 \| pending]` | real inbox (read-only) through the real agent, dry-run |
| `npm run battery [-- id,id]` | adversarial cases against the real model, dry-run |
| `npx tsx scripts/smoke-api.ts` | read-only check of the GEH API |
| `npm run check:gmail` / `npm run token` | verify the Gmail link / obtain a refresh token |
| `npx tsx scripts/test-gmail-send.ts <address>` | **sends real email** |
| `npm start` | starts the agent in whatever `MODE` `.env` says |

`npm start` also needs `config/signature.txt` (untracked; copy from `config/signature.example.txt`).

## Architecture

`main.ts` wires the dependencies and runs, on a timer, `runCycle` → `processEmail` per pending email → OpenClaw report. A cycle never overlaps itself (`scheduler.ts`). Everything external sits behind an interface (`MailGateway`, `BookingApi`, `LlmClient`), faked in `tests/helpers/fakes.ts`; `scripts/` reuse those fakes.

**Pending selection** (`gmail/pending.ts`): not "unread". It is the last real message of each recent inbox thread, if we did not write it and no draft follows it. Emails younger than `MIN_EMAIL_AGE_MINUTES` wait without being recorded.

**`processEmail` gates, in order** (`pipeline/process-email.ts`), most of which end without calling the model:
1. Already final in SQLite → skip.
2. `filters/prefilter.ts`: forward legal matters, ignore OTAs and automated mail, escalate by keyword, header or group size.
3. Empty body, auto-mode rate limits, long thread, or a thread where a person already replied → escalate. "A person replied" means a message from us lacking the last non-empty line of the signature, so changing the signature changes which threads count as human-handled.
4. Agent loop (`agent/agent.ts`), which ends once a tool has set `state.replied` or `state.hold`.

"Escalated" and "suppressed" send nothing: the email is only recorded and left unread for a person.

**Business rules are enforced in code, not only in the prompt.** The prompt (`agent/prompt.ts`) states them, and the tools (`tools/read-tools.ts`, `tools/action-tools.ts`) re-check them: amount provenance (every peso figure in a reply must come from a tool result or the customer, which is why availability totals are summed in code and registered in `state.knownAmounts`), forbidden quote content (USD, cancellation policy, room counts; availability results deliberately omit them), quoted price before `create_booking`, cancellation eligibility, and payment link only on explicit request with a customer-stated amount. When fixing model misbehaviour, add or tighten a deterministic check rather than relying on prompt wording alone.

**How tools talk to the loop:** validation or rule failures are returned to the model so it can correct itself; `holdEmail` stops the reply; thrown exceptions abort the run and the email is retried up to `MAX_EMAIL_ATTEMPTS`, then escalated. An error after the reply has gone out is swallowed on purpose, to avoid sending it twice. Free text from the model is never sent; only `reply_to_email` reaches the customer.

**Modes** (`MODE`):

| | reply | booking create/cancel | payment link | mark read |
|---|---|---|---|---|
| `dry-run` (default) | logged only | simulated | simulated | no |
| `draft` | Gmail draft | simulated | **real** | no |
| `auto` | sent | real | real | yes |

Any new side effect must be gated by mode (see `Outbox` and the `deps.mode` checks in the tools).

**State** (`store/store.ts`, SQLite): one row per message id plus an action log. Every status except `error` is final, except that `dry_run` rows are re-evaluated under another mode. The auto-mode rate limits count `replied` rows, and the OpenClaw report (`reporting/openclaw.ts`, must never throw) derives reply body and category from the action log.

**Hotels** (`knowledge/hotels.ts`): each has two different ids, `roomcloudId` (availability, booking, PMS) and `autocoreId` (payment links). Hotels present in the API but absent from this catalog are excluded on purpose. The meal plan is parsed from the rate description suffix (`planFromRate`). The API contract is saved in `api-spec/openapi.json`.

## Conventions

- Tool schemas are zod converted with `target: 'jsonSchema7'`; the OpenAPI target produced schemas OpenAI rejects (`tests/tool-schemas.test.ts`).
- Dates are Colombian time (fixed UTC-5); use `config/dates.ts` for "today".
- Prefilter keywords are matched as substrings of normalized (lowercase, unaccented) text, so short or generic words cause false positives. Comments there record terms excluded for that reason.
- Fixes for production incidents get a regression test (`tests/incident-regression.test.ts`).
- Production runs under pm2 (`ecosystem.config.cjs`), Node ≥ 22, and must stay at exactly one instance or emails get answered twice.
