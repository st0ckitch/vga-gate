# Known gaps

Written 16 December 2026, at the end of Phase 7. Nothing here is hidden behind a passing test: each item is something the app does not do, or something that was not exercised for real.

## Not exercised against the real thing

| What | State | What to do |
|---|---|---|
| The real Copart member file | Never seen. Import was built and tested with a made-up file whose column names and order are invented | Upload one real file through the wizard. If it is `.xlsx`, save it as CSV first. If columns exist that have no field in the wizard, tell Claude Code which ones matter |
| Deployment to Railway | Not done. `Dockerfile` was written but never built (no Docker in the build session) | Follow `docs/DEPLOY.md`. Build the image once before relying on it |
| S3 file storage | Code path written, never run against a bucket. Tests use the disk adapter | Upload and download one file after deployment |
| Anthropic API (damage estimate) | Tested with a stand-in for the API call. No key was available | Set `ANTHROPIC_API_KEY`, upload photos of one car, check the result and the cost counted against the daily cap |
| Telegram | Tested with a stand-in. The bot was never contacted | Create a bot, set `TELEGRAM_BOT_TOKEN`, connect one chat from "My profile" |
| Email delivery | Without `SMTP_URL` every email is only stored in the `outbox` table. Sending through a real mail server was not tried | Set `SMTP_URL`, invite one person |
| National Bank of Georgia rate | Tested with a stand-in. The address and answer format are from memory of the bank's public API | After deployment check "Cost tables → Exchange rate" the next morning. A typed-in rate always works |
| vPIC VIN decoding | Tested with a stand-in | Open a lot with a full VIN and reload after a minute |
| A real webhook receiver | Signing and retries are tested. No delivery left the machine | Point one webhook at your CRM and check the signature there |
| The browser helper on real auction pages | It reads made-up pages correctly in Chromium. No real auction page was seen while it was written, and the toolbar click itself was not automated | Install it from "Browser helper", open one lot at each auction, and report which fields come out empty or wrong |

## Business rules still to confirm (section 13 and decisions made on the way)

All nine items of section 13 are still "later". The app does not guess any of them. In addition, `PROGRESS.md` lists every decision marked **Confirm**. The ones with money or legal weight:

1. Whether your memberships allow buying for clients (13.1). The client and partner features assume they do.
2. Whether Copart's licence lets you store the member file, and for how long (13.3). No retention limit is applied yet: imported lots are kept for ever. Photos from Copart are not stored at all.
3. Georgian customs: the 7.3 values are loaded as UNCONFIRMED, fixed fees and VAT are "not set" (13.7). The VAT base the app would use once you set a rate (car, fees, transport, duty, excise) needs checking with rs.ge.
4. Invoice lines leave customs out, on the assumption that the client pays customs directly.
5. A title marked "no" in the directory blocks approval for everyone.
6. Managers cannot set limits or edit auction accounts.

## Not built, or simpler than the task describes

| Area | Gap |
|---|---|
| Lots | Yards have no screen: a yard's time zone falls back to the sale's own time zone. Lot photos are not stored (licence question). No bulk edit |
| Import | CSV text only. No automatic deletion after a retention period |
| Price lists | In-app editing is by text rows (one route per line) or Excel, not a grid |
| Fee tables | Entered as text rows. No Excel import for fee tables or the title directory |
| Customs | One profile (Georgia). The form covers the rule kinds of 7.3; a rule of a new kind needs code |
| Bids | A request is for one lot. No bulk approval |
| Purchases | Stage files are attached when the stage is recorded, not afterwards. Storage-fee days are stored per account but not turned into a charge |
| Invoices | One currency (USD) per invoice. No credit notes: void and re-issue instead. Sending means "visible to the client and alerted", the PDF is not emailed as an attachment |
| Reports | Margin and estimate accuracy only cover purchases where real costs were entered. No charts |
| Alerts | In-app, email and Telegram. The daily summary goes out at 05:30 UTC for everybody, not per time zone |
| API | Read-only except creating a bid request. No pagination on lists other than lots (they are capped at 200 to 500 rows) |
| Partners | A partner user sees a summary of its clients' requests and purchases, not their full pages or invoices |
| Installable app | It can be installed from the browser (web-app manifest) and works on a phone, but there is no offline mode: it always needs the network |
| Languages | Georgian texts and guides were written by a machine and have NOT been reviewed by a Georgian speaker |
| Passwords | Staff sign in with password plus authenticator. There is no single sign-on |
| Backups | Tested restore of a small database (54 tables). The daily job needs `pg_dump` 16 in the image (the Dockerfile installs it) and has not run on Railway |
| Load | Import was measured at 400,000 rows. Nothing else was load-tested |

## Things that are deliberately absent

These are rules 1 to 4 of `TASK.md`, not gaps: no scraping, no proxy or CAPTCHA handling, no automatic bidding, no auction logins, and `licensed_feed` is a disabled stub with no network code.

## Dependencies

- The build uses pnpm 10.28.0 (pinned in `package.json`) with the committed lockfile. Some packages in that lockfile were less than a day old when it was made. At the next dependency update, add `minimumReleaseAge: 1440` to `pnpm-workspace.yaml` so that a version is only installed once it has been public for a day.
