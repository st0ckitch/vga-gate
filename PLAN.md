# Auction Desk: plan (Phase 0)

Written 16 December 2026. Source of truth for scope is `TASK.md`. This file says how it will be built.

## 1. Open questions

The owner said "go build" without answering section 13, so every item is recorded as **later**. The app is built so that none of them blocks work: missing values show "not set" and totals are marked incomplete.

### "Fill in first" table

All seven settings are taken as assumed in `TASK.md` (staff and invited clients; Georgia; Copart USA, IAAI USA, IAAI Canada; USD and GEL; English and Georgian; Railway; Telegram and email).

### Section 13

| # | Question | Status | What the app does until answered |
|---|---|---|---|
| 1 | Does the membership allow buying for clients? | later | Client role exists. Partner feature stays off. Listed as a legal risk below |
| 2 | Authorised bidders per account | later | Owner enters them in the app (Phase 1). No approval can be assigned to a person who is not on the list |
| 3 | Copart Image and Data License Agreement: storing file and photos | later | Lot rows are stored. Photos from Copart are **not** stored or hot-linked. A retention setting (days) exists and defaults to "not set" |
| 4 | IAAI export, feed or permission | later | IAAI lots are typed in. `licensed_feed` adapter stays a disabled stub with no network code |
| 5 | Payment deadline and free storage days per account | later | Fields on the account, empty by default. An empty deadline blocks approvals on that account |
| 6 | Fee tables | later | Tables are empty. Full cost shows "not set" for auction fees |
| 7 | Georgian customs rates, fixed fees, VAT | later | Values from 7.3 are loaded as **unconfirmed**. Fixed fees and VAT are "not set" |
| 8 | Real Copart sample file | later | Phase 2 is built and tested with a made-up file. Column matching is done in the wizard, nothing is hard-coded |
| 9 | Invoice details | later | Entered in settings in Phase 5 |

### Questions that came up while planning

| # | Question | Default used |
|---|---|---|
| A | Where does the code live? | Answered: GitHub repository `st0ckitch/vga-gate`. Each phase branch is pushed there |
| B | When is the Railway project created? | Phase 7, unless asked earlier |
| C | Email provider for invitations and alerts | SMTP settings from environment variables. In development, emails are written to the server log and to an `outbox` table |
| D | May a person be both client and staff? | Yes technically (several roles), but the client views always apply the client policy |

## 2. Tech choices and versions

Checked against the npm registry on 16 December 2026.

| Piece | Version | Note |
|---|---|---|
| Node.js | 22 LTS | |
| Next.js (App Router) | 16.5 | |
| React | 19.3 | |
| TypeScript | 7.0 | If a tool in the chain does not support 7 yet, pin 5.9 and record it in `PROGRESS.md` |
| Postgres | 16 | |
| Drizzle ORM / Kit | 0.45 / 0.31 | SQL migrations checked into `drizzle/` |
| Zod | 4.6 | |
| Tailwind | 4.3 | |
| shadcn/ui | 4.x pattern | Components are source files in `src/components/ui` |
| Better Auth | 1.7 | Email and password plus TOTP plugin. Open sign-up disabled |
| pg-boss | 12 | From Phase 2 on |
| next-intl | 4.17 | `en`, `ka` |
| Vitest / Playwright | 5.1 / 1.63 (preinstalled browser) | |
| decimal.js | latest | All money maths |

No change to section 9 is proposed.

## 3. Architecture

```
Browser ──> Next.js (server components + server actions + /api/v1)
                │
                ├─ src/server/policy     who may see or do what (single layer)
                ├─ src/server/services   business rules (limits, approvals, costs)
                ├─ src/server/db         Drizzle schema and queries
                └─ src/server/audit      action log writer
Worker (pg-boss, same codebase) ── imports, reminders, rates, webhooks
Postgres ── two roles: `auction_migrator` (owns schema) and `auction_app` (runtime)
Private bucket (S3 API) ── uploads, 10-minute signed links
```

Rules that shape the code:

- **Server-side checks only count.** Every server action and API route starts with `requireSession()` and a policy call. UI hides things only for convenience.
- **One policy layer.** `src/server/policy` exposes `can(actor, action, resource)` and scoped query helpers (`clientScope(actor)`, `officeScope(actor)`). Services may not query client-owned tables without one. A record outside the actor's scope returns "not found", never "forbidden".
- **Client-safe output types.** Anything sent to a client goes through a serializer with an explicit allow-list of fields, so cost price, margin, buyer number and staff notes cannot leak by accident. Tests assert this on API responses.
- **Action log.** `action_log` is written in the same transaction as the change. The runtime role has only `INSERT` and `SELECT` on it, and a trigger rejects `UPDATE`, `DELETE` and `TRUNCATE` for everyone.
- **Buyer numbers.** AES-256-GCM with `DATA_ENCRYPTION_KEY`. Stored as ciphertext plus the last two characters for masked display. Never written to logs or the action log (the log stores "changed", not the value).
- **Money.** `numeric(18,4)` plus a currency column. `decimal.js` in code. Rounding half up to two decimals only on invoice lines and on screen.
- **Owner tables have versions** with a start date (`fee_table`, `price_list_version`, `customs_profile`, `title_rule`). Quotes and invoices store the version ids.
- **No auction traffic.** `tests/guard/no-auction-requests.test.ts` scans all source for auction domains outside one allow-listed file (`src/lib/auction-links.ts`, which only builds links for a user to click) and fails the build. A second runtime guard wraps `fetch` on the server and throws for those hosts.

## 4. Data model

Names follow section 8. `id` is a UUID everywhere; all tables have `created_at`.

**People**
- `office` (name, time zone)
- `user` (Better Auth: email, name, password hash via `account`, `two_factor_enabled`; plus locale, time zone, status active or disabled, Telegram chat id)
- `session`, `account`, `verification`, `two_factor` (Better Auth)
- `role_assignment` (user, role: owner, manager, bidder, accountant, client; office; unique per user, role, office)
- `user_limit` (user unique; max bid per lot, max active bids, max unpaid purchases, max exposure, allowed auctions[], allowed states[], bid types[], auto-approve amount default 0, valid until). Null means **not set and blocks**
- `invitation` (email, roles, office, token hash, expires at = +48 h, accepted at, invited by)
- `client_profile` (user, office, assigned price list, partner id later)

**Accounts**
- `auction_account` (auction, label, buyer number ciphertext, buyer number hint, office, fee tier, allowed states[], licence expiry, payment deadline business days, free storage days, notes, active)
- `authorised_bidder` (account, user, approved-by-auction date, status: pending, confirmed, revoked)
- `account_override` (account, reason, by, until) for the overdue-payment override

**Lots** (Phase 2)
- `yard`, `lot` (unique auction + lot number; VIN indexed; IAAI stock number and item id), `lot_snapshot`, `import_batch` (SHA-256 unique), `import_mapping`, `import_staging`, `import_error`, `vin_decode`, `watch`, `saved_search`

**Costs** (Phase 3)
- `fee_table`, `fee_step`, `price_list`, `price_list_version`, `route_price`, `extra_charge`, `customs_profile`, `customs_rule` (with `confirmed` flag), `title_rule`, `exchange_rate`, `quote`, `quote_line`

**Bids** (Phase 4)
- `bid_request` (lot, requester, client, max amount, bid type, status, account, bidder, placed amount, final price, parent request, over-limit flag, override reason)
- `bid_event`
- Partial unique index on `bid_request(lot_id)` where status in (approved, placed, awaiting_seller)

**Money** (Phases 4 and 5)
- `purchase`, `purchase_event`, `document`, `invoice`, `invoice_line`, `payment`, `invoice_counter` (year, last number; row-locked for gapless numbering)

**System**
- `action_log` (actor, action, entity type, entity id, old values jsonb, new values jsonb, ip, at)
- `setting` (key, value jsonb), `outbox` (dev email log), `notification`, `notification_setting`, `damage_report`, `api_key`, `webhook`, `webhook_delivery`

## 5. Screens

| Area | Screen | Roles |
|---|---|---|
| Auth | Sign in, two-step code, set up authenticator, accept invitation, forgot password | all |
| Shell | Sidebar and phone navigation, language switch, profile, my sessions | all |
| Dashboard | Role-specific home (to-dos, alerts) | all |
| People | Users list, invite, user page (roles, limits, sessions), offices | owner, manager (own office) |
| Accounts | Auction accounts list, account page (details, authorised bidders, health panel) | owner; manager read own office |
| Log | Action log with filters | owner; manager own office |
| Settings | General, self-approval switch, feature switches | owner |
| Lots | Import wizard, import history, lot list with filters, saved searches, lot page, manual lot form | staff; clients read |
| Watchlist | My watchlist, office watchlists | all; manager |
| Costs | Fee tables, price lists and versions, customs profile, title directory, exchange rates, calculator, highest-bid calculator | owner edits; staff use; client sees prices only |
| Bids | My requests, new request, approval queue, bidder to-do list (phone first), request page with timeline | per section 6 |
| Purchases | List, purchase page with stages, files, real against estimated cost | staff; client own |
| Invoices | List, editor, PDF, payments, overdue, client balances | accountant; client own |
| Reports | By person, office, account, auction, month | owner, manager, accountant |
| Extras | Damage estimate, notification settings, API keys, webhooks, partners | Phase 6 |

## 6. Folder structure

```
/
├─ TASK.md  PLAN.md  PROGRESS.md  CLAUDE.md
├─ docker-compose.yml  Dockerfile  .env.example
├─ drizzle/                    SQL migrations
├─ messages/en.json  ka.json
├─ scripts/                    seed, create-owner, db roles, sample-file generator
├─ samples/                    git-ignored, real Copart file goes here
├─ src/
│  ├─ app/
│  │  ├─ (auth)/               sign-in, two-factor, invite/[token]
│  │  ├─ (app)/                signed-in shell: dashboard, users, accounts, log, settings, ...
│  │  └─ api/                  auth/[...all], v1/...
│  ├─ components/ui/           shadcn components
│  ├─ components/              app components
│  ├─ i18n/
│  ├─ lib/                     money, dates, crypto, auction-links
│  └─ server/
│     ├─ db/                   schema/*.ts, client.ts
│     ├─ auth/                 Better Auth config, requireSession
│     ├─ policy/               roles, scopes, can()
│     ├─ services/             users, limits, accounts, ...
│     ├─ audit/                action log
│     ├─ lot-sources/          LotSource, copart_member_file, manual, licensed_feed (stub)
│     └─ jobs/                 pg-boss workers
├─ tests/
│  ├─ unit/  integration/  guard/
│  └─ e2e/                     Playwright, our app only
└─ extension/                  browser helper (Phase 6)
```

## 7. Phase order and what each delivers

As in section 11 of `TASK.md`. One branch per phase (`phase-0` ... `phase-7`), merged to `main` when its "Done when" list is met and shown.

Tests come first for section 7 (calculations) and for every permission rule.

## 8. Risks

| Risk | Effect | Mitigation |
|---|---|---|
| Buying for clients may need broker status (13.1) | Account suspension | Owner to confirm with both auctions. Not a software problem, but the app's client features assume it is allowed |
| Copart licence may forbid storing the member file or limit retention (13.3) | Breach of terms | No photos stored. Retention setting. Owner to read the agreement before real data is loaded |
| The real Copart file is unknown (13.8) | Import may need changes | Column matching in the wizard, no fixed names. Test with the real file as soon as it exists |
| Customs rates are unconfirmed, VAT unknown (13.7) | Wrong quotes | "Unconfirmed" label, VAT "not set", totals marked incomplete |
| Age changes on 1 January | Excise can triple | Arrival-year rule and warning from 7.3, tested |
| Concurrent approvals | Limit broken, or two live bids on one lot | Row lock on `user_limit` inside the approval transaction, partial unique index, concurrency tests |
| Georgian texts written by a machine | Wrong or odd wording | Owner reviews `messages/ka.json`. Marked as unreviewed in `PROGRESS.md` |
| vPIC rate limiting | Slow decodes | Cache, back-off, never blocks the lot page |
| TypeScript 7 and Next 16 are new | Tooling gaps | Pin an older version if needed and record it |
| The cloud session is temporary | Work lost | Commit often and push each phase branch to `st0ckitch/vga-gate` |
| A person with several roles | Leaking staff data in client views | Client pages and API always apply the client serializer, whatever other roles the person has |

## 9. Approval

- [ ] Owner has answered section 13 or marked items "later" (recorded above as "later" by default; correct any of them at any time)
- [ ] Owner has approved this plan
