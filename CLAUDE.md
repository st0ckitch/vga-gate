# Auction Desk: instructions for Claude Code

Read `TASK.md` (scope), `PLAN.md` (how) and `PROGRESS.md` (state) before working.

## Rules that never change

These apply to every phase. If a request conflicts with rules 2 or 5, stop and ask the owner.

> **Changed by the owner on 22 December 2026.** Rules 1, 3 and 4 below are withdrawn. Rules 2, 5, 6, 7 and 8 stay.
> What this allows: a browser extension that reads the auction page a signed-in person has open, bidding helped or
> placed by software inside the limits the app enforces, and keeping the auction session in the app (encrypted, never logged).
> What it does not allow: anything under rule 2. A server-side crawler needs ban evasion to work, so none is built.
> The server itself still sends no request to an auction site; only the extension, in a person's own browser, touches one.


1. ~~**No scraping.** Do not build or run a crawler, headless browser, hidden-API client or page-reading extension for any auction site. Do not open auction sites with browser or fetch tools, even to test.~~ *Withdrawn by the owner, 22 December 2026.*
2. **No ban evasion.** No proxies or IP rotation, CAPTCHA solving, fingerprint spoofing or fake browser identities.
3. ~~**No automatic bidding.** A person who is an authorised bidder places each bid on the auction's own site.~~ *Withdrawn by the owner, 22 December 2026.*
4. ~~**No auction logins in the app.** Never ask for, store or log auction passwords, cookies or session tokens.~~ *Withdrawn by the owner, 22 December 2026.*
5. **Auction data stays inside.** Lot data and photos are visible only to logged-in users. They are never published or resold.
6. **Nothing invented.** Fees, tariffs, taxes and deadlines come from tables the owner fills in. If a value is missing, show "not set" and mark the total as incomplete.
7. **Checks run on the server.** Every permission and limit is enforced there. Hiding a button is not a check.
8. **Original work.** Do not download, decompile or copy AuctionGate's code, extension, design or texts.

Why rules 1 to 4 exist: the buyer account is the business. A ban lands on the buyer account, so changing the IP address does not help.

`tests/guard/no-auction-requests.test.ts` fails the build if code references an auction domain outside `src/lib/auction-links.ts`. Plain links that a user clicks are fine. Never weaken that test.

## How to work

- One phase at a time, one branch per phase (`phase-N`), small commits. Stop for approval after each phase.
- Before calling a phase done, run type check, lint, tests and the main user path, and show the results. If something fails, say so.
- Never weaken or delete a test to make it pass.
- Use made-up data. Real files go into `samples/` (git-ignored).
- Keep `PROGRESS.md` current: done, open, decisions and reasons.
- If a business rule is unclear, ask. Do not guess.
- Secrets live only in environment variables. `.env.example` has names without values. Run `pnpm secrets:scan` before each commit.
- Playwright opens only our own app.

## Code rules

- Every server action and API route starts with `requireSession()` and a policy check from `src/server/policy`.
- All reads of client data go through the policy layer. A record outside the actor's scope is "not found".
- Data sent to a client goes through an allow-list serializer. No cost price, margin, buyer number or staff notes.
- Every change to users, roles, limits, accounts, approvals, bids, price tables and invoices writes `action_log` in the same transaction. Never log buyer numbers.
- Money: `decimal.js` and `numeric` columns with a currency. No floating point.
- A missing limit blocks the action. Only the owner is exempt.
- All user-facing text goes in `messages/en.json` and `messages/ka.json`.

## Commands

| Command | What it does |
|---|---|
| `docker compose up -d db` | Local Postgres (or use a local Postgres 16) |
| `pnpm install` | Install dependencies |
| `pnpm db:setup` | Create database roles and grants (`scripts/db-setup.ts`) |
| `pnpm db:generate` | Generate a migration from the schema |
| `pnpm db:migrate` | Apply migrations |
| `pnpm db:seed` | Made-up data for development |
| `pnpm owner:create` | Create the first owner |
| `pnpm dev` | App on http://localhost:3000 |
| `pnpm typecheck` | TypeScript |
| `pnpm lint` | ESLint |
| `pnpm test` | Vitest (unit, integration, guard) |
| `pnpm test:e2e` | Playwright against the local app |
| `pnpm secrets:scan` | Scan tracked files for secrets |
| `pnpm check` | typecheck, lint, test |
