import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { OWNER, PASSWORD, query, setUpTwoFactor, signIn } from "./helpers";

test.describe.configure({ mode: "serial" });
const ACCOUNTANT = "accountant@example.test";
const CLIENT = "client-a@example.test";
const dir = join(process.cwd(), "var", "e2e-files");
let purchaseUrl = "";
let invoiceUrl = "";

test.beforeAll(() => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "proof.pdf"), "%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
  writeFileSync(join(dir, "fake.pdf"), "MZ this is not a pdf");
});

test("owner enters the company details that go on invoices", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto("/settings");
  await page.getByLabel("Legal name").fill("შპს ავტო იმპორტი");
  await page.getByLabel("ID number").fill("404123456");
  await page.getByLabel("Bank details").fill("TBC Bank\nGE00TB0000000000000000");
  await page.getByLabel("Invoice due after (days, 0 = no due date)").fill("10");
  await page.getByRole("button", { name: "Save" }).last().click();
  await expect(page.locator("p[role=status]").last()).toContainText("Saved");
});

test("accountant: the won car is a purchase; records stages with a file; shipping details", async ({ page }) => {
  await signIn(page, ACCOUNTANT, PASSWORD);
  if (page.url().includes("/two-factor/setup")) await setUpTwoFactor(page, ACCOUNTANT, PASSWORD);
  await page.goto("/purchases");
  await page.getByRole("link", { name: "39700001" }).click();
  await page.waitForURL(/\/purchases\/[0-9a-f-]{36}$/);
  purchaseUrl = new URL(page.url()).pathname;
  await expect(page.getByText("3,100.00 USD").first()).toBeVisible();
  // the estimate was frozen at the win, from the client's price list, with our costs
  const costs = page.getByTestId("costs");
  await expect(costs.locator('tr[data-line="us"]')).toContainText("333.00 USD");

  await page.getByLabel("Stage").selectOption("paid_to_auction");
  await page.getByLabel("Date").fill("2026-12-18");
  await page.getByLabel("Note (staff only)").fill("E2E-STAGE-NOTE wire sent");
  // a file that only pretends to be a PDF is refused, and nothing is saved
  await page.locator("#files").setInputFiles(join(dir, "fake.pdf"));
  await page.getByRole("button", { name: "Save stage" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("Only PDF, JPG, PNG and WebP");
  await expect(page.getByTestId("events")).toHaveCount(0);
  await page.locator("#files").setInputFiles(join(dir, "proof.pdf"));
  await page.getByRole("button", { name: "Save stage" }).click();
  await expect(page.getByTestId("events").locator("li")).toHaveCount(1);
  await expect(page.getByTestId("events")).toContainText("Ana Accountant");
  await expect(page.getByText("Paid", { exact: true }).first()).toBeVisible();

  // the file link works now, and stops working when its time is up
  const link = page.getByTestId("events").getByRole("link", { name: "proof.pdf" });
  const href = (await link.getAttribute("href"))!;
  expect((await page.request.get(href)).status()).toBe(200);
  const stale = href.replace(/exp=\d+/, "exp=1700000000");
  expect((await page.request.get(stale)).status()).toBe(404);
  expect((await page.request.get(href.replace(/sig=.{6}/, "sig=AAAAAA"))).status()).toBe(404);

  await page.getByLabel("Container number").fill("MSKU1234567");
  await page.getByLabel("Shipping line").fill("Maersk");
  await page.getByLabel("Tracking link").fill("https://example.test/track/MSKU1234567");
  await page.getByLabel("Title received").check();
  await page.getByRole("button", { name: "Save shipping details" }).click();
  await expect(page.locator("p[role=status]").last()).toContainText("Saved");

  await page.getByLabel("Line", { exact: true }).selectOption({ label: "US delivery" });
  await page.getByLabel("Amount", { exact: true }).fill("350");
  await page.getByRole("button", { name: "Save real cost" }).click();
  await expect(costs.locator('tr[data-line="us"]')).toContainText("+17.00 USD");
});

test("accountant: invoice from the purchase without retyping, Georgian PDF, part payments with proof", async ({ page }) => {
  await signIn(page, ACCOUNTANT, PASSWORD);
  await page.goto(purchaseUrl);
  await page.getByLabel("Language").selectOption("ka");
  await page.getByRole("button", { name: "Create invoice from this purchase" }).click();
  await page.waitForURL(/\/invoices\/[0-9a-f-]{36}$/);
  invoiceUrl = new URL(page.url()).pathname;
  const year = new Date().getFullYear();
  await expect(page.getByRole("heading", { name: `Invoice ${year}-0001` })).toBeVisible();
  // car 3,100 + buyer fee 400 + US delivery 475 + sea freight 1,100 + documents 50 + forklift? no (optional) + service fee 300
  const lines = page.getByTestId("invoice-lines").locator("tbody tr");
  await expect(lines.first()).toContainText("2021 HONDA CIVIC");
  await expect(lines.first()).toContainText("3,100.00 USD");
  await expect(page.getByTestId("invoice-total")).toContainText("5,425.00 USD");
  await expect(page.getByText("Exchange rate saved on this invoice: 1 USD = 2.7 GEL")).toBeVisible();

  // edit before sending: add a line
  const box = page.getByLabel("Lines", { exact: true });
  await box.fill((await box.inputValue()) + "\nსაბუთების თარგმნა; 2; 12.345");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByTestId("invoice-total")).toContainText("5,449.69 USD"); // 2 x 12.345 = 24.69
  await page.getByRole("button", { name: "Send to the client" }).click();
  await expect(page.getByText("Sent", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save draft" })).toHaveCount(0);

  // the PDF: Georgian text, embedded fonts
  const res = await page.request.get(`/api${invoiceUrl}/pdf`);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("application/pdf");
  const pdfPath = join(dir, "invoice.pdf");
  writeFileSync(pdfPath, await res.body());
  const text = execFileSync("pdftotext", ["-layout", pdfPath, "-"], { encoding: "utf8" });
  for (const s of [`ინვოისი ${year}-0001`, "შპს ავტო იმპორტი", "404123456", "GE00TB0000000000000000", "საბუთების თარგმნა", "5 449.69 USD", "გადახდის ვადა"]) expect(text, s).toContain(s);
  expect(execFileSync("pdffonts", [pdfPath], { encoding: "utf8" })).toContain("NotoSansGeorgian");
  expect((await page.request.get(`/api${invoiceUrl}/excel`)).status()).toBe(200);

  // part payment with proof, then too much, then the rest
  await page.getByLabel("Amount", { exact: true }).fill("2000");
  await page.getByLabel("Method").fill("wire");
  await page.locator("#proof").setInputFiles(join(dir, "proof.pdf"));
  await page.getByRole("button", { name: "Record a payment" }).click();
  await expect(page.getByTestId("invoice-balance")).toContainText("3,449.69 USD");
  await expect(page.getByText("Partly paid")).toBeVisible();
  await expect(page.getByTestId("payments").getByRole("link", { name: /proof\.pdf/ })).toBeVisible();
  await page.getByLabel("Amount", { exact: true }).fill("4000");
  await page.getByRole("button", { name: "Record a payment" }).click();
  await expect(page.locator("p[role=alert]")).toContainText("more than what is still owed (3449.69)");

  await page.goto("/invoices");
  await expect(page.getByTestId("balances")).toContainText("Client A");
  await expect(page.getByTestId("balances")).toContainText("3,449.69 USD");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Export the list to Excel" }).click()]);
  expect(download.suggestedFilename()).toBe("invoices.xlsx");
});

test("invoice numbers: a void keeps its number and the next invoice gets the next one", async ({ page }) => {
  await signIn(page, ACCOUNTANT, PASSWORD);
  const year = new Date().getFullYear();
  await page.goto(purchaseUrl);
  await page.getByRole("button", { name: "Create invoice from this purchase" }).click();
  await page.waitForURL(/\/invoices\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: `Invoice ${year}-0002` })).toBeVisible();
  await page.getByLabel("Reason for voiding").fill("Created twice by mistake");
  await page.getByRole("button", { name: "Void invoice" }).click();
  await expect(page.getByText("Voided: Created twice by mistake")).toBeVisible();
  await page.goto(purchaseUrl);
  await page.getByRole("button", { name: "Create invoice from this purchase" }).click();
  await page.waitForURL(/\/invoices\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: `Invoice ${year}-0003` })).toBeVisible();
  const rows = await query<{ number: string; status: string }>("select number, status from invoice order by seq");
  expect(rows.map((r) => [r.number, r.status])).toEqual([[`${year}-0001`, "sent"], [`${year}-0002`, "void"], [`${year}-0003`, "draft"]]);
});

test("report line for the same car, and the Excel export", async ({ page }) => {
  await signIn(page, OWNER.email, OWNER.password);
  await page.goto("/reports?group=person&from=2020-01-01&to=2099-12-31");
  const row = page.getByTestId("report").locator("tbody tr").filter({ hasText: "Client A" });
  await expect(row).toContainText("100.0%"); // one placed, one won
  await expect(row).toContainText("3,100.00 USD"); // spend
  // margin: invoiced 5,449.69 - (car 3,100 + real US delivery 350) = 1,999.69
  await expect(row).toContainText("1,999.69 USD");
  for (const group of ["office", "account", "auction", "month"]) {
    await page.goto(`/reports?group=${group}&from=2020-01-01&to=2099-12-31`);
    await expect(page.getByTestId("report").locator("tfoot")).toContainText("3,100.00 USD");
  }
  const res = await page.request.get("/api/reports/export?group=month&from=2020-01-01&to=2099-12-31");
  expect(res.status()).toBe(200);
  expect((await res.body()).subarray(0, 2).toString()).toBe("PK");
});

test("the client: own purchase and sent invoice, no staff notes, no costs, no drafts, no reports", async ({ page }) => {
  await signIn(page, CLIENT, PASSWORD);
  await page.goto("/notifications");
  await expect(page.getByText(/Invoice \d{4}-0001: /)).toBeVisible();
  await page.goto(purchaseUrl);
  await expect(page.getByTestId("stages").locator('[aria-current="step"]')).toHaveText("Paid to auction");
  await expect(page.getByRole("link", { name: /Track the shipment/ })).toHaveAttribute("href", "https://example.test/track/MSKU1234567");
  await expect(page.getByText("MSKU1234567")).toBeVisible();
  let html = await page.content();
  for (const secret of ["E2E-STAGE-NOTE", "IAAI main", "Real cost next to the estimate", "333.00", "Ana Accountant"]) expect(html, secret).not.toContain(secret);
  await expect(page.getByRole("button", { name: "Save stage" })).toHaveCount(0);

  await page.goto("/invoices");
  const year = new Date().getFullYear();
  await expect(page.getByRole("link", { name: `${year}-0001` })).toBeVisible();
  await expect(page.getByRole("link", { name: `${year}-0003` })).toHaveCount(0); // a draft
  await expect(page.getByTestId("balances")).toHaveCount(0);
  await page.goto(invoiceUrl);
  await expect(page.getByTestId("invoice-balance")).toContainText("3,449.69 USD");
  await expect(page.getByRole("button", { name: "Record a payment" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Void invoice" })).toHaveCount(0);
  html = await page.content();
  expect(html).not.toContain("proof.pdf");
  expect((await page.request.get(`/api${invoiceUrl}/pdf`)).status()).toBe(200);

  const [draft] = await query<{ id: string }>("select id from invoice where status = 'draft'");
  expect((await page.goto(`/invoices/${draft!.id}`))!.status()).toBe(404);
  expect((await page.request.get(`/api/invoices/${draft!.id}/pdf`)).status()).toBe(404);
  expect((await page.goto("/reports"))!.status()).toBe(404);
  for (const path of ["/api/invoices/export", "/api/reports/export?group=month&from=2020-01-01&to=2099-12-31"]) expect((await page.request.get(path)).status(), path).toBe(404);
});
