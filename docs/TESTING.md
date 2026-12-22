# How to test Auction Desk

This walks you through checking the whole app by hand, end to end, on the live
site. It assumes nothing is set up yet.

Live app: https://web-production-83c52afc.up.railway.app

There are two ways to get test users and data:

- **Quick, local (recommended for a first pass).** `pnpm db:seed` makes one
  user per role and prints their invitation links, so you don't need a mail
  server. See "Local demo" at the end.
- **On the live app.** Do everything through the screens, as a real owner
  would. That is the rest of this guide.

A note that saves confusion: the app never touches the auction sites. You
record what happened on Copart/IAAI; the app does the limits, costs, invoices
and tracking around it.

---

## 0. What you cannot test without extra setup

| Needs | Without it |
|---|---|
| A mail server (`SMTP_URL`) | Invitations and resets are not emailed. The invite screen now shows the link for you to copy instead, so you can still onboard testers. |
| `ANTHROPIC_API_KEY` | The AI damage estimate stays hidden. |
| `TELEGRAM_BOT_TOKEN` | Telegram alerts are off; alerts still show inside the app. |
| A real Copart member file | Import lots by hand instead (step 3). |
| A shipping line's tracking API | Delivery stages are entered by hand (they always are). |

None of these block the core test.

---

## 0b. Demo data

If the system was started with `SEED_DEMO_PASSWORD`, it already holds a "DEMO
office", 15 made-up cars, bids at every step, three won cars and two invoices.
The demo people share that password:

| Email | Role | First sign-in |
|---|---|---|
| `demo-client1@example.test`, `demo-client2@example.test` | Client | Straight in |
| `demo-manager@example.test` | Manager | Set up an authenticator first |
| `demo-bidder@example.test` | Bidder | Set up an authenticator first |
| `demo-accountant@example.test` | Accountant | Set up an authenticator first |

You can then skip to section 6. Demo prices are invented.

---

## 1. Sign in as the owner

1. Open the app, sign in with your owner email and password.
2. First sign-in asks you to set up an authenticator app (Google Authenticator,
   Authy, 1Password…). Scan the code, enter the 6-digit number.
3. You should land on the dashboard with every menu item visible.

**Checks:** you cannot reach the app without the 6-digit code; the owner sees
Users, Offices, Clients, Accounts, Lots, Bids, Purchases, Invoices, Reports,
Costs, Settings and the Log.

---

## 2. Fill in the tables the app needs (owner)

The app invents nothing, so these come first. A cost shown before they exist
reads "not set" and the total is marked incomplete — which is itself worth
seeing once.

1. **Settings → company details.** Legal name, ID number, address, bank
   details, VAT status. These print on invoices.
2. **Offices.** Add one, e.g. "Tbilisi".
3. **Costs → Fee tables.** Add an auction fee table for the auction you'll test
   (e.g. Copart). Put in a couple of bands so a fee is produced.
4. **Costs → Price lists.** Create a price list with US delivery and shipping
   prices (or import the Excel layout). You'll assign it to the test client.
5. **Costs → Customs.** Confirm the Georgian customs values, or leave them and
   watch the total be marked incomplete — both are valid tests.

**Check:** open **Calculator**, pick a car, and confirm the total adds up and
stops saying "incomplete" once the tables above are filled.

---

## 3. Add lots (owner or any staff)

- **By hand:** Lots → New. Enter a lot number, auction, state, title type, a
  sale date in the future. Make two or three.
- **From a file:** Imports → upload a CSV. Map the columns (it remembers the
  mapping). Use a made-up file; the real Copart file is not needed to test.

**Check:** the lot appears in the list and on its own page; search by lot
number finds it; a client (step 4) sees the lot without seller name or seller's
minimum.

---

## 4. Create the other test users

On the live app, with no mail server set:

1. Users → Invite. Enter a name and email, pick a role and office.
2. The screen shows an **invitation link** (because no email is sent). Copy it.
3. Open that link in a private browser window, choose a password, and — for
   staff — set up an authenticator. You are now signed in as that person.

Make at least: a **manager**, a **bidder**, an **accountant**, and two
**clients**, all in the same office.

**Check:** each role sees only what it should. A client has no Users, Costs,
Settings or Log; a client cannot open another client's records (the URL returns
"not found", not just a hidden button).

---

## 5. Set a client's limits (owner or manager)

Clients → open a client → Limits. Set maximum per lot, active bids, unpaid
purchases, total exposure, allowed auctions and states, and a validity date.
Assign the price list from step 2.

**Check:** a limit left blank blocks bidding for that client (only the owner is
exempt).

---

## 6. The main path: one car from request to delivered

Do this with the **client**, **manager**, **bidder** and **accountant** you
made.

1. **Client** opens a lot → "Request a bid", enters a maximum, sends it.
   - Try a maximum **above** the limit: it is blocked and says by how much.
   - Then one **inside** the limits: it is sent.
2. **Manager** → Bids → Approvals. Approve it, choosing the auction account and
   an authorised bidder, confirming the title if asked.
   - Try approving a **second** request for the same lot: it is refused — one
     live bid per lot; the rest wait in a queue.
3. **Bidder** → Bids → To-do (works on a phone). Record the amount placed, then
   the result: **won** or **lost**.
4. On **won**, a **purchase** appears with a payment deadline counted in
   business days.
5. **Accountant** → Purchases → open it → record stages: paid to auction,
   picked up, at warehouse, … delivered. Each stage takes a date, a note and
   files. Tick "the client may see these files" only when the client should get
   that file.
6. **Accountant** → make the **invoice** from the purchase (English or
   Georgian), download the PDF and the Excel, then **send** it. Record a part
   payment with a proof file, then the rest.
7. **Reports** → see the car, the amounts and the margin; export to Excel.

**Checks along the way:** the client sees their own purchase and the **sent**
invoice, but no cost prices, no buyer number, no staff notes, no draft invoice,
no reports. The Log (owner) shows every step with who did it.

---

## 7. The automation (what was just added / wired)

These are the pieces that make it run with fewer clicks. Turn them on and watch
the main path shorten.

### 7a. Automatic approval
1. As owner, on a client's **Limits**, set a **default account**, a **default
   bidder**, and an **auto-approve amount** above a small test bid.
2. As that client, send a request **below** the auto-approve amount for a lot
   whose title is exportable and whose full cost is complete (price list
   assigned).
3. **Check:** the request is **approved with no manager action**, assigned to
   the default account and bidder, and the bidder sees it in their to-do list.
   A request **over** the auto-approve amount, or with a missing price list or
   an "ask" title, still waits for a manager.

### 7b. Automatic invoice on a win  *(new)*
1. Owner → **Settings**. Switch on **"Draft an invoice automatically when a car
   is won"**. Optionally also **"Send the automatic invoice at once"** and
   **"Make the automatic invoice in Georgian"**.
2. Run the main path to a **won** car for a client who has a price list.
3. **Check:**
   - With only the first switch on: a **draft** invoice now exists on the
     purchase, built from the frozen estimate. The client does not see a draft.
   - With "send" on too: the invoice is **sent** automatically and the client
     sees it. In Georgian if you chose that.
   - A car **without a client** or **without a price list** makes no invoice (or
     a draft with no lines) — nothing is sent half-finished.
   - It is never invoiced twice.
   - The Log shows `invoice.auto_created` (and `invoice.auto_sent`) with no
     person as the actor.
4. Switch the settings back off when done so later manual tests are clean.

### 7c. Overdue chasing and reminders
These run in the daily job. To see them without waiting, the owner can trigger
the schedule from the worker, or simply set a purchase's deadline in the past
and confirm that new approvals on **that account** are blocked until it is paid
(the owner can override with a written reason).

---

## 8. The extras (owner can switch each off in Settings)

- **API:** create a key (shown once), call `/api/v1/lots` with it; `/api-docs`
  describes it. Calls without a key get 401.
- **Webhooks:** add one to a test URL (e.g. a webhook.site address); a private
  address is refused.
- **Browser helper:** menu → Browser helper → Download, then follow the five
  steps there. Open a lot page, click the button, check the fields, click "Open
  in Auction Desk". A lot already in the app opens; a new one gives a filled-in
  form. Note which fields are empty or wrong: it has not met a real auction
  page yet.
- **Damage estimate:** only if `ANTHROPIC_API_KEY` is set.

**Check:** switch each extra off and confirm the rest of the app still works.

---

## 9. Reset before real use

The action log cannot be edited or deleted, by design, so test data stays in
the history. When you move from testing to real work, start the database fresh
rather than deleting rows: drop and recreate the Postgres database and run
`pnpm release` again. Ask me and I'll do it.

---

## Local demo (fastest multi-role test)

On a machine with the repo and a local Postgres:

```bash
pnpm install
pnpm db:setup
pnpm db:migrate
pnpm owner:create you@example.com "You"
pnpm db:seed      # prints an invitation link for a manager, bidder, accountant and client
pnpm dev
```

Open each printed link to set a password, then follow sections 2–8 above
against http://localhost:3000. `pnpm test` and `pnpm test:e2e` also exercise
all of this automatically.
