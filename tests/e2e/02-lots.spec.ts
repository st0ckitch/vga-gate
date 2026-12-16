import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { writeSample } from "../../scripts/make-sample";
import { OWNER, PASSWORD, query, signIn } from "./helpers";

test.describe.configure({ mode: "serial" });

const dir = join(process.cwd(), "var", "e2e-files");
const file = join(dir, "inventory.csv");
const ROWS = 300;

test.beforeAll(async () => {
  mkdirSync(dir, { recursive: true });
  // 1 bad row in every 50
  await writeSample(file, ROWS, { seed: 11, badEvery: 50 });
});

test("import wizard: upload, match columns, preview 20 rows, import, bad rows listed", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto("/lots");
  await expect(page.getByText("No Copart file has been imported yet.")).toBeVisible();

  await page.goto("/imports");
  await page.locator('input[type="file"]').setInputFiles(file);
  await page.getByRole("button", { name: "Upload the member file" }).click();
  await page.waitForURL(/\/imports\/[0-9a-f-]{36}$/);

  // the wizard suggests a matching from the header; the user can change every choice
  await expect(page.getByLabel("Lot number *")).toHaveValue(/\d+/);
  await expect(page.locator("#col_lotNumber option:checked")).toContainText("Lot number");
  await expect(page.locator("#col_seller option:checked")).toHaveText("(not in the file)");
  await page.getByLabel("Colour").selectOption("");
  await page.getByRole("button", { name: "Save matching and preview" }).click();
  await expect(page.getByRole("status").first()).toContainText("Saved");
  await expect(page.getByTestId("preview").locator("tbody tr")).toHaveCount(20);

  await page.getByRole("button", { name: "Import this file" }).click();
  const result = page.getByTestId("import-result");
  await expect(result).toBeVisible({ timeout: 60_000 });
  await expect(result).toContainText(`Rows in the file${ROWS}`);
  await expect(result).toContainText("Bad rows6");
  await expect(result).toContainText(`New lots${ROWS - 6}`);
  await expect(page.getByText(/Time taken: \d+\.\d s/)).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download the list of bad rows" }).click()]);
  expect(download.suggestedFilename()).toBe("bad-rows.csv");

  const counted = await query<{ n: number }>("select count(*)::int as n from lot where source = 'copart_member_file'");
  expect(counted[0]!.n).toBe(ROWS - 6);
});

test("the same file is refused the second time", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto("/imports");
  await page.locator('input[type="file"]').setInputFiles(file);
  await page.getByRole("button", { name: "Upload the member file" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("already imported");
  await expect(page).toHaveURL(/\/imports$/);
});

test("search, lot page, watchlist and the plain auction link", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto("/lots");
  await page.getByLabel("Make").fill("toyota");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page).toHaveURL(/make=toyota/);
  const rows = page.locator("tbody tr");
  expect(await rows.count()).toBeGreaterThan(3);
  for (const text of await rows.locator("td:nth-child(2)").allTextContents()) expect(text).toContain("TOYOTA");

  await page.getByLabel("Name").fill("Toyotas");
  await page.getByRole("button", { name: "Save this search" }).click();
  await expect(page.getByRole("link", { name: "Toyotas" })).toBeVisible();

  await rows.first().getByRole("link").click();
  await page.waitForURL(/\/lots\/[0-9a-f-]{36}$/);
  await expect(page.getByText("your time, Asia/Tbilisi")).toBeVisible();
  await expect(page.getByText(/As given: 2027\d{4} \d{4} [A-Z]{3}/)).toBeVisible();
  await expect(page.getByTestId("history")).toContainText("1 listing(s) in our records");
  await expect(page.getByText("From our own records")).toBeVisible();

  // a plain link that opens in a new tab. The test only reads the address: it never opens an auction site.
  const link = page.getByRole("link", { name: /Open on auction site/ });
  await expect(link).toHaveAttribute("href", /\/lot\/\d{8}\/$/);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", /noopener/);

  await page.getByRole("button", { name: "Watch", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop watching" })).toBeVisible();
  await page.goto("/watchlist");
  await expect(page.locator("tbody tr")).toHaveCount(1);
});

test("manual IAAI lot keeps both numbers", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto("/lots/new");
  await page.getByLabel("Lot or stock number").fill("39123456");
  await page.getByLabel("IAAI item ID").fill("41999888");
  await page.getByLabel("VIN").fill("2T1BURHE0JC123456");
  await page.getByLabel("Year").fill("2018");
  await page.getByLabel("Make").fill("Toyota");
  await page.getByLabel("Sale date").fill("2027-02-03");
  await page.getByLabel("Sale time", { exact: true }).fill("09:30");
  await page.getByLabel("Staff notes").fill("E2E-STAFF-NOTE");
  await page.getByRole("button", { name: "Save" }).click();
  // a sale date without its time zone is refused, and what was typed stays in the form
  await expect(page.locator("p[role=alert]")).toContainText("saleTimeZone");
  await expect(page.getByLabel("IAAI item ID")).toHaveValue("41999888");
  await page.getByLabel("Time zone of the sale").fill("America/Chicago");
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForURL(/\/lots\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Lot 39123456" })).toBeVisible();
  await expect(page.getByText("ID 41999888")).toBeVisible();
  await expect(page.getByText("E2E-STAFF-NOTE")).toBeVisible();
  await expect(page.getByText("No link stored for this lot.")).toBeVisible();
});

test("a client reads lots but sees no staff notes and cannot import or add", async ({ page }) => {
  await signIn(page, "client-a@example.test", PASSWORD);
  await page.goto("/lots?q=39123456");
  await page.locator("tbody tr").first().getByRole("link").click();
  await page.waitForURL(/\/lots\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Lot 39123456" })).toBeVisible();
  expect(await page.content()).not.toContain("E2E-STAFF-NOTE");
  await expect(page.getByRole("link", { name: "Edit lot" })).toHaveCount(0);
  for (const path of ["/imports", "/lots/new"]) expect((await page.goto(path))!.status()).toBe(404);
  const res = await page.request.post("/api/imports/upload?name=x.csv", { data: "a,b\n1,2\n", headers: { "content-type": "application/octet-stream" } });
  expect(res.ok()).toBe(false);
  // the watchlist of another person is "not found"
  const [owner] = await query<{ id: string }>(`select id from "user" where email = $1`, [OWNER.email]);
  expect((await page.goto(`/watchlist?user=${owner!.id}`))!.status()).toBe(404);
});
