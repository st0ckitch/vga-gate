import { expect, test } from "@playwright/test";
import { OWNER, PASSWORD, query, signIn, userId } from "./helpers";

test.describe.configure({ mode: "serial" });
const CLIENT = "client-a@example.test";
const today = new Date().toISOString().slice(0, 10);
const CALC = "/calculator?bid=2000&auction=iaai_us&destination=Poti&state=TX&saleDate=2026-12-15&year=2021&fuel=petrol&engineCc=2000&steering=lhd";

test("owner fills the cost tables: fees, price list, exchange rate", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto("/costs/customs");
  await expect(page.getByText("UNCONFIRMED").first()).toBeVisible();
  await expect(page.getByText("Fixed fees: not set")).toBeVisible();
  await expect(page.getByText("VAT: not set")).toBeVisible();
  await expect(page.getByText("Excise, age 0 to 6: 1.50 GEL per cm³")).toBeVisible();

  await page.goto("/costs/fees");
  await page.getByLabel("Auction").selectOption("iaai_us");
  await page.getByLabel("Name of the charge").fill("Buyer fee");
  await page.getByLabel("In force from").fill("2026-01-01");
  // a table with a gap is refused, and what was typed stays
  await page.getByLabel("Steps").fill("0; 1000; 200\n1500; ; 300");
  await page.getByRole("button", { name: "Add table version" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("gap between");
  await page.getByLabel("Steps").fill("0; 1000; 200\n1000; 2000; 300\n2000; ; 400");
  await page.getByRole("button", { name: "Add table version" }).click();
  await expect(page.getByRole("heading", { name: /Buyer fee/ })).toBeVisible();

  await page.goto("/costs/price-lists");
  await page.getByLabel("Name").fill("Standard");
  await page.getByRole("button", { name: "Add" }).click();
  await page.waitForURL(/\/costs\/price-lists\/[0-9a-f-]{36}/);
  await page.getByLabel("In force from").fill("2026-01-01");
  await page.getByLabel("Service fee, fixed").fill("300");
  await page.getByLabel(/^US delivery/).fill("TX; ; Houston; 180; 250; 5");
  await page.getByLabel(/^Sea freight/).fill("Houston; Poti; 900; 1100; 45");
  await page.getByLabel(/^Extra charges/).fill("documents; Documents; always; 10; 50\nforklift; Forklift; optional; 80; 100");
  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page.locator("p[role=status]")).toContainText("Saved");
  await page.reload();
  await expect(page.getByRole("cell", { name: "TX → Houston" })).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Export to Excel" }).first().click()]);
  expect(download.suggestedFilename()).toBe("price-list.xlsx");

  await page.goto("/costs/rates");
  await page.getByLabel("Day").fill("2026-01-01");
  await page.getByLabel("Rate").fill("2.7");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("cell", { name: "Typed in" })).toBeVisible();
});

test("calculator: every line with its table version, 'not set' marked, staff see cost and margin", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  const [list] = await query<{ id: string }>("select id from price_list where name = 'Standard'");
  await page.goto(`${CALC}&priceListId=${list!.id}`);
  const table = page.getByTestId("breakdown");
  await expect(table.locator('tr[data-line="bid"]')).toContainText("2,000.00 USD");
  await expect(table.locator('tr[data-line^="fee:"]')).toContainText("400.00 USD");
  await expect(table.locator('tr[data-line^="fee:"]')).toContainText("Buyer fee, from 2026-01-01");
  await expect(table.locator('tr[data-line="us"]')).toContainText("250.00 USD");
  await expect(table.locator('tr[data-line="us"]')).toContainText("180.00 USD"); // our cost
  await expect(table.locator('tr[data-line="sea"]')).toContainText("1,100.00 USD");
  // sale 15 Dec 2026 + 50 days: cleared in 2027 at age 6
  await expect(table.locator('tr[data-line="excise"]')).toContainText("3,000.00 GEL");
  await expect(table.locator('tr[data-line="excise"]')).toContainText("≈ 1,111.11 USD");
  await expect(table.locator('tr[data-line="excise"]')).toContainText("(unconfirmed)");
  await expect(table.locator('tr[data-line="duty"]')).toContainText("130.00 GEL");
  await expect(table.locator('tr[data-line="fixed"]')).toContainText("not set");
  await expect(table.locator('tr[data-line="vat"]')).toContainText("not set");
  await expect(table.locator('tr[data-line="service"]')).toContainText("300.00 USD");
  await expect(page.getByTestId("total")).toContainText("INCOMPLETE");
  await expect(page.getByText("Incomplete: at least one value is not set.")).toBeVisible();
  await expect(page.getByTestId("warnings")).toContainText("UNCONFIRMED");
  await expect(page.getByText("Expected arrival: 2027-02-03 (50 delivery days). Customs year: 2027.")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Cost" })).toBeVisible();
  await expect(page.getByTestId("margin")).toBeVisible();

  // a 2020 car crosses into the higher rate on 1 January
  await page.getByLabel("Year").fill("2020");
  await page.getByRole("button", { name: "Calculate" }).click();
  await expect(page.getByTestId("warnings")).toContainText("excise is 9000 GEL instead of 3000 GEL");
});

test("highest bid for my budget (made-up fees of 7.5 plus the other costs)", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  // no price list: only bid + fee steps 200 / 300 / 400 are set, so the 7.5 numbers show through
  await page.goto("/calculator?auction=iaai_us&target=2400&bidStep=1");
  await expect(page.getByTestId("budget")).toContainText("Highest bid: 2,000.00 USD");
  await page.goto("/calculator?auction=iaai_us&target=2350&bidStep=25");
  await expect(page.getByTestId("budget")).toContainText("Highest bid: 1,975.00 USD");
  await expect(page.getByTestId("budget")).toContainText("Full cost at that bid: 2,275.00 USD");
  await page.goto("/calculator?auction=iaai_us&target=100&bidStep=1");
  await expect(page.getByTestId("budget")).toContainText("No bid fits this budget.");
});

test("a quote is frozen, and the client it is for sees prices but never cost or margin", async ({ page }) => {
  const clientId = await userId(CLIENT);
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto(`/clients/${clientId}`);
  await page.getByLabel("Price list").selectOption({ label: "Standard" });
  await page.getByRole("button", { name: "Assign" }).click();
  await expect(page.locator("p[role=status]").last()).toContainText("Saved");

  await page.goto(`${CALC}&clientId=${clientId}`);
  await page.getByRole("button", { name: "Save as quote" }).click();
  await page.waitForURL(/\/quotes\/[0-9a-f-]{36}/);
  const quoteUrl = new URL(page.url()).pathname;
  await expect(page.locator('tr[data-line="us"]')).toContainText("250.00 USD");
  const totalBefore = await page.getByTestId("total").innerText();

  // prices go up from today
  const [list] = await query<{ id: string }>("select id from price_list where name = 'Standard'");
  await page.goto(`/costs/price-lists/${list!.id}`);
  await page.getByLabel("In force from").fill(today);
  await page.getByLabel(/^US delivery/).fill("TX; ; Houston; 333; 475; 5");
  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page.locator("p[role=status]")).toContainText("Saved");
  await page.goto(`${CALC}&clientId=${clientId}`);
  await expect(page.locator('tr[data-line="us"]')).toContainText("475.00 USD");
  // the old quote did not move
  await page.goto(quoteUrl);
  await expect(page.locator('tr[data-line="us"]')).toContainText("250.00 USD");
  expect(await page.getByTestId("total").innerText()).toBe(totalBefore);

  // ---- the client ----
  await signIn(page, CLIENT, PASSWORD);
  await page.goto(quoteUrl);
  await expect(page.locator('tr[data-line="us"]')).toContainText("250.00 USD");
  await expect(page.getByRole("columnheader", { name: "Cost" })).toHaveCount(0);
  await expect(page.getByTestId("margin")).toHaveCount(0);
  let html = await page.content();
  for (const secret of ["180.00", "900.00", "Margin"]) expect(html, secret).not.toContain(secret);

  await page.goto(CALC);
  await expect(page.locator('tr[data-line="us"]')).toContainText("475.00 USD");
  await expect(page.getByRole("columnheader", { name: "Cost" })).toHaveCount(0);
  await expect(page.getByLabel("Price list")).toHaveCount(0);
  html = await page.content();
  for (const secret of ["333.00", "900.00", "Margin"]) expect(html, secret).not.toContain(secret);
  // asking for another list or another client in the address changes nothing
  await page.goto(`${CALC}&priceListId=00000000-0000-4000-8000-000000000000&clientId=${await userId(OWNER.email)}`);
  await expect(page.locator('tr[data-line="us"]')).toContainText("475.00 USD");

  for (const path of ["/costs", "/costs/price-lists", `/costs/price-lists/${list!.id}`, "/costs/fees", "/costs/customs"]) expect((await page.goto(path))!.status(), path).toBe(404);
  expect((await page.request.get("/api/price-lists/export")).status()).toBe(404);
  const [version] = await query<{ id: string }>("select id from price_list_version limit 1");
  expect((await page.request.get(`/api/price-lists/export?version=${version!.id}`)).status()).toBe(404);
});
