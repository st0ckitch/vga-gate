import { expect, test, type Page } from "@playwright/test";
import { acceptInvite, code, menu, OWNER, PASSWORD, query, secrets, setUpTwoFactor, signIn, signOut, userId, inviteLink } from "./helpers";

const MANAGER = "manager@example.test";
const BIDDER = "bidder@example.test";
const ACCOUNTANT = "accountant@example.test";
const CLIENT_A = "client-a@example.test";
const CLIENT_B = "client-b@example.test";

test.describe.configure({ mode: "serial" });

/** The menu each role must see. Anything not listed here must answer "not found" (checked below). */
const MENU = {
  owner: ["Home", "Lots", "Watchlist", "Approvals", "Bid requests", "Purchases", "Invoices", "Reports", "Calculator", "Browser helper", "Imports", "Cost tables", "Alerts", "People", "Offices", "Clients", "Auction accounts", "Action log", "API and webhooks", "Settings", "My profile"],
  manager: ["Home", "Lots", "Watchlist", "Approvals", "Bid requests", "Purchases", "Invoices", "Reports", "Calculator", "Browser helper", "Imports", "Cost tables", "Alerts", "People", "Clients", "Auction accounts", "Action log", "My profile"],
  bidder: ["Home", "Lots", "Watchlist", "Bids to place", "Bid requests", "Purchases", "Invoices", "Calculator", "Browser helper", "Imports", "Cost tables", "Alerts", "Clients", "My profile"],
  accountant: ["Home", "Lots", "Watchlist", "Bid requests", "Purchases", "Invoices", "Reports", "Calculator", "Browser helper", "Imports", "Cost tables", "Alerts", "Clients", "My profile"],
  client: ["Home", "Lots", "Watchlist", "Bid requests", "Purchases", "Invoices", "Calculator", "Browser helper", "Alerts", "My details", "My profile"],
};

async function invite(page: Page, name: string, email: string, role: string) {
  await page.goto("/users/invite");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel(role === "Owner" ? "Owner" : `${role} · Tbilisi`).check();
  await page.getByRole("button", { name: "Send invitation" }).click();
  // no mail server in the tests: the link is shown to the person who invites
  await expect(page.getByRole("status")).toContainText(/Invitation created\..*\/invite\/[\w-]{20,}/);
}

const expectNotFound = async (page: Page, path: string) => {
  const res = await page.goto(path);
  expect(res!.status(), path).toBe(404);
  await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
};

test("signed-out visitors are sent to sign-in, and there is no sign-up", async ({ page }) => {
  for (const path of ["/dashboard", "/users", "/log", "/accounts"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/sign-in/);
  }
  await expect(page.getByText("Accounts are created by invitation only.")).toBeVisible();
  const res = await page.request.post("/api/auth/sign-up/email", { data: { email: "x@example.test", password: PASSWORD, name: "X" } });
  expect(res.ok()).toBe(false);
});

test("owner: first sign-in forces two-step login, then creates an office and invites people", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  // staff cannot reach any page before the authenticator is set up
  await expect(page).toHaveURL(/\/two-factor\/setup/);
  await page.goto("/users");
  await expect(page).toHaveURL(/\/two-factor\/setup/);
  await setUpTwoFactor(page, OWNER.email, OWNER.password);
  await expect(page.getByRole("heading", { name: "Hello, Olga Owner" })).toBeVisible();

  await page.goto("/offices");
  await page.getByLabel("Name").fill("Tbilisi");
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.getByRole("cell", { name: "Tbilisi", exact: true })).toBeVisible();

  await invite(page, "Mari Manager", MANAGER, "Manager");
  await invite(page, "Beka Bidder", BIDDER, "Bidder");
  await invite(page, "Ana Accountant", ACCOUNTANT, "Accountant");
  await invite(page, "Client A", CLIENT_A, "Client");
  await invite(page, "Client B", CLIENT_B, "Client");
  await page.goto("/users");
  await expect(page.getByRole("cell", { name: CLIENT_B })).toBeVisible();
});

test("invitation: accept, the link works once, a bad link is refused", async ({ page }) => {
  const link = await inviteLink(MANAGER);
  for (const email of [MANAGER, BIDDER, ACCOUNTANT, CLIENT_A, CLIENT_B]) await acceptInvite(page, email);
  await page.goto(link);
  await expect(page.locator("p[role=alert]")).toContainText("not valid any more");
  await page.goto("/invite/this-token-does-not-exist-0000000000");
  await expect(page.locator("p[role=alert]")).toContainText("not valid any more");
});

test("two-step login: wrong code is refused, right code signs in", async ({ page }) => {
  await signOut(page);
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByLabel("Password").fill(OWNER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/two-factor$/);
  // password alone gives no session
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/sign-in/);

  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(OWNER.email);
  await page.getByLabel("Password").fill(OWNER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  const good = code(secrets.get(OWNER.email)!);
  const bad = good === "000000" ? "111111" : "000000";
  await page.getByLabel("Code").fill(bad);
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("not correct");
  await page.getByLabel("Code").fill(code(secrets.get(OWNER.email)!));
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
});

test("wrong password is refused", async ({ page }) => {
  await signOut(page);
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(CLIENT_A);
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("Wrong email or password");
});

test("each role sees only its own pages", async ({ page }) => {
  // owner
  await signIn(page, OWNER.email, OWNER.password);
  expect(await menu(page)).toEqual(MENU.owner);

  // manager: forced setup, then people, clients, accounts and log; no offices or settings
  await signIn(page, MANAGER, PASSWORD);
  await setUpTwoFactor(page, MANAGER, PASSWORD);
  expect(await menu(page)).toEqual(MENU.manager);
  for (const p of ["/settings", "/offices", "/accounts/new"]) await expectNotFound(page, p);
  await page.goto("/users");
  await expect(page.getByRole("cell", { name: BIDDER }).first()).toBeVisible();
  await expect(page.getByRole("cell", { name: OWNER.email })).toHaveCount(0); // the owner is not in the manager's office

  // bidder
  await signIn(page, BIDDER, PASSWORD);
  await setUpTwoFactor(page, BIDDER, PASSWORD);
  expect(await menu(page)).toEqual(MENU.bidder);
  for (const p of ["/users", "/users/invite", "/accounts", "/log", "/settings", "/offices"]) await expectNotFound(page, p);

  // accountant
  await signIn(page, ACCOUNTANT, PASSWORD);
  await setUpTwoFactor(page, ACCOUNTANT, PASSWORD);
  expect(await menu(page)).toEqual(MENU.accountant);
  for (const p of ["/users", "/accounts", "/log", "/settings"]) await expectNotFound(page, p);

  // client: no forced setup, and only their own things
  await signIn(page, CLIENT_A, PASSWORD);
  await expect(page).toHaveURL(/\/dashboard/);
  expect(await menu(page)).toEqual(MENU.client);
  for (const p of ["/users", "/clients", "/accounts", "/log", "/settings", "/offices", "/imports", "/lots/new", "/costs", "/costs/fees"]) await expectNotFound(page, p);
});

test("a client who tries another client's record gets 'not found'", async ({ page }) => {
  const [a, b] = [await userId(CLIENT_A), await userId(CLIENT_B)];
  await signIn(page, MANAGER, PASSWORD);
  await page.goto(`/clients/${b}`);
  await page.getByLabel("Staff notes").fill("SECRET-STAFF-NOTE");
  await page.getByLabel("Company").fill("B Company");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toContainText("Saved");

  await signIn(page, CLIENT_A, PASSWORD);
  await page.goto(`/clients/${a}`);
  await expect(page.getByRole("heading", { name: "Client A" })).toBeVisible();
  await expect(page.getByLabel("Staff notes")).toHaveCount(0);

  // another client's id, an id that does not exist and a malformed id look exactly the same
  const bodies: string[] = [];
  for (const id of [b, "00000000-0000-4000-8000-000000000000", "abc"]) {
    const res = await page.goto(`/clients/${id}`);
    expect(res!.status()).toBe(404);
    const html = await page.content();
    expect(html).not.toContain("B Company");
    expect(html).not.toContain("SECRET-STAFF-NOTE");
    expect(html).not.toContain(CLIENT_B);
    bodies.push(await page.locator("main").innerText());
  }
  expect(new Set(bodies).size).toBe(1);
  // the same for the user page of another person
  await expectNotFound(page, `/users/${b}`);

  // client B sees their own record without the staff note
  await signIn(page, CLIENT_B, PASSWORD);
  await page.goto(`/clients/${b}`);
  await expect(page.getByLabel("Company")).toHaveValue("B Company");
  expect(await page.content()).not.toContain("SECRET-STAFF-NOTE");
});

test("a changed limit appears in the action log", async ({ page }) => {
  const bidder = await userId(BIDDER);
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto(`/users/${bidder}`);
  await expect(page.getByLabel("Highest bid per lot")).toHaveValue(""); // not set, which blocks
  await expect(page.getByLabel("Auto-approve up to")).toHaveValue("0");
  await page.getByLabel("Highest bid per lot").fill("5000");
  await page.getByLabel("Total exposure").fill("10000");
  await page.getByLabel("Active bids").fill("3");
  await page.getByLabel("Allowed states").fill("tx, ga");
  await page.getByLabel("Copart USA").check();
  await page.getByLabel("Pre-bid").check();
  await page.getByRole("button", { name: "Save limits" }).click();
  await expect(page.getByRole("status")).toContainText("Saved");

  // the saved values come back from the server
  await page.reload();
  await expect(page.getByLabel("Highest bid per lot")).toHaveValue("5000");
  await expect(page.getByLabel("Allowed states")).toHaveValue("GA, TX");
  await page.getByLabel("Highest bid per lot").fill("7500");
  await page.getByRole("button", { name: "Save limits" }).click();
  await expect(page.getByRole("status")).toContainText("Saved");

  await page.goto("/log?type=user_limit");
  const row = page.locator('tr[data-action="limit.changed"]').first();
  await expect(row).toContainText("Olga Owner");
  await expect(row).toContainText("maxBidPerLot");
  await expect(row).toContainText("5000.0000");
  await expect(row).toContainText("7500.0000");

  // the manager of that office sees the entry too, but cannot change limits
  await signIn(page, MANAGER, PASSWORD);
  await page.goto("/log?type=user_limit");
  await expect(page.locator('tr[data-action="limit.changed"]').first()).toContainText("7500.0000");
  await page.goto(`/users/${bidder}`);
  await expect(page.getByLabel("Highest bid per lot")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Save limits" })).toHaveCount(0);
  await expect(page.getByText("Only the owner can change limits.")).toBeVisible();
});

test("auction account: masked buyer number, authorised bidders, health panel", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto("/accounts/new");
  await page.getByLabel("Label").fill("Copart main");
  await page.getByLabel("Buyer number").fill("987654");
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/accounts\/[0-9a-f-]{36}$/);
  const html = await page.content();
  expect(html).not.toContain("987654");
  await expect(page.getByLabel("Buyer number")).toHaveAttribute("placeholder", "•••••54");
  const health = page.getByTestId("health");
  await expect(health).toContainText("Licence expiry date is not set");
  await expect(health).toContainText("Payment deadline is not set");
  await expect(health).toContainText("No confirmed bidder");

  await page.getByLabel("Person").selectOption({ label: `Beka Bidder (${BIDDER})` });
  await page.getByLabel("Status").selectOption("confirmed");
  await page.getByRole("button", { name: "Add or update bidder" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("Enter the date the auction approved");
  await page.getByLabel("Approved by the auction on").fill("2026-11-01");
  await page.getByRole("button", { name: "Add or update bidder" }).click();
  await expect(page.getByRole("cell", { name: "Confirmed", exact: true })).toBeVisible();
  await expect(health).not.toContainText("No confirmed bidder");

  // nothing about the buyer number in the log, and nowhere a password field for the auction
  const logs = await query<{ t: string }>("select coalesce(old_values::text,'') || coalesce(new_values::text,'') as t from action_log");
  expect(logs.map((l) => l.t).join("\n")).not.toContain("987654");
  await expect(page.locator('input[type="password"]')).toHaveCount(0);

  // manager: can read it, cannot edit it
  await signIn(page, MANAGER, PASSWORD);
  await page.goto("/accounts");
  await page.getByRole("link", { name: "Copart main" }).click();
  await expect(page.getByLabel("Label")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Show number" })).toHaveCount(0);
});

test("a disabled person is signed out and cannot sign in", async ({ page, browser }) => {
  const other = await (await browser.newContext()).newPage();
  await signIn(other, CLIENT_B, PASSWORD);
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto(`/users/${await userId(CLIENT_B)}`);
  await page.getByRole("button", { name: "Disable account" }).click();
  await expect(page.getByText("Disabled", { exact: true })).toBeVisible();
  await other.goto("/dashboard");
  await expect(other).toHaveURL(/\/sign-in/);
  await other.getByLabel("Email").fill(CLIENT_B);
  await other.getByLabel("Password").fill(PASSWORD);
  await other.getByRole("button", { name: "Sign in" }).click();
  await expect(other.locator("p[role=alert]")).toBeVisible();
  await expect(other).toHaveURL(/\/sign-in/);
  await other.context().close();
});

test("the app works in Georgian", async ({ page }) => {
  await signOut(page);
  await page.goto("/sign-in");
  await page.getByRole("button", { name: "ქართული" }).click();
  await expect(page.getByRole("button", { name: "შესვლა" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "ka");
  await page.getByLabel("ელფოსტა").fill(CLIENT_A);
  await page.getByLabel("პაროლი").fill(PASSWORD);
  await page.getByRole("button", { name: "შესვლა" }).click();
  await page.waitForURL(/\/dashboard/);
  await expect(page.getByRole("heading", { name: "გამარჯობა, Client A" })).toBeVisible();
  expect(await menu(page)).toEqual(expect.arrayContaining(["მთავარი", "ლოტები", "ჩემი მონაცემები", "ჩემი პროფილი"]));
  await page.getByRole("button", { name: "English" }).first().click();
  await expect(page.getByRole("heading", { name: "Hello, Client A" })).toBeVisible();
});

// Optional: SHOT_DIR=/some/folder pnpm test:e2e saves pictures of the main screens for review.
test("screenshots for review", async ({ page }) => {
  const dir = process.env.SHOT_DIR;
  test.skip(!dir, "SHOT_DIR is not set");
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, OWNER.email, OWNER.password);
  await page.screenshot({ path: `${dir}/dashboard.png` });
  await page.goto("/users");
  await page.screenshot({ path: `${dir}/users.png` });
  await page.goto(`/users/${await userId(BIDDER)}`);
  await page.screenshot({ path: `${dir}/user.png`, fullPage: true });
  await page.goto("/accounts");
  await page.getByRole("link", { name: "Copart main" }).click();
  await page.waitForURL(/\/accounts\/.+/);
  await page.screenshot({ path: `${dir}/account.png`, fullPage: true });
  await page.goto("/log");
  await page.screenshot({ path: `${dir}/log.png` });
  await page.getByRole("button", { name: "ქართული" }).click();
  await page.goto("/users/invite");
  await page.screenshot({ path: `${dir}/invite-ka.png` });
  await page.getByRole("button", { name: "English" }).click();
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/users");
  await page.screenshot({ path: `${dir}/users-phone.png` });
});

test("no browser console errors on the main screens", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`${page.url()} :: ${m.text().slice(0, 400)}`);
  });
  page.on("pageerror", (e) => errors.push(`${page.url()} :: ${e.message}`));
  await signIn(page, OWNER.email, OWNER.password);
  const account = (await query<{ id: string }>("select id from auction_account limit 1"))[0]!.id;
  for (const path of ["/dashboard", "/users", `/users/${await userId(BIDDER)}`, "/users/invite", "/offices", "/clients", "/accounts", `/accounts/${account}`, "/log", "/settings", "/profile"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
  }
  expect(errors).toEqual([]);
});
