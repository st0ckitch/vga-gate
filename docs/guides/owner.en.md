# Auction Desk: guide for the owner

You can do everything. These are the things only you can do.

## First week
1. **Settings**: enter the company details that go on invoices. Empty fields print as "not set".
2. **Offices**: add each office. **People**: invite staff and clients. Each invitation works once, for 48 hours.
3. **Auction accounts**: add each account with its buyer number (stored encrypted, shown masked), payment deadline in business days and free storage days. Add the **authorised bidders**: only people the auction itself approved. Nobody, including you, can assign a bid to anyone else.
4. **People → a person → Limits**: set limits. An empty limit blocks. It does not mean unlimited. "Auto-approve up to" starts at 0, so every bid needs approval.
5. **Cost tables**: fee tables (copied from the auction's member fee page), price lists, title directory, exchange rate. **Customs** shows UNCONFIRMED until you check the values and press confirm. Fixed fees and VAT are "not set" until you enter them.

## Every day
- **Imports**: download the member inventory file from Copart and upload it. The app reminds you when the newest file is older than 24 hours.
- **Home** lists accounts that need attention: licence expiring, payments due or overdue, bidders not confirmed.
- An overdue payment blocks new approvals on that account. You can approve anyway with a written reason.

## Rules the app keeps for you
- The app never opens an auction site, never stores an auction password, and never places a bid. A person places each bid on the auction's own site with their own login.
- Every change to people, roles, limits, accounts, approvals, bids, price tables and invoices is in the **Action log**. Nobody can edit or delete it.
- Clients never see cost price, margin, buyer numbers or staff notes.

## Also yours
- **API and webhooks**: keys for a CRM. A key acts as one person and sees no more than that person. The API can create a bid request. It cannot place a bid.
- **Partners** (off by default): a partner manages its own clients inside the caps you set.
- **Settings → Extras**: each extra can be switched off.
- **Clients → a client → Personal data**: export, or erase on request. Purchases and invoices are kept as the law requires.
- Ending someone's sessions and disabling an account: on the person's page.
