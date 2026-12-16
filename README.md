# Auction Desk

An internal web app for a company that buys cars at Copart and IAAI and ships them abroad: people and limits, lots, bid requests and approvals, cost calculators, purchases, delivery, invoices and reports. English and Georgian.

The app never opens an auction site, never stores an auction login and never places a bid. A person who is an authorised bidder places each bid on the auction's own site.

| Read this | For |
|---|---|
| `TASK.md` | What was asked for |
| `PLAN.md` | How it is built |
| `PROGRESS.md` | What is done, with proof per phase, and every decision made on the way |
| `docs/KNOWN-GAPS.md` | What is not done or not tried for real |
| `docs/DEPLOY.md` | Railway |
| `docs/SECURITY-REVIEW.md` | The release security review |
| `docs/guides/` | One page per role, in English and Georgian |
| `CLAUDE.md` | Rules for working on the code |

## Run it locally

Needs Node 22, pnpm and Postgres 16 (`docker compose up -d db`, or a local server).

```bash
pnpm install
```

Copy `.env.example` to `.env` and fill in the database addresses and the three keys (`openssl rand -base64 32` for each).

```bash
pnpm db:setup
```

```bash
pnpm db:migrate
```

```bash
pnpm owner:create you@example.com "Your Name"
```

```bash
pnpm dev
```

Open http://localhost:3000, sign in with the printed password and set up the authenticator app.

## Checks

```bash
pnpm check
```

```bash
pnpm test:e2e
```

```bash
pnpm bench:import
```

```bash
pnpm backup:test
```
