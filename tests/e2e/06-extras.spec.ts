import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test } from "@playwright/test";
import { OWNER, PASSWORD, query, signIn } from "./helpers";

test.describe.configure({ mode: "serial" });
const CLIENT = "client-a@example.test";
const MANAGER = "manager@example.test";

const EXTRA_SWITCHES = ["AI damage estimate from photos", "Send alerts by Telegram and email", "API for a CRM (/api/v1)", "Webhooks", "Browser helper", "Partner companies"];
// the pages every role's work depends on: they must keep working whatever the extras do
const CORE = ["/dashboard", "/lots", "/watchlist", "/bids", "/purchases", "/invoices", "/calculator", "/notifications", "/profile", "/users", "/accounts", "/log", "/settings", "/costs", "/reports", "/imports"];

test("alert preferences: defaults, and a change is kept", async ({ page }) => {
  await signIn(page, MANAGER, PASSWORD);
  await page.goto("/profile");
  await expect(page.getByLabel("An approval is waiting for you")).toHaveValue("instant");
  await expect(page.getByLabel("Sale in 2 hours")).toHaveValue("instant");
  await expect(page.getByLabel("Payment due")).toHaveValue("instant");
  await expect(page.getByLabel("Bid won")).toHaveValue("daily");
  await expect(page.getByLabel("Sale in 24 hours")).toHaveValue("daily");
  await page.getByLabel("Bid won").selectOption("off");
  await page.getByRole("button", { name: "Save" }).nth(1).click();
  await expect(page.locator("p[role=status]").last()).toContainText("Saved");
  await page.reload();
  await expect(page.getByLabel("Bid won")).toHaveValue("off");
  await expect(page.getByText("The owner has not set up a Telegram bot.")).toBeVisible();
});

test("API: the owner creates a key shown once; the key reads lots and creates a bid request; the page describes the API", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto("/settings/integrations");
  await page.getByLabel("Name").first().fill("CRM");
  await page.getByLabel("Acts as").selectOption({ label: `Client A (${CLIENT})` });
  for (const scope of ["lots:read", "bids:read", "bids:write"]) await page.getByLabel(scope).check();
  await page.getByRole("button", { name: "Create key" }).click();
  const shown = page.locator("p[role=status]").filter({ hasText: /^ad_/ });
  await expect(shown).toBeVisible();
  const key = (await shown.innerText()).trim();
  await page.reload();
  expect(await page.content()).not.toContain(key); // never shown again
  await expect(page.getByTestId("api-keys")).toContainText(key.slice(0, 9));
  const stored = await query<{ key_hash: string }>("select key_hash from api_key");
  expect(stored.map((s) => s.key_hash).join()).not.toContain(key.slice(3, 20));

  const api = (path: string, init: { method?: string; data?: unknown; key?: string | null } = {}) =>
    page.request.fetch(`/api/v1/${path}`, { method: init.method ?? "GET", data: init.data, headers: init.key === null ? {} : { authorization: `Bearer ${init.key ?? key}` } });
  expect((await api("lots", { key: null })).status()).toBe(401);
  const lots = await api("lots?q=39700002");
  expect(lots.status()).toBe(200);
  const [lot] = (await lots.json()).data;
  expect(lot.lotNumber).toBe("39700002");
  expect((await api("purchases")).status()).toBe(403); // scope not given
  const created = await api("bid-requests", { method: "POST", data: { lotId: lot.id, maxAmount: "800", bidType: "pre_bid", note: "from the CRM" } });
  expect(created.status()).toBe(200);
  expect((await created.json()).data).toMatchObject({ status: "requested", maxAmount: "800.0000" });
  // a request, not a bid: nothing was placed, and it waits for a manager
  const [row] = await query<{ status: string; placed_amount: string | null }>("select status, placed_amount from bid_request order by created_at desc limit 1");
  expect(row).toEqual({ status: "requested", placed_amount: null });
  expect((await api("bid-requests/x/place", { method: "POST", data: {} })).status()).toBe(404);

  await page.goto("/api-docs");
  await expect(page.getByTestId("api-routes").locator("tbody tr")).toHaveCount(10);
  await expect(page.getByText("It cannot place a bid at an auction")).toBeVisible();
  expect((await page.request.get("/api/v1/openapi.json")).status()).toBe(200);
});

test("webhooks: added with a secret shown once; a private address is refused", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto("/settings/integrations");
  await page.getByLabel("Address (https)").fill("https://192.168.1.10/hook");
  await page.getByRole("button", { name: "Add webhook" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("Use a public https address.");
  await page.getByLabel("Address (https)").fill("https://crm.example.test/hooks/auction");
  await page.getByRole("button", { name: "Add webhook" }).click();
  await expect(page.locator("p[role=status]").filter({ hasText: /^whsec_/ })).toBeVisible();
  await expect(page.getByTestId("webhooks")).toContainText("https://crm.example.test/hooks/auction");
});

test("browser helper page: an address gives the lot; nothing is fetched from the auction", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  const [lot] = await query<{ id: string; lot_number: string }>("select id, lot_number from lot where auction = 'copart_us' limit 1");
  const outside: string[] = [];
  page.on("request", (r) => {
    if (!r.url().startsWith("http://localhost")) outside.push(r.url());
  });
  // the helper passes the tab's address. The test builds it from the host list, so no auction address is written in this file.
  const { AUCTION_HOSTS } = await import("../../src/lib/auction-links");
  await page.goto(`/lots/find?address=${encodeURIComponent(`https://www.${AUCTION_HOSTS[0]}/lot/${lot!.lot_number}/some-car`)}`);
  await expect(page).toHaveURL(new RegExp(`/lots/${lot!.id}$`));
  await page.goto(`/lots/find?address=${encodeURIComponent(`https://www.${AUCTION_HOSTS[0]}/lot/99999999/`)}`);
  await expect(page.locator("p[role=status]")).toContainText("Lot 99999999 is not in our records yet.");
  await page.getByRole("link", { name: "Add it to our records" }).click();
  await expect(page.getByLabel("Lot or stock number")).toHaveValue("99999999");
  await page.goto("/lots/find?address=https%3A%2F%2Fexample.test%2Fsomething");
  await expect(page.locator("p[role=status]")).toContainText("not a lot page we recognise");
  expect(outside).toEqual([]);
});

test("browser helper: downloaded from the app, it reads a lot page and opens a filled-in form", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto("/helper");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download" }).click()]);
  const dir = mkdtempSync(join(tmpdir(), "helper-e2e-"));
  await download.saveAs(join(dir, "h.zip"));
  execFileSync("python3", ["-m", "zipfile", "-e", join(dir, "h.zip"), dir]);
  const ext = join(dir, "auction-desk-helper");
  // A test cannot press the toolbar button, which is what grants access to one tab. This copy gets access to all pages instead.
  const manifest = JSON.parse(readFileSync(join(ext, "manifest.json"), "utf8"));
  writeFileSync(join(ext, "manifest.json"), JSON.stringify({ ...manifest, host_permissions: ["<all_urls>"] }));

  // no name but localhost resolves in this browser: it cannot reach an auction even by connecting ahead of a page load
  const context = await chromium.launchPersistentContext(join(dir, "profile"), { channel: "chromium", args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost"] });
  try {
    // a made-up page at a made-up lot address: every request that is not for our own app is answered here and never leaves
    const { AUCTION_HOSTS } = await import("../../src/lib/auction-links");
    const address = `https://www.${AUCTION_HOSTS[0]}/lot/98765432/`;
    await context.route(
      (u) => u.protocol.startsWith("http") && u.hostname !== "localhost",
      (r) => r.fulfill({ contentType: "text/html", body: "<title>2021 Kia Soul</title><p>VIN:</p><p>KNDJ23AU1M7000000</p><p>Odometer:</p><p>41,230 mi</p><p>Primary damage:</p><p>FRONT END</p><p>Sale location:</p><p>TX - HOUSTON</p>" }),
    );
    await context.addCookies(await page.context().cookies());
    const lotPage = await context.newPage();
    await lotPage.goto(address);

    const settings = await context.newPage();
    await settings.goto("chrome://extensions");
    const id = await settings.evaluate(async () => {
      const api = (globalThis as unknown as { chrome: { developerPrivate: { getExtensionsInfo: () => Promise<{ id: string; name: string }[]> } } }).chrome;
      return (await api.developerPrivate.getExtensionsInfo()).find((e) => e.name === "Auction Desk helper")!.id;
    });
    const popup = await context.newPage();
    // opened as a tab, the popup would find itself: point it at the lot page
    await popup.addInitScript(() => {
      const c = (globalThis as unknown as { chrome: { tabs: { query: (q: object) => Promise<{ url?: string }[]> } } }).chrome;
      const real = c.tabs.query.bind(c.tabs);
      c.tabs.query = async () => (await real({})).filter((t) => t.url?.includes("/lot/98765432"));
    });
    await popup.goto(`chrome-extension://${id}/popup.html`);
    await expect(popup.locator("input[name=vin]")).toHaveValue("KNDJ23AU1M7000000");
    const [opened] = await Promise.all([context.waitForEvent("page"), popup.getByRole("button", { name: "Open in Auction Desk" }).click()]);
    await opened.getByRole("link", { name: "Add it to our records" }).click();
    await expect(opened.getByLabel("Lot or stock number")).toHaveValue("98765432");
    for (const [name, value] of Object.entries({ vin: "KNDJ23AU1M7000000", year: "2021", make: "KIA", model: "SOUL", odometer: "41230", primaryDamage: "FRONT END", state: "TX", yardName: "HOUSTON" })) await expect(opened.locator(`[name=${name}]`)).toHaveValue(value);
  } finally {
    await context.close();
  }
});

test("partners: off by default; switched on, a partner manages its own clients inside the owner's caps", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  expect((await page.goto("/partners"))!.status()).toBe(404);
  await page.goto("/settings");
  await expect(page.getByLabel("Partner companies")).not.toBeChecked();
  await page.getByLabel("Partner companies").check();
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.locator("p[role=status]").first()).toContainText("Saved");

  await page.goto("/partners");
  await page.getByLabel("Name").fill("Batumi Motors");
  await page.getByLabel("Clients allowed").fill("1");
  await page.getByLabel(/Highest bid per lot a partner may give/).fill("4000");
  await page.getByLabel(/Highest exposure a partner may give/).fill("8000");
  await page.getByRole("button", { name: "Add partner" }).click();
  await expect(page.getByRole("heading", { name: /Batumi Motors/ })).toBeVisible();
  await page.getByLabel("Add a person by email").fill(MANAGER);
  await page.getByRole("button", { name: "Add" }).first().click();
  await expect(page.locator("p[role=alert]")).toContainText("A staff member cannot act for a partner.");
  await page.getByLabel("Add a person by email").fill(CLIENT);
  await page.getByRole("button", { name: "Add" }).first().click();
  await expect(page.getByText(`Client A (${CLIENT})`)).toBeVisible();

  await signIn(page, CLIENT, PASSWORD);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "My clients" }).click();
  await expect(page.getByText(/Your caps: 1 clients, 4,000.00 USD per lot, 8,000.00 USD exposure\./)).toBeVisible();
  await page.getByLabel("Name").fill("Partner Client One");
  await page.getByLabel("Email").fill("pc1@example.test");
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText("Invitations waiting: pc1@example.test")).toBeVisible();
  await page.getByLabel("Name").fill("Partner Client Two");
  await page.getByLabel("Email").fill("pc2@example.test");
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("Your company can have at most 1 clients.");
  // staff pages stay closed to a partner
  for (const path of ["/partners", "/users", "/clients", "/settings/integrations"]) expect((await page.goto(path))!.status(), path).toBe(404);
});

test("every extra can be switched off and the app still works", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/404/.test(m.text())) errors.push(m.text().slice(0, 200));
  });

  // ---- everything on: the extra pages exist ----
  for (const path of ["/settings/integrations", "/api-docs", "/partners", "/lots/find?address=x"]) expect((await page.goto(path))!.status(), path).toBe(200);
  // the damage estimate has no API key in this environment, so it is hidden already
  expect((await page.goto("/damage"))!.status()).toBe(404);
  const [key] = await query<{ id: string }>("select id from api_key limit 1");
  expect(key).toBeTruthy();

  // ---- switch every extra off ----
  await page.goto("/settings");
  for (const label of EXTRA_SWITCHES) await page.getByLabel(label, { exact: true }).uncheck();
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.locator("p[role=status]").first()).toContainText("Saved");
  await page.reload();
  for (const label of EXTRA_SWITCHES) await expect(page.getByLabel(label, { exact: true })).not.toBeChecked();

  // the extra pages are gone
  for (const path of ["/damage", "/settings/integrations", "/api-docs", "/partners", "/partner", "/lots/find?address=x"]) expect((await page.goto(path))!.status(), path).toBe(404);
  expect((await page.request.get("/api/v1/openapi.json")).status()).toBe(404);
  expect((await page.request.get("/api/v1/lots")).status()).toBe(404);
  const nav = await page.getByRole("navigation", { name: "Main" }).getByRole("link").allTextContents();
  for (const gone of ["Damage estimate", "API and webhooks", "Partners", "My clients"]) expect(nav).not.toContain(gone);

  // ---- and the app still works: every core page, for the owner ----
  await page.goto("/dashboard");
  for (const path of CORE) {
    const res = await page.goto(path);
    expect(res!.status(), path).toBe(200);
    await expect(page.locator("main h1").first(), path).toBeVisible();
  }
  // a real piece of work with everything off: a bid request goes through approval, and no webhook is queued
  const before = (await query<{ n: number }>("select count(*)::int as n from webhook_delivery"))[0]!.n;
  await page.goto("/lots/new");
  await page.getByLabel("Lot or stock number").fill("39700003");
  await page.getByLabel("State", { exact: true }).fill("TX");
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/lots\/[0-9a-f-]{36}$/);
  await page.getByRole("link", { name: "Request a bid" }).click();
  await page.getByLabel("Maximum bid (USD)").fill("700");
  await page.getByRole("button", { name: "Send request" }).click();
  await page.waitForURL(/\/bids\/[0-9a-f-]{36}$/);
  const bidUrl = new URL(page.url()).pathname;
  await signIn(page, MANAGER, PASSWORD);
  await page.goto(bidUrl);
  await page.getByLabel("I have checked that this title can be exported").check();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Approved", { exact: true }).first()).toBeVisible();
  expect((await query<{ n: number }>("select count(*)::int as n from webhook_delivery"))[0]!.n).toBe(before);
  for (const path of ["/dashboard", "/lots", "/bids", "/purchases", "/invoices", "/notifications", "/profile"]) expect((await page.goto(path))!.status(), path).toBe(200);
  // a client too
  await signIn(page, CLIENT, PASSWORD);
  for (const path of ["/dashboard", "/lots", "/bids", "/purchases", "/invoices", "/calculator", "/profile"]) expect((await page.goto(path))!.status(), path).toBe(200);
  expect(errors).toEqual([]);

  // ---- back on: they return ----
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto("/settings");
  for (const label of EXTRA_SWITCHES) await page.getByLabel(label, { exact: true }).check();
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.locator("p[role=status]").first()).toContainText("Saved");
  for (const path of ["/settings/integrations", "/api-docs", "/partners"]) expect((await page.goto(path))!.status(), path).toBe(200);
});
