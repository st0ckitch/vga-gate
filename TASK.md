# Build task: Auction Desk (working name)

An internal web app for a company that buys cars at Copart and IAAI and ships them abroad. It covers users and limits, lots, bid requests and approvals, cost calculators, purchases, delivery, invoices and reports.

Written 15 December 2026.

## How to use this file (owner)

1. Save this file as `TASK.md` in an empty folder.
2. Start Claude Code in that folder and type:
   > Read TASK.md. Ask me about every item in section 13, then do Phase 0 only.
3. When a phase meets its "Done when" list, type:
   > Phase 1 is approved. Do Phase 2 only.

### Fill in first

| Setting | Assumed in this file | Your answer |
|---|---|---|
| Who uses it | Staff and invited clients. Only staff place bids | |
| Destination | Georgia (Poti or Batumi) | |
| Auctions | Copart USA, IAAI USA, IAAI Canada | |
| Money | Purchases in USD, customs in GEL | |
| App languages | English and Georgian | |
| Hosting | Railway: web, worker, Postgres, private file bucket | |
| Alerts | Telegram and email | |

---

## 1. Rules that never change

These apply to every phase. If a later request conflicts with rules 2 or 5, stop and ask the owner.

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

**Why rules 1 to 4 exist.** The buyer account is the business. Copart's member terms forbid sharing a password or letting another person use the account. IAAI's terms forbid robots and data-extraction tools, and IAAI can suspend a buyer for any reason. A ban lands on the buyer account, so changing the IP address does not help.

Add an automated test that fails the build if any code sends a request to an auction domain. Plain links that a user clicks are fine.

---

## 2. AuctionGate features and what this app does

| AuctionGate feature | In this app |
|---|---|
| One login for several auction accounts | Register of accounts and their authorised bidders. No shared auction login |
| Sub-bidders with limits | Limits per person, checked at request and again at approval |
| Bidding through the extension or app | Bid request, approval, then an authorised bidder places it on the auction site |
| Lot catalogue, filters, watchlists | Full for Copart, from the member file. IAAI lots are added by hand |
| VIN decoding | Yes |
| Lot sale history | Built from our own imports, so it starts empty and grows |
| Seller name and seller's minimum price | Only if Copart's member file has a column for it |
| Fee, delivery and customs calculators | Yes, plus "highest bid for my budget" |
| Price lists per client | Yes |
| Title and export document directory | Yes, filled in by the owner |
| Invoices and payment tracking | Yes |
| Statistics and action history | Yes |
| AI damage estimate from photos | Yes, from photos the user uploads |
| Phone and desktop apps | One installable web app that works on both |
| Browser extension | Small helper that reads only the address bar |
| API for a CRM | Yes |
| Partner brokers with their own clients | Yes, switched off by default |
| Manheim and Korean auctions | By hand, like IAAI |

Out of scope: native phone apps, white-label versions, a public website.

---

## 3. Where the data comes from

| Data | Source | How it gets in |
|---|---|---|
| Copart lots | The inventory spreadsheet Copart gives logged-in members (My Copart > Find a Vehicle; menu names may have changed) | A staff member downloads it and uploads it to the app, about once a day |
| IAAI and other auctions | A person reading the auction's page | Short form, only for lots someone is considering |
| Lot history | Our own earlier imports | Automatic |
| VIN details | US government vPIC service | Server call, cached |
| Exchange rate | National Bank of Georgia official rate | Daily job, with manual override |
| Fees, tariffs, customs, titles | Owner's tables | Excel import or editing in the app |

Put all lot input behind one interface, `LotSource`, with two working adapters: `copart_member_file` and `manual`. Add a third, `licensed_feed`, as a disabled stub with no network code. It is written only after the owner has a contract or written permission from the auction.

**vPIC calls.** Single: `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/{VIN}?format=json&modelyear={year}`. Batch: `DecodeVINValuesBatch`, at most 50 VINs per call. Hidden characters are sent as `*`. The service limits automated traffic, so cache every result, slow down on errors, and never let a failed decode block a lot page.

---

## 4. Roles

| Role | Can do |
|---|---|
| Owner | Everything, including settings, auction accounts and limits |
| Manager | Users and clients in their office, approvals, that office's reports |
| Bidder | Approved bids on accounts where the auction has authorised them. Records what was placed and the result |
| Accountant | Purchases, invoices, payments, exports |
| Client | Own watchlist, prices, bid requests, purchases and invoices |

- Clients never see cost price, margin, buyer numbers, staff notes or other clients. This includes API responses, not only screens.
- One person can hold several roles. Nobody approves their own request unless the owner allows it in settings.

---

## 5. Features

### 5.1 Users, offices and limits
- Invitation by email only. No open sign-up.
- Limits per person: highest bid per lot, number of active bids, number of unpaid purchases, total exposure (7.4), allowed auctions, allowed states, bid types (pre-bid, live), auto-approve amount, valid-until date.
- The auto-approve amount starts at 0, so every bid needs approval.
- A missing limit blocks the action. It does not mean unlimited. Only the owner is exempt.

### 5.2 Auction accounts and account safety
- Fields: auction, label, buyer number (encrypted, masked on screen), office, fee tier, allowed states, licence expiry, payment deadline in business days, free storage days, notes.
- Authorised bidders per account: person, date the auction approved them, status. Each person uses their own auction login, outside this app. Warn when a Copart account has more than three, because more need Copart's approval.
- Health panel per account: licence expiring in 60, 30 or 7 days, payments due or overdue, bidders not yet confirmed.
- An overdue payment blocks new approvals on that account. The owner can override with a written reason.

### 5.3 Lots
- Import wizard: upload, match columns, preview 20 rows, import. Save the matching for next time. Do not hard-code column names or order: the real file has not been seen yet.
- Stream the file into a staging table, then upsert in one step. Bad rows go into a downloadable list and do not stop the import.
- Refuse the same file twice (compare SHA-256).
- Store the sale time in UTC, plus the original text and time zone.
- A lot missing from the newest file is marked "no longer listed". It is never deleted.
- Save a snapshot only when the sale date, high bid, buy-now price or sale status changes.
- Remind staff when the newest file is older than 24 hours.
- Manual form: auction, lot or stock number, link, VIN, year, make, model, engine size in cm³, fuel, steering side, title type, state, yard, sale time, damage, notes. IAAI uses two numbers, a stock number and a separate item ID in the page address. Store both.
- Filters: auction, make, model, year, odometer, damage, title type, state, yard, sale date, fuel, drive, keys, run and drive, price. Saved searches, with an alert when an import brings a match.
- Lot page: details, VIN data, history, full cost, watch, request a bid, and a plain "Open on auction site" link.
- History: the same VIN under another lot number or sale date appears as a timeline with the number of listings and the last known high bid. Label it "from our own records".

### 5.4 Watchlists
- Private to each user. Managers can see those in their office.
- Reminders 24 hours and 2 hours before the sale, in the user's time zone.

### 5.5 Costs, price lists and titles
- Full cost for any lot and bid (section 7).
- Price lists: yard to warehouse or port, then to the destination port, plus delivery days and extra charges (hybrid or electric cargo, oversize, forklift, storage, documents).
- Every list has versions with start dates. A quote keeps the version it was made with.
- Each client is assigned one price list. Staff see cost, price and margin.
- Excel import and export, with a template to download.
- Title directory: state and title type give exportable (yes, no, ask), extra cost, extra days and a note. An unknown combination means "ask", and a manager must confirm it before approving a bid.

### 5.6 Bid requests
See section 6.

### 5.7 Purchases and delivery
- Created automatically when a bid is marked won.
- Stages: won, paid to auction, picked up, at warehouse, loaded, at sea, arrived, customs cleared, delivered. Each change stores date, person, note and files.
- Container number, shipping line, tracking link, title received.
- Payment alerts two days before the deadline, on the day, and daily while overdue.
- Real cost next to the estimate, line by line.

### 5.8 Invoices
- Lines come from the purchase and the client's price list. They can be edited before sending.
- Numbers run in order per year with no gaps, for example `2027-0001`. Invoices are voided, never deleted.
- PDF in English or Georgian, with an embedded font that has Georgian letters. Excel export.
- Part payments, payment proof upload, overdue list, balance per client.
- The exchange rate used is saved on the invoice.

### 5.9 Reports
- By person, office, account, auction and month: requested, approved, placed, won, win rate, spend, margin, unpaid, and how close estimates were to real cost. Excel export.

### 5.10 AI damage estimate
- The user uploads up to 10 photos. The server sends them to the Anthropic API.
- Result as validated JSON: damaged parts, severity, repair or replace, cost range, confidence, and what cannot be seen.
- Always labelled "rough estimate, not an inspection". It never changes a limit or an approval.
- Settings: `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` (default `claude-sonnet-5-5`), daily spending cap. Cache by photo hash. Hide the feature when no key is set.

### 5.11 Alerts
- Telegram and email. For each alert type the user picks instant, daily summary or off.
- Default is one daily summary. Instant by default only for: approval waiting for you, sale in 2 hours, payment due.

### 5.12 API and webhooks
- `/api/v1` for users, lots (read only), bid requests, purchases and invoices. Keys are hashed, limited by scope and rate limited. Include an OpenAPI page.
- Signed webhooks with retries: bid approved, bid won, purchase stage changed, invoice paid.
- The API can create a bid request. It cannot place a bid at an auction.

### 5.13 Browser helper (optional)
- A toolbar button. On click it reads the current tab's address, finds the lot and opens it in our app.
- `activeTab` permission only. No content scripts, no reading of the page, no requests to auction sites.
- Copart addresses contain the lot number (`/lot/12345678/`). IAAI addresses contain the item ID.

### 5.14 Partner companies (off by default)
- A partner manages its own clients inside limits set by the owner. Partners are isolated from each other in the same way as clients.

### 5.15 Action log
- Who did what, when, with old and new values. Covers users, roles, limits, accounts, approvals, bids, price tables and invoices. Nobody can edit or delete it.

---

## 6. Bid flow

| From | To | Who | Rule |
|---|---|---|---|
| draft | requested | Requester | All limits pass |
| requested | approved | Manager, or automatic up to the person's auto-approve amount | Limits pass again. An auction account and one of its authorised bidders are assigned |
| requested | rejected | Manager | Reason required |
| requested, approved | cancelled | Requester or manager | |
| requested | expired | System | Sale time has passed |
| approved | expired | System | 24 hours after the sale, so live bids can still be recorded |
| approved | placed | Assigned bidder | Enters the amount really placed |
| placed | awaiting seller | Assigned bidder or manager | Highest bid, but the seller still has to accept |
| placed, awaiting seller | won | Assigned bidder or manager | Final price required. Creates the purchase |
| placed, awaiting seller | lost | Assigned bidder or manager | |

- **One lot, one live bid.** Only one request per lot can be approved, placed or awaiting seller at a time, so the company never bids against itself. Other requests wait in a visible queue.
- Automatic approval uses the person's default auction account and bidder. If none is set, the title rule is "ask", the full cost is incomplete, or the account has an overdue payment, the request waits for a manager.
- A blocked request says which limit failed and by how much.
- A manager can override a limit with a written reason. Nobody can override the authorised-bidder rule.
- If the amount placed or the final price is above the approved maximum, save the true amount, flag it in red, and alert the manager and the owner.
- To raise a bid, make a new request linked to the old one.
- The bidder's screen is a to-do list sorted by sale time: link, approved maximum, account, note. It must be easy to use on a phone.

---

## 7. Calculations

Write the tests in this section before the code.

### 7.1 Full cost
`full cost = bid + auction fees + US delivery + sea freight + extra charges + customs + service fee`

Show each line with its amount, currency, and the table version used. If a line is "not set", mark the total as incomplete.

### 7.2 Auction fees
Step tables by auction, fee tier, payment method and start date. Each step has from, to, and a fixed amount or a percentage. Reject tables with gaps or overlaps. The owner copies the values from the auction's member fee page.

### 7.3 Customs, first profile: Georgia
Rules are data with a start date, not code. Load these values as **unconfirmed** and show that label until the owner confirms them in the app.

| Item | Starting value, in force from 2 April 2026 |
|---|---|
| Age | Year of customs declaration minus year of manufacture |
| Excise, age 0 to 6 | 1.50 GEL per cm³ |
| Excise, age 7 or more | 4.50 GEL per cm³ |
| Hybrid, left-hand drive, age 0 to 6 | 60% off the excise |
| Right-hand drive or converted steering | 3 times the excise |
| Electric, left-hand drive | No excise |
| Electric, right-hand drive | Flat 3,000 GEL |
| Import duty | cm³ × 0.05 GEL, plus 5% of that per year of age. Electric: none |
| Fixed fees | Not set |
| VAT | Not set. Sources disagree on whether passenger cars are exempt |

**Use the expected arrival year, not today's year.** Expected arrival is the sale date plus the delivery days in the price list. Age changes on 1 January, so a 2020 petrol car cleared in 2027 pays three times the excise it would pay in 2026. Warn when the sale and the arrival fall in different years and the rate changes.

Test values (GEL):

| Car | Cleared | Age | Excise | Duty |
|---|---|---|---|---|
| Petrol 2,000 cm³, left-hand, 2021 | 2027 | 6 | 3,000 | 130 |
| Petrol 2,000 cm³, left-hand, 2020 | 2026 | 6 | 3,000 | 130 |
| Petrol 2,000 cm³, left-hand, 2020 | 2027 | 7 | 9,000 | 135 |
| Hybrid 2,500 cm³, left-hand, 2022 | 2027 | 5 | 1,500 | 156.25 |
| Hybrid 2,500 cm³, left-hand, 2019 | 2027 | 8 | 11,250 | 175 |
| Petrol 2,000 cm³, right-hand, 2021 | 2027 | 6 | 9,000 | 130 |
| Electric, left-hand | any | any | 0 | 0 |
| Electric, right-hand | any | any | 3,000 | 0 |

Arrival test: sale on 15 December 2026 plus 60 delivery days is 13 February 2027, so the clearance year is 2027.

### 7.4 Exposure
`exposure = approved, placed and awaiting-seller bids at their maximum + unpaid auction amounts on won cars`

Active bids are requests that are approved, placed or awaiting seller. A request passes if exposure plus the new maximum is not above the limit. Check again at approval inside one database transaction that locks the person's limit row.

Tests, with a limit of 10,000 and 6,000 already used:
- 4,000 passes and 4,001 is blocked.
- Two requests of 4,000 approved at the same moment: only one goes through.

### 7.5 Highest bid for a budget
Given a target full cost, return the highest valid bid, rounded down to the auction's bid step. Fees move in steps, so the total jumps. Check each fee step instead of solving one formula.

Test with made-up fees: 200 below 1,000, then 300 from 1,000, then 400 from 2,000. Other costs are 1,500.

| Target | Bid step | Highest bid | Full cost |
|---|---|---|---|
| 3,900 | 1 | 2,000 | 3,900 |
| 3,850 | 1 | 1,999 | 3,799 |
| 3,850 | 25 | 1,975 | 3,775 |

### 7.6 Payment deadline
N business days after the sale date in the yard's time zone, skipping weekends and US federal holidays. N comes from the auction account.

Test with N = 3, an example and not a real auction rule: won on Wednesday 23 December 2026, due on Tuesday 29 December 2026.

### 7.7 Money
Store exact decimals with a currency. Never use floating point. Round half up to two decimals on invoice lines and on screen only.

---

## 8. Data model

Names can change. Keep the ideas.

- **People:** `office`, `user`, `role_assignment`, `user_limit`, `invitation`, `session`
- **Accounts:** `auction_account`, `authorised_bidder`
- **Lots:** `yard`, `lot`, `lot_snapshot`, `import_batch`, `import_mapping`, `vin_decode`, `watch`, `saved_search`
- **Costs:** `fee_table`, `fee_step`, `price_list`, `price_list_version`, `route_price`, `extra_charge`, `customs_profile`, `customs_rule`, `title_rule`, `exchange_rate`, `quote`
- **Bids:** `bid_request`, `bid_event`
- **Money:** `purchase`, `purchase_event`, `document`, `invoice`, `invoice_line`, `payment`
- **System:** `damage_report`, `notification`, `notification_setting`, `api_key`, `webhook`, `webhook_delivery`, `action_log`, `setting`

Constraints:
- `lot` is unique by auction and lot number. VIN is indexed, not unique, and may contain `*`.
- A partial unique index allows one `bid_request` per lot in approved, placed or awaiting seller.
- The app's database user can only insert into and read `action_log`.
- Owner tables carry a start date. Quotes and invoices store the version they used.
- All reads of client data go through one policy layer.

---

## 9. Tech choices

- TypeScript, Next.js (App Router), Postgres, Drizzle, Zod, Tailwind, shadcn/ui
- Better Auth with password and authenticator app
- pg-boss for background jobs, so no Redis
- exceljs, a streaming CSV parser, `@react-pdf/renderer` with Noto Sans Georgian
- next-intl with `en` and `ka`. The owner reviews the Georgian texts
- Vitest and Playwright. Playwright opens only our own app
- Docker Compose for local work, Railway for hosting

Check current versions in the official docs. To change a choice, explain why in Phase 0 and wait for an answer.

---

## 10. Security

- Two-step login is required for all staff. Invitations expire after 48 hours. Logins are rate limited and sessions can be ended by the owner.
- Uploaded files: type and size checks, private storage, download links that expire after 10 minutes.
- Buyer numbers are encrypted and never logged.
- Secrets live only in environment variables. `.env.example` has names without values. Scan for secrets before each commit.
- Protect against CSRF, XSS, SQL injection, and reading another person's record by changing an ID.
- Daily encrypted backups and a tested restore.
- Collect only the client data that is needed. Support export and deletion on request, except records the law requires you to keep.

---

## 11. Phases

Do one phase at a time and stop for approval after each.

**Phase 0: Plan.** Write `PLAN.md` (open questions, data model, list of screens, folder structure, risks) and `CLAUDE.md` (section 1 plus the project's commands). No app code.
Done when:
- [ ] The owner has answered section 13 or marked an item "later"
- [ ] The owner has approved the plan

**Phase 1: People and accounts.** 5.1, 5.2, 5.15, app shell in two languages.
Done when:
- [ ] Invitation, login and two-step login work
- [ ] Each role sees only its own pages
- [ ] A client who tries another client's record gets "not found"
- [ ] A changed limit appears in the action log

**Phase 2: Lots.** 5.3, 5.4.
Done when:
- [ ] A made-up file with 400,000 rows imports without running out of memory, and the time taken is reported
- [ ] Bad rows are listed and the rest are imported
- [ ] The same file is refused the second time
- [ ] Search answers within 1 second on that data
- [ ] A relisted VIN shows its timeline

**Phase 3: Costs.** 5.5, section 7.
Done when:
- [ ] Every test value in section 7 that belongs to costs passes
- [ ] No cost price or margin reaches a client, including in API responses
- [ ] An old quote does not change when a price list is updated

**Phase 4: Bids.** 5.6, section 6, 7.4, 7.6, and a basic purchase record (amount, payment deadline, paid or not), because limits and overdue checks need it.
Done when:
- [ ] The path from request to won works on a phone
- [ ] Approvals at the same moment cannot break a limit or create two live bids on one lot
- [ ] Expired bids and overdue accounts behave as described
- [ ] The tests in 7.4 and 7.6 pass

**Phase 5: Money.** 5.7, 5.8, 5.9.
Done when:
- [ ] A won bid becomes a purchase, an invoice and a report line without retyping
- [ ] The Georgian PDF prints correctly
- [ ] Invoice numbers have no gaps after a failed save and after a void

**Phase 6: Extras.** 5.10 to 5.14.
Done when:
- [ ] Each extra can be switched off in settings and the app still works

**Phase 7: Release check.**
Done when:
- [ ] A security review of the whole project has no open serious findings
- [ ] A backup has been restored into an empty system
- [ ] There is a one-page guide per role in English and Georgian
- [ ] Known gaps are listed

---

## 12. How to work

- One branch per phase, small commits.
- Before calling a phase done, run the type check, lint, tests and the main user path in the app, and show the results. If something fails, say so.
- Use made-up data. The real Copart file goes into `samples/`, which git ignores.
- Keep `PROGRESS.md` current: done, open, decisions and reasons.
- Never weaken or delete a test to make it pass.
- If a business rule is unclear, ask. Do not guess.

---

## 13. CONFIRM list (owner)

1. Does your Copart and IAAI membership allow you to buy for clients? Buying for others may need broker status.
2. Who is an authorised bidder on each account?
3. Does Copart's Image and Data License Agreement let you store the member file and photos internally, and for how long? It could not be opened when this file was written.
4. Will IAAI give you an export, a data feed or written permission? Until then, IAAI lots are typed in.
5. What are the payment deadline and free storage days on each account?
6. What are the current fee tables for your fee tier?
7. Georgian customs: are the rates in 7.3 right, what are the fixed fees, and is there VAT? Check with the Revenue Service (rs.ge).
8. Can you provide one real Copart file as a sample?
9. What goes on your invoices: legal name, ID number, bank details, VAT status? Enter these in the app, not in this file.

---

## 14. Sources

For the owner to read. Rule 1 still applies to Claude Code.
- Copart member guide, with the inventory spreadsheet: https://www.copart.com/content/us/en/pdfs/cheat-sheet.pdf
- Copart member terms: https://copart.com/content/us/en/member-terms-and-conditions
- IAAI terms of use: https://www.iaai.com/TermsOfUse
- IAAI auction rules: https://www.iaai.com/AuctionRules

For both:
- vPIC VIN service: https://vpic.nhtsa.dot.gov/api/
- Georgian excise since April 2026: https://www.marketentry.ge/automotive and https://vind.ge/calculator?lang=en
- VAT, says exempt: https://landedcar.com/landed/en/ge
- VAT, says 18%: https://www.dapex.net/destinations/georgia
- Georgian Revenue Service: https://www.rs.ge
