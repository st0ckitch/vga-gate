# Progress

## Done

### Phase 0: plan
- `PLAN.md` and `CLAUDE.md` written (16 December 2026).

### Phase 1: people and accounts (branch `phase-1`)
Built: 5.1 users, offices and limits; 5.2 auction accounts; 5.15 action log; app shell in English and Georgian.

"Done when" list, with where each item is proven:

| Item | State | Proof |
|---|---|---|
| Invitation, login and two-step login work | done | `tests/e2e/main-path.spec.ts` (tests 2 to 5), `tests/integration/phase1.test.ts` (invitations) |
| Each role sees only its own pages | done | e2e "each role sees only its own pages", `tests/unit/policy.test.ts` |
| A client who tries another client's record gets "not found" | done | e2e test of the same name (HTTP 404, same page as an unknown id), integration "clients are isolated" |
| A changed limit appears in the action log | done | e2e test of the same name, integration "limits" |

Last full run (16 December 2026): type check clean, lint clean, 77 unit and integration tests pass, 13 browser tests pass (1 optional screenshot step skipped), production build succeeds, secrets scan clean.

Also in place:
- Guard test that fails the build if an auction domain appears outside `src/lib/auction-links.ts`, plus a server-side fetch guard.
- Action log is append-only: the runtime database role has insert and select only, and a trigger stops update, delete and truncate for every role.
- Buyer numbers are encrypted (AES-256-GCM), shown masked, never logged. Showing the number is owner-only and is itself logged.
- Sign-in is rate limited (5 per minute per address), sessions can be ended by the owner, disabling a person ends their sessions.
- The pure limit check (`checkLimits`) is written and tested now, including the 7.4 values 4,000 passes and 4,001 is blocked. Phase 4 wires it to bid requests.

### Phase 2: lots and watchlists (branch `phase-2`)
Built: 5.3 lots (import wizard, manual form, filters, saved searches, lot page, history) and 5.4 watchlists with reminders.

| Item | State | Proof |
|---|---|---|
| A made-up file with 400,000 rows imports without running out of memory, and the time is reported | done | `pnpm bench:import` with a 256 MB heap limit: 400,000 rows (94 MB) in 36 s, peak process memory 196 MB. The time is also shown on the import page |
| Bad rows are listed and the rest are imported | done | 400 bad rows listed, 399,600 imported. Integration and browser tests |
| The same file is refused the second time | done | benchmark, integration and browser tests |
| Search answers within 1 second on that data | done | slowest of nine searches on 400,000 lots: 107 ms |
| A relisted VIN shows its timeline | done | integration test "history from our own records" |

### Phase 3: costs (branch `phase-3`)
Built: 5.5 (full cost, price lists with versions and Excel, title directory) and section 7.1 to 7.3, 7.5, 7.7. The section 7 tests were written before the code.

| Item | State | Proof |
|---|---|---|
| Every test value in section 7 that belongs to costs passes | done | `tests/unit/costs.test.ts`: all 8 customs rows, the arrival date, fee steps, the 3 highest-bid rows, rounding |
| No cost price or margin reaches a client, including in API responses | done | integration "no cost price or margin reaches a client" (the keys do not exist in what a client receives), browser test with page source checked |
| An old quote does not change when a price list is updated | done | integration "versions" and browser test "a quote is frozen" |

### Phase 4: bids (branch `phase-4`)
Built: 5.6 and section 6 (the whole state table), 7.4 exposure, 7.6 payment deadline, the basic purchase record, the bidder's phone list.

| Item | State | Proof |
|---|---|---|
| The path from request to won works on a phone | done | `tests/e2e/04-bids.spec.ts`, run at 412 px wide with touch, no sideways scrolling |
| Approvals at the same moment cannot break a limit or create two live bids on one lot | done | integration: two and ten simultaneous approvals against one limit; two simultaneous approvals on one lot; the index refuses a second live row |
| Expired bids and overdue accounts behave as described | done | integration "expiry (system)" and "overdue account" |
| The tests in 7.4 and 7.6 pass | done | `tests/integration/bids.test.ts` (4,000 passes, 4,001 blocked by 1, two at once), `tests/unit/deadline.test.ts` (23 December 2026 + 3 = 29 December 2026) |

### Phase 5: money (branch `phase-5`)
Built: 5.7 purchases and delivery, 5.8 invoices, 5.9 reports, private file storage with 10-minute links.

| Item | State | Proof |
|---|---|---|
| A won bid becomes a purchase, an invoice and a report line without retyping | done | integration test of that name; browser test `05-money.spec.ts` |
| The Georgian PDF prints correctly | done | PDF text extracted and checked, all four fonts embedded (Noto Sans and Noto Sans Georgian, regular and bold), page rendered to a picture and looked at |
| Invoice numbers have no gaps after a failed save and after a void | done | integration "invoice numbers" (failed saves, a void, ten at the same moment); browser test shows 0001 sent, 0002 void, 0003 draft |

### Phase 6: extras (branch `phase-6`)
Built: 5.10 AI damage estimate, 5.11 alert delivery by Telegram and email, 5.12 API with keys and signed webhooks, 5.13 browser helper, 5.14 partner companies.

| Item | State | Proof |
|---|---|---|
| Each extra can be switched off in settings and the app still works | done | browser test "every extra can be switched off and the app still works": all six switches off, the extra pages and `/api/v1` answer "not found", sixteen core pages load, a bid request is approved, no webhook is queued, then everything is switched back on. Integration tests cover each switch on its own |

Not exercised against the real outside services in this environment (no keys, and the hosts are not reachable from here): the Anthropic API, Telegram, a real webhook receiver, the National Bank of Georgia, vPIC. Each one is tested with the outside call replaced by a stand-in.

## Open
- Owner approval of `PLAN.md` and of Phase 1.
- Section 13 answers: all nine are recorded as "later" (see `PLAN.md`, section 1).
- Georgian texts in `messages/ka.json` are machine-written and **not yet reviewed by the owner**.
- Emails go to the `outbox` table until `SMTP_URL` is set. Invitation links can be read there.
- Password reset: the server side is configured, there is no "forgot password" screen yet.
- Health panel line "payments due or overdue" shows "No payments due" until purchases exist (Phase 4).
- Not started: Railway project, Dockerfile, backups (Phase 7).

## Decisions and reasons
| Date | Decision | Reason |
|---|---|---|
| 2026-12-16 | All section 13 items marked "later" | Owner said "go build" without answering. Nothing is invented: missing values show "not set" |
| 2026-12-16 | Code lives in `st0ckitch/vga-gate` | Owner attached this repository |
| 2026-12-16 | No Copart photos stored | Licence question 13.3 is open |
| 2026-12-16 | TypeScript 6.0 instead of 7.0 | typescript-eslint does not support 7.0 yet |
| 2026-12-16 | shadcn-style components are written in `src/components/ui` by hand | Same result as the shadcn generator, without depending on its registry |
| 2026-12-16 | Only the owner edits limits and auction accounts. Managers read them for their office | `TASK.md` section 4 gives limits and accounts to the owner. **Confirm** |
| 2026-12-16 | A manager can invite and edit bidders, accountants and clients in their own office, but cannot create managers or owners | Stops a manager from raising their own rights. **Confirm** |
| 2026-12-16 | Staff of an office (any staff role) can open that office's client records. Bidders and accountants do not see the People page | Needed for later phases. **Confirm** |
| 2026-12-16 | Two-step login is forced for staff, optional for clients | Section 10 says "all staff" |
| 2026-12-16 | An authorised bidder must hold the bidder role, and "confirmed" needs the auction's approval date | Keeps the list honest |
| 2026-12-16 | An account with no payment deadline is shown as blocked for approvals | Rule 6: a missing value is never guessed |
| 2026-12-16 | "Unpaid purchases" limit counts the new bid as one more possible purchase | So a limit of 2 stops the third. **Confirm in Phase 4** |
| 2026-12-16 | An API key acts as one user and is narrowed by scopes; every API route calls the same service as the screen | So a client's key can never see cost, margin, buyer numbers or staff notes |
| 2026-12-16 | Webhook payloads carry ids and public amounts only; addresses must be public https; redirects are not followed | No leak through webhooks, no reaching into private networks |
| 2026-12-16 | The browser helper sends the tab's address to our own app, which finds the lot in it. The helper holds no auction address and has no host permission | Rule 1, and the guard test covers the helper's files |
| 2026-12-16 | Damage estimate: one set of photos is assessed once (hash of the photos); cost is counted from token usage against a daily cap; the result is stored and shown, and nothing else reads it | 5.10 |
| 2026-12-16 | Damage estimate does not use the API's refusal-fallback option | A refusal on car photos is unlikely and the fallback covers only two refusal categories; a refusal is shown as "declined" |
| 2026-12-16 | Partners: a new role "partner"; a partner invites its own clients up to a number, and sets their limits up to caps, all set by the owner. Automatic approval stays with the owner | 5.14. An empty cap blocks |
| 2026-12-16 | Settings are read through the open transaction when there is one | Found by the ten-approvals-at-once test: a second connection per transaction can exhaust the pool |
| 2026-12-16 | An invoice gets its number when it is created, and can never be deleted, only voided | The only way to have no gaps with editable drafts |
| 2026-12-22 | Browser helper 2.0: on a click it reads the open lot page and fills in the form for a new lot. Downloaded inside the app. No login, no bidding, no host permissions | Rule 1 was withdrawn by the owner. Its guard test was rewritten for this: page reading is now allowed, everything else stays forbidden |
| 2026-12-22 | Demo data loads once when `SEED_DEMO_PASSWORD` is set | Test system. **Start a new database before real use** |
| 2026-12-22 | Automatic invoice on a win (owner setting, off by default): drafts from the frozen estimate, can also send, English or Georgian. Never doubled; a system actor, logged as automatic | Removes the retype step AuctionGate automates. Auto-approval and overdue chasing already existed |
| 2026-12-22 | The invite screen shows the invitation link when no mail server is set | So testers can be onboarded on the live app without SMTP |
| 2026-12-22 | **Owner withdrew rules 1, 3 and 4** (no scraping, no automatic bidding, no auction logins in the app). Rules 2 and 5 to 8 stay | Owner's decision, to automate bidding through a browser extension. The buyer-account risk named in section 1 is accepted by the owner |
| 2026-12-16 | Stage files are hidden from the client unless ticked at upload | Auction paperwork can show the buyer number. **Confirm**: files uploaded earlier are now staff-only |
| 2026-12-16 | First deployment runs the background jobs inside the web service | One service is cheaper. Split into web and worker (`WORKER_INLINE=0`) when imports get heavy |
| 2026-12-16 | pnpm pinned to 10.28.0; Next.js and others stay at the versions that were tested | Railway's newer pnpm refused packages less than a day old |
| 2026-12-16 | Invoice lines come from the estimate frozen at the win (client prices, in USD). Customs lines in GEL are not put on our invoice; the accountant can add lines by hand | The client usually pays customs directly. **Confirm** |
| 2026-12-16 | Moving a purchase past "won" marks it as paid to the auction | The stages are in order and "paid to auction" is the second one |
| 2026-12-16 | Margin in reports = invoiced amount minus the car and the real costs in USD, only for purchases with real costs entered | Otherwise the number would be an estimate presented as fact |
| 2026-12-16 | PDFs embed Noto Sans (Latin, digits) and Noto Sans Georgian together | Noto Sans Georgian has no Latin letters or digits |
| 2026-12-16 | Accountants and the owner write invoices; managers read them; a client sees only sent invoices | Section 4 |
| 2026-12-16 | Files: PDF, JPG, PNG, WebP up to 15 MB, recognised by content. Stored privately (S3 when `S3_BUCKET` is set, a folder otherwise). Links last 10 minutes and need a signed-in person | Section 10 |
| 2026-12-16 | A blocked request stays a draft. A manager of the office (or the owner) can send it with a written reason, and can also override at approval | Section 6: "all limits pass" to become requested, and "a manager can override a limit with a written reason" |
| 2026-12-16 | A raise, once approved, cancels the request it is linked to (if that one is approved or placed) | Keeps "one lot, one live bid" true while raising |
| 2026-12-16 | A title marked "no" in the directory blocks approval for everyone; "ask" or unknown needs the manager's tick | The owner can change the directory. **Confirm** |
| 2026-12-16 | The overdue block lifts only when the purchase is marked paid, or by the owner with a written reason on that one approval | 5.2 |
| 2026-12-16 | Automatic approval needs a client with a price list, because "full cost complete" cannot be true without one | Section 6 |
| 2026-12-16 | Exposure of a won car = final price plus auction fees when the fee tables cover it | 7.4 says "unpaid auction amounts" |
| 2026-12-16 | US federal holidays are computed from the law (11 holidays, observed on Friday or Monday) | 7.6. No table to maintain |
| 2026-12-16 | The yard's time zone falls back to the sale's own time zone | Yards come from the file without a zone. The owner can set it per yard later |
| 2026-12-16 | Customs rules are rows of data with kinds (rate, discount, multiplier, flat, duty, fixed fee, VAT) | 7.3 says rules are data. A new version starts unconfirmed |
| 2026-12-16 | VAT, once the owner sets a rate, is charged on car + auction fees + transport + duty + excise | The usual import VAT base. **Confirm with rs.ge together with the VAT question** |
| 2026-12-16 | When delivery days are unknown, customs is shown for the sale year and the total is marked incomplete | The arrival year cannot be known, and guessing it silently could be 3 times wrong |
| 2026-12-16 | The cheapest US port that connects to the chosen destination is picked automatically; a yard-specific price beats a state-wide one | Keeps the calculator to one answer |
| 2026-12-16 | A client is always quoted from their assigned price list, whatever the request says | Section 5.5 |
| 2026-12-16 | Bid steps are a step table per auction (kind "bid step"). Without one the highest-bid result says so and uses 1 | Nothing invented |
| 2026-12-16 | Only the texts needed by browser-side code are sent to the browser | Keeps staff-only labels out of client pages |
| 2026-12-16 | Lot list has no total count and pages by cursor | Counting 400,000 rows on each search is what makes lists slow |
| 2026-12-16 | Import accepts CSV text only (comma, semicolon, tab or pipe) | Streams with constant memory. An .xlsx member file must be saved as CSV first. **Check against the real file** |
| 2026-12-16 | Engine size is read from the engine text only when it states litres or cm³ | Otherwise it stays "not set": nothing invented |
| 2026-12-16 | All staff roles may import and add lots; clients read lots without staff notes, seller and seller's minimum | Section 3 says "a staff member" uploads |
| 2026-12-16 | Background jobs run inside the web process locally and in a separate worker on Railway (`WORKER_INLINE=0`) | Simple local setup, proper split in production |
| 2026-12-16 | Roles are per office, except owner | A person can hold several roles (section 4) |

## Phase 7: security review, backups, guides, going live

| Done when | Proof |
|---|---|
| Independent security review, no open serious findings | `docs/SECURITY-REVIEW.md`: no critical or high; 3 medium and 11 low, all fixed with tests except L10, which needs a read-only backup role set on the server |
| Backup can be restored | `pnpm backup:test`: 54 tables compared row for row, 0 differ; a wrong key and a damaged file are refused |
| Password reset, data export and erase on request | `tests/integration/privacy.test.ts` |
| Guides for each role in English and Georgian | `docs/guides/`, checked by `tests/unit/guides.test.ts`. **The Georgian has not been read by a native speaker** |
| Known gaps written down | `docs/KNOWN-GAPS.md` |
| Checks | 250 unit and integration tests, 40 browser tests, type check, lint, build, secrets scan |
| Running on Railway | https://web-production-83c52afc.up.railway.app . Project `vga-gate`: one web service (background jobs run inside it), Postgres, a private file bucket. Release step `pnpm release` |

Not exercised against the real thing: sending email (no SMTP set), Telegram, the damage estimate (no API key set), the NBG rate fetch on the server, a real Copart member file, and a file upload to the Railway bucket.

## How to run
See the commands in `CLAUDE.md`. First time: `pnpm install`, copy `.env.example` to `.env` and fill it, `pnpm db:setup`, `pnpm db:migrate`, `pnpm owner:create you@example.com "Your Name"`, `pnpm dev`.
