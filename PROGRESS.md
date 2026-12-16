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
| 2026-12-16 | Roles are per office, except owner | A person can hold several roles (section 4) |

## How to run
See the commands in `CLAUDE.md`. First time: `pnpm install`, copy `.env.example` to `.env` and fill it, `pnpm db:setup`, `pnpm db:migrate`, `pnpm owner:create you@example.com "Your Name"`, `pnpm dev`.
