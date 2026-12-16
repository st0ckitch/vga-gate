import { expect, test, type Page } from "@playwright/test";
import { OWNER, PASSWORD, query, signIn, userId } from "./helpers";

/** Phase 4 "Done when": the path from request to won works on a phone. This whole file runs at phone size with touch. */
test.use({ viewport: { width: 412, height: 839 }, isMobile: true, hasTouch: true });
test.describe.configure({ mode: "serial" });

const CLIENT = "client-a@example.test";
const MANAGER = "manager@example.test";
const BIDDER = "bidder@example.test";
let lotId = "";
let bidUrl = "";

const noSidewaysScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test("set-up: limits for the client, payment deadline on the account, a lot with a sale tomorrow", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto(`/users/${await userId(CLIENT)}`);
  await page.getByLabel("Highest bid per lot").fill("5000");
  await page.getByLabel("Total exposure").fill("10000");
  await page.getByLabel("Active bids").fill("5");
  await page.getByLabel("Unpaid purchases").fill("5");
  await page.getByLabel("Valid until").fill("2099-12-31");
  await page.getByLabel("Allowed states").fill("TX");
  await page.getByLabel("IAAI USA").check();
  await page.getByLabel("Pre-bid").check();
  await page.getByLabel("Live").check();
  await page.getByRole("button", { name: "Save limits" }).click();
  await expect(page.locator("p[role=status]")).toContainText("Saved");

  // an IAAI account with the bidder confirmed and a deadline of 3 business days (an example, not a real auction rule)
  await page.goto("/accounts/new");
  await page.getByLabel("Label").fill("IAAI main");
  await page.getByLabel("Auction").selectOption("iaai_us");
  await page.getByLabel("Payment deadline (business days)").fill("3");
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/accounts\/[0-9a-f-]{36}$/);
  await page.getByLabel("Person").selectOption({ index: 0 });
  await page.getByLabel("Approved by the auction on").fill("2026-11-01");
  await page.getByLabel("Status").selectOption("confirmed");
  await page.getByRole("button", { name: "Add or update bidder" }).click();
  await expect(page.getByRole("cell", { name: "Confirmed", exact: true })).toBeVisible();

  await page.goto("/lots/new");
  await page.getByLabel("Lot or stock number").fill("39700001");
  await page.getByLabel("Link to the lot page").fill("https://example.test/lot/39700001");
  await page.getByLabel("Year").fill("2021");
  await page.getByLabel("Make").fill("Honda");
  await page.getByLabel("Model").fill("Civic");
  await page.getByLabel("State", { exact: true }).fill("TX");
  await page.getByLabel("Title type").fill("Clean");
  const tomorrow = new Date(Date.now() + 26 * 3600000).toISOString().slice(0, 10);
  await page.getByLabel("Sale date").fill(tomorrow);
  await page.getByLabel("Sale time", { exact: true }).fill("23:00");
  await page.getByLabel("Time zone of the sale").fill("America/Chicago");
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/lots\/[0-9a-f-]{36}$/);
  lotId = page.url().split("/").pop()!;
});

test("client: a request above the limit is blocked and says by how much; a request inside the limits is sent", async ({ page }) => {
  await signIn(page, CLIENT, PASSWORD);
  await page.goto(`/lots/${lotId}`);
  await page.getByRole("link", { name: "Request a bid" }).click();
  await expect(page.getByText("This app never places bids.")).toBeVisible();
  await noSidewaysScroll(page);
  await page.getByLabel("Maximum bid (USD)").fill("5250");
  await page.getByRole("button", { name: "Send request" }).click();
  await page.waitForURL(/\/bids\/[0-9a-f-]{36}\?blocked=1/);
  await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("Highest bid per lot: over by 250.00 USD (limit 5,000.00 USD).");
  await page.getByRole("button", { name: "Cancel request" }).click();

  await page.goto(`/bids/new?lot=${lotId}`);
  await page.getByLabel("Maximum bid (USD)").fill("3000");
  await page.getByLabel("Note").fill("Please check the keys");
  await page.getByRole("button", { name: "Send request" }).click();
  await page.waitForURL(/\/bids\/[0-9a-f-]{36}$/);
  bidUrl = new URL(page.url()).pathname;
  await expect(page.getByText("Waiting for approval").first()).toBeVisible();
  await noSidewaysScroll(page);
});

test("manager: approves with an account and an authorised bidder, after confirming the title", async ({ page }) => {
  await signIn(page, MANAGER, PASSWORD);
  await page.goto("/notifications");
  await expect(page.getByText(/A bid request waits for your approval: lot 39700001/)).toBeVisible();
  await page.goto("/bids/approvals");
  await page.getByRole("link", { name: /39700001/ }).click();
  await expect(page.getByTestId("limits-now")).toContainText("All limits pass.");
  await expect(page.getByLabel(/Auction account/).locator("option")).toHaveText(["IAAI main · Beka Bidder"]);
  // "Clean" in TX is not in the title directory: the manager must confirm it
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("Confirm that you have checked it");
  await page.getByLabel("I have checked that this title can be exported").check();
  await page.getByLabel("Note for the bidder (staff only)").fill("E2E-BIDDER-NOTE");
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Approved", { exact: true }).first()).toBeVisible();
  await noSidewaysScroll(page);
});

test("bidder: to-do list on the phone, records the amount placed, then the result", async ({ page }) => {
  await signIn(page, BIDDER, PASSWORD);
  await page.goto("/bids/todo");
  const card = page.getByTestId("todo").locator("li").first();
  await expect(card).toContainText("39700001");
  await expect(card).toContainText("Approved maximum: 3,000.00 USD");
  await expect(card).toContainText("Auction account: IAAI main");
  await expect(card).toContainText("Please check the keys");
  // the link is the one typed in on the manual form; it only opens when a person taps it
  await expect(card.getByRole("link", { name: /Open on auction site/ })).toHaveAttribute("href", "https://example.test/lot/39700001");
  await noSidewaysScroll(page);
  const box = await card.getByRole("link", { name: "Record as placed" }).boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44); // big enough for a thumb

  await card.getByRole("link", { name: "Record as placed" }).click();
  await page.getByLabel("Amount really placed").fill("2900");
  await page.getByRole("button", { name: "Record as placed" }).click();
  await expect(page.getByText("Placed", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Highest bid, awaiting seller" }).click();
  await expect(page.getByText("Awaiting seller").first()).toBeVisible();
  // the final price is required
  await page.getByRole("button", { name: "Won" }).click();
  await expect(page.getByText("Awaiting seller").first()).toBeVisible();
  await page.getByLabel("Final price").fill("3100");
  await page.getByRole("button", { name: "Won" }).click();
  await expect(page.getByText("Won", { exact: true }).first()).toBeVisible();
  // 3,100 is above the approved 3,000: saved as it is and flagged in red
  await expect(page.locator("p[role=alert]").filter({ hasText: "ABOVE THE APPROVED MAXIMUM" })).toBeVisible();
  await expect(page.getByTestId("timeline").locator("li")).toHaveCount(6);
  await noSidewaysScroll(page);
});

test("after the win: purchase with deadline, alerts to manager and owner, client sees no staff details", async ({ page }) => {
  const [p] = await query<{ amount: string; sale_date: string; payment_deadline: string; paid_at: string | null }>("select amount, sale_date::text, payment_deadline::text, paid_at from purchase");
  expect(p).toMatchObject({ amount: "3100.0000", paid_at: null });
  expect(p!.payment_deadline > p!.sale_date).toBe(true);

  await signIn(page, MANAGER, PASSWORD);
  await page.goto("/notifications");
  await expect(page.getByText(/ABOVE THE APPROVED MAXIMUM: lot 39700001, approved 3000.0000 USD, actual 3100 USD/)).toBeVisible();
  await page.goto("/purchases");
  await expect(page.getByRole("row", { name: /39700001/ })).toContainText("3,100.00 USD");
  await expect(page.getByRole("row", { name: /39700001/ })).toContainText("IAAI main");
  await page.goto("/accounts");
  await page.getByRole("link", { name: "IAAI main" }).click();
  await expect(page.getByTestId("health")).toContainText("1 payment(s) due");

  await signIn(page, CLIENT, PASSWORD);
  await page.goto(bidUrl);
  await expect(page.getByText("Won", { exact: true }).first()).toBeVisible();
  const html = await page.content();
  for (const secret of ["E2E-BIDDER-NOTE", "IAAI main", "Beka Bidder", "Mari Manager"]) expect(html, secret).not.toContain(secret);
  await page.goto("/purchases");
  await expect(page.getByRole("row", { name: /39700001/ })).toContainText("3,100.00 USD");
  await expect(page.getByRole("button", { name: "Mark as paid to auction" })).toHaveCount(0);
  for (const path of ["/bids/approvals", "/bids/todo"]) expect((await page.goto(path))!.status(), path).toBe(404);
});

test("one lot, one live bid: a second request waits in the queue", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto("/lots/new");
  await page.getByLabel("Lot or stock number").fill("39700002");
  await page.getByLabel("State", { exact: true }).fill("TX");
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/lots\/[0-9a-f-]{36}$/);
  const lot2 = page.url().split("/").pop()!;
  // owner asks twice (owners are exempt from limits, but not from the other rules)
  for (const amount of ["1000", "1200"]) {
    await page.goto(`/bids/new?lot=${lot2}`);
    await page.getByLabel("Maximum bid (USD)").fill(amount);
    await page.getByRole("button", { name: "Send request" }).click();
    await page.waitForURL(/\/bids\/[0-9a-f-]{36}$/);
  }
  const second = new URL(page.url()).pathname;
  await expect(page.getByText("This is your own request. Another manager or the owner must approve it.")).toBeVisible();

  await signIn(page, MANAGER, PASSWORD);
  await page.goto("/bids/approvals");
  await page.getByRole("link", { name: /39700002/ }).first().click();
  await page.getByLabel("I have checked that this title can be exported").check();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Approved", { exact: true }).first()).toBeVisible();
  const first = new URL(page.url()).pathname;
  const other = first === second ? null : second;
  await page.goto("/bids/approvals");
  await page.getByRole("link", { name: /39700002/ }).first().click();
  expect(other === null || new URL(page.url()).pathname !== first).toBe(true);
  await page.getByLabel("I have checked that this title can be exported").check();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("There is already a live bid on this lot.");
  await expect(page.getByTestId("queue").locator("li")).toHaveCount(2);
});
