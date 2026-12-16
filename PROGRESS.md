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

## How to run
See the commands in `CLAUDE.md`. First time: `pnpm install`, copy `.env.example` to `.env` and fill it, `pnpm db:setup`, `pnpm db:migrate`, `pnpm owner:create you@example.com "Your Name"`, `pnpm dev`.
