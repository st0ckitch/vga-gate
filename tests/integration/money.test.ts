import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { db } from "@/server/db/client";
import { actionLog, document, invoice, invoiceCounter, invoiceLine, lot, notification, purchase, purchaseEvent } from "@/server/db/schema";
import type { Actor } from "@/server/policy";
import { saveAccount, saveBidder } from "@/server/services/accounts";
import { approveBid, createBidRequest, recordPlaced, recordWon, submitBidRequest } from "@/server/services/bids";
import { assignPriceList, createFeeTable, createPriceList, createPriceListVersion, setManualRate, today } from "@/server/services/cost-tables";
import { documentsFor } from "@/server/services/documents";
import { invoiceExcel, invoicePdf } from "@/server/services/invoice-files";
import { autoInvoiceForPurchase, clientBalances, createInvoice, getInvoice, lineAmount, listInvoices, recordPayment, sendInvoice, updateInvoice, voidInvoice } from "@/server/services/invoices";
import { setLimits } from "@/server/services/limits";
import { saveManualLot } from "@/server/services/lots";
import { getPurchase, listPurchases, markPaid, sendPaymentAlerts, setPurchaseStage, setRealCost, setShipping } from "@/server/services/purchases";
import { report, reportExcel } from "@/server/services/reports";
import { setSetting } from "@/server/services/settings";
import { checkFile, signedPath, verifySignedPath } from "@/server/storage";
import { makeOffice, makeOwner, makeUser } from "../helpers";

let owner: Actor, manager: Actor, accountant: Actor, bidder: Actor, client: Actor, otherClient: Actor, outsider: Actor;
let officeId: string, accountId: string;
let n = 0;
const AUCTION = "iaai_ca";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const file = (bytes: Buffer, name: string) => new File([new Uint8Array(bytes)], name);

/** request -> approved -> placed -> won, and returns the purchase */
async function wonCar(forClient: Actor, finalPrice: string) {
  const lotId = await saveManualLot(owner, null, { auction: AUCTION, lotNumber: `M${Date.now()}${n++}`, vin: "", year: "2021", make: "Kia", model: "Soul", state: "TX", titleType: "Clean", engineCc: "2000", fuel: "GAS", steering: "lhd", saleDate: "" });
  await db.update(lot).set({ saleAt: new Date(Date.now() + 48 * 3600000), saleTimeZone: "America/Chicago" }).where(eq(lot.id, lotId));
  const id = await createBidRequest(forClient, { lotId, maxAmount: "5000", bidType: "pre_bid" });
  await submitBidRequest(forClient, id);
  await approveBid(manager, id, { accountId, bidderId: bidder.userId, titleConfirmed: true });
  await recordPlaced(bidder, id, finalPrice);
  const purchaseId = await recordWon(bidder, id, finalPrice);
  return { purchaseId, bidId: id, lotId };
}

beforeAll(async () => {
  owner = await makeOwner();
  const office = await makeOffice();
  officeId = office.id;
  manager = await makeUser([{ role: "manager", officeId }], "Manager");
  accountant = await makeUser([{ role: "accountant", officeId }], "Accountant");
  bidder = await makeUser([{ role: "bidder", officeId }], "Bidder");
  client = await makeUser([{ role: "client", officeId }], "Nino Client");
  otherClient = await makeUser([{ role: "client", officeId }], "Other Client");
  outsider = await makeUser([{ role: "accountant", officeId: (await makeOffice()).id }], "Outsider");
  accountId = await saveAccount(owner, null, { auction: AUCTION, label: "Money account", officeId, buyerNumber: "", feeTier: "", allowedStates: [], licenceExpiry: "", paymentDeadlineDays: "3", freeStorageDays: "", notes: "", active: true });
  await saveBidder(owner, accountId, { userId: bidder.userId, approvedOn: "2026-01-01", status: "confirmed" });
  for (const p of [client, otherClient]) {
    await setLimits(owner, p.userId, { maxBidPerLot: "9000", maxActiveBids: 50, maxUnpaidPurchases: 50, maxExposure: "900000", allowedAuctions: [AUCTION], allowedStates: ["TX"], bidTypes: ["pre_bid"], autoApproveAmount: "", validUntil: "2099-12-31" });
  }
  const list = await createPriceList(owner, "Money " + Date.now());
  await createPriceListVersion(owner, list, {
    startsOn: "2026-01-01", serviceFeeFixed: "300", serviceFeePercent: "", note: "",
    routes: [{ leg: "us", fromState: "TX", fromYard: "", viaPort: "Houston", toPort: "", cost: "180", price: "250", days: 5 }, { leg: "sea", fromState: "", fromYard: "", viaPort: "Houston", toPort: "Poti", cost: "900", price: "1100", days: 45 }],
    extras: [{ code: "documents", label: "Documents", mode: "always", cost: "10", price: "50" }],
  });
  await assignPriceList(owner, client.userId, list);
  await createFeeTable(owner, { kind: "fee", auction: AUCTION, name: "Buyer fee", startsOn: "2026-01-01", steps: "0;;400" });
  await setManualRate(owner, { day: "2026-01-01", rate: "2.7" });
  for (const [k, v] of Object.entries({ companyLegalName: "შპს ავტო იმპორტი", companyIdNumber: "404123456", companyAddress: "Tbilisi, Rustaveli Ave 1", companyBankDetails: "TBC Bank\nGE00TB0000000000000000", companyVatStatus: "VAT payer", invoiceDueDays: "10" })) {
    await setSetting(owner, k as "companyLegalName", v);
  }
});

describe("a won bid becomes a purchase, an invoice and a report line without retyping", () => {
  it("purchase with a frozen estimate -> invoice lines from the client's price list -> report", async () => {
    const { purchaseId } = await wonCar(client, "2800");
    const p = await getPurchase(accountant, purchaseId);
    expect(p.staff).toBe(true);
    if (!p.staff) return;
    expect(p.purchase).toMatchObject({ amount: "2800.0000", auctionFees: "400.0000", stage: "won", accountLabel: "Money account" });
    // the estimate was frozen at the final price, with our costs
    expect(p.purchase.costs.map((c) => [c.key.split(":")[0], c.estimate])).toEqual(expect.arrayContaining([["bid", "2800.0000"], ["fee", "400.0000"], ["us", "180.0000"], ["sea", "900.0000"]]));

    const invoiceId = await createInvoice(accountant, { purchaseId, language: "en" });
    const inv = await getInvoice(accountant, invoiceId);
    expect(inv.number).toMatch(new RegExp(`^${today().slice(0, 4)}-\\d{4}$`));
    expect(inv.status).toBe("draft");
    expect(inv.buyer.name).toBe("Nino Client");
    // car, buyer fee, US delivery, sea freight, documents, service fee: client prices, not our costs
    expect(inv.lines.map((l) => l.amount)).toEqual(["2800.00", "400.00", "250.00", "1100.00", "50.00", "300.00"]);
    expect(inv.lines[0]!.description).toContain("2021 KIA SOUL");
    expect(inv.total).toBe("4900.0000");
    // the exchange rate used is saved on the invoice, and the due date follows the setting
    expect(inv).toMatchObject({ exchangeRate: "2.700000", exchangeRateDay: "2026-01-01" });
    expect(inv.dueDate).toBe(new Date(Date.parse(today() + "T00:00:00Z") + 10 * 86400000).toISOString().slice(0, 10));

    await sendInvoice(accountant, invoiceId);
    await setRealCost(accountant, purchaseId, { key: "us", label: "US delivery", amount: "200", currency: "USD", note: "" });
    await setRealCost(accountant, purchaseId, { key: "sea", label: "Sea freight", amount: "880", currency: "USD", note: "" });
    const r = await report(owner, { group: "person", from: "2020-01-01", to: "2099-12-31" });
    const line = r.rows.find((x) => x.key === client.userId)!;
    expect(line).toMatchObject({ label: "Nino Client", requested: 1, approved: 1, placed: 1, won: 1, winRate: "100.0", spend: "2800.00", unpaid: "3200.00" });
    // invoiced 4,900 - (car 2,800 + real 200 + 880) = 1,020
    expect(line.margin).toBe("1020.00");
    // real 1,080 against an estimate of 1,080 (180 + 900)
    expect(line.estimateAccuracy).toBe("100.0");
  });
});

describe("invoice numbers", () => {
  const seqs = async () => (await db.select({ seq: invoice.seq }).from(invoice).where(eq(invoice.year, Number(today().slice(0, 4)))).orderBy(invoice.seq)).map((r) => r.seq);

  it("have no gaps after a failed save and after a void", async () => {
    const { purchaseId } = await wonCar(client, "1000");
    const a = await createInvoice(accountant, { purchaseId });
    const before = (await getInvoice(accountant, a)).seq;
    // a save that fails after the number was taken: the number comes back
    await expect(createInvoice(accountant, { purchaseId }, { failAfterNumber: true })).rejects.toThrow("save failed");
    await expect(createInvoice(accountant, { purchaseId }, { failAfterNumber: true })).rejects.toThrow("save failed");
    const b = await createInvoice(accountant, { purchaseId });
    expect((await getInvoice(accountant, b)).seq).toBe(before + 1);
    // a void keeps its number; the next invoice gets the next one
    await sendInvoice(accountant, b);
    await voidInvoice(accountant, b, "Wrong client");
    expect(await getInvoice(accountant, b)).toMatchObject({ status: "void", voidReason: "Wrong client", seq: before + 1 });
    const c = await createInvoice(accountant, { purchaseId });
    expect((await getInvoice(accountant, c)).seq).toBe(before + 2);
    const all = await seqs();
    expect(all).toEqual(Array.from({ length: all.length }, (_, i) => i + 1)); // 1, 2, 3, ... with nothing missing
  });

  it("ten invoices created at the same moment get ten different numbers in a row", async () => {
    const { purchaseId } = await wonCar(client, "1000");
    const start = (await seqs()).length;
    const ids = await Promise.all(Array.from({ length: 10 }, () => createInvoice(accountant, { purchaseId })));
    expect(new Set(ids).size).toBe(10);
    const all = await seqs();
    expect(all.length).toBe(start + 10);
    expect(all).toEqual(Array.from({ length: all.length }, (_, i) => i + 1));
    const [counter] = await db.select().from(invoiceCounter).where(eq(invoiceCounter.year, Number(today().slice(0, 4))));
    expect(counter!.last).toBe(all.length);
  });

  it("an invoice cannot be deleted, not even through the database user the app runs as... it can only be voided", async () => {
    const { purchaseId } = await wonCar(client, "1000");
    const id = await createInvoice(accountant, { purchaseId });
    await sendInvoice(accountant, id);
    await recordPayment(accountant, id, { amount: "1", paidOn: today(), method: "", note: "" });
    // a payment points at it, so the row cannot go
    await expect(db.delete(invoice).where(eq(invoice.id, id))).rejects.toThrow();
    await expect(updateInvoice(accountant, id, { language: "en", issueDate: today(), dueDate: "", notes: "", lines: [{ description: "x", quantity: "1", unitPrice: "1" }] })).rejects.toMatchObject({ code: "invoiceNotDraft" });
  });
});

describe("invoice editing, payments and who sees what", () => {
  it("lines can be edited before sending; amounts round half up to two decimals", async () => {
    expect(lineAmount({ quantity: "3", unitPrice: "0.335" })).toBe("1.01"); // 1.005 -> 1.01
    expect(lineAmount({ quantity: "1", unitPrice: "2.675" })).toBe("2.68");
    const { purchaseId } = await wonCar(client, "1000");
    const id = await createInvoice(accountant, { purchaseId });
    await updateInvoice(accountant, id, { language: "ka", issueDate: today(), dueDate: "", notes: "Thank you", lines: [{ description: "Car", quantity: "1", unitPrice: "1000" }, { description: "Storage", quantity: "3", unitPrice: "0.335" }] });
    const inv = await getInvoice(accountant, id);
    expect(inv.lines.map((l) => l.amount)).toEqual(["1000.00", "1.01"]);
    expect(inv.total).toBe("1001.0100");
    expect(inv.language).toBe("ka");
    await expect(sendInvoice(manager, id)).rejects.toBeInstanceOf(ForbiddenError); // a manager reads, the accountant writes
    await expect(getInvoice(outsider, id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("part payments, balance, proof upload, overpayment refused, overdue list and balance per client", async () => {
    const { purchaseId } = await wonCar(client, "1000");
    const id = await createInvoice(accountant, { purchaseId });
    await updateInvoice(accountant, id, { language: "en", issueDate: today(), dueDate: "", notes: "", lines: [{ description: "Car", quantity: "1", unitPrice: "1000" }] });
    await expect(recordPayment(accountant, id, { amount: "100", paidOn: today(), method: "", note: "" })).rejects.toMatchObject({ code: "invoiceNotSent" });
    await sendInvoice(accountant, id);
    expect((await getInvoice(accountant, id)).state).toBe("open");
    await recordPayment(accountant, id, { amount: "400", paidOn: today(), method: "wire", note: "first part" }, file(PDF, "proof.pdf"));
    let inv = await getInvoice(accountant, id);
    expect(inv).toMatchObject({ paid: "400.00", balance: "600.00", state: "partly" });
    expect(inv.payments[0]!.proofs.length).toBe(1);
    await expect(recordPayment(accountant, id, { amount: "600.01", paidOn: today(), method: "", note: "" })).rejects.toMatchObject({ code: "paymentTooMuch", params: { left: "600.00" } });
    await expect(recordPayment(accountant, id, { amount: "10", paidOn: today(), method: "", note: "" }, file(Buffer.from("MZ this is a program"), "proof.pdf"))).rejects.toMatchObject({ code: "fileType" });
    expect((await getInvoice(accountant, id)).paid).toBe("400.00"); // the refused upload saved nothing

    // overdue: due date in the past
    await db.update(invoice).set({ dueDate: "2026-01-05" }).where(eq(invoice.id, id));
    expect((await listInvoices(accountant, "overdue")).map((x) => x.id)).toContain(id);
    const bal = (await clientBalances(accountant)).find((b) => b.clientId === client.userId)!;
    expect(Number(bal.balance)).toBeGreaterThanOrEqual(600);

    const { paidInFull } = await recordPayment(accountant, id, { amount: "600", paidOn: today(), method: "", note: "" });
    expect(paidInFull).toBe(true);
    inv = await getInvoice(accountant, id);
    expect(inv).toMatchObject({ paid: "1000.00", balance: "0.00", state: "paid" });
    expect((await listInvoices(accountant, "overdue")).map((x) => x.id)).not.toContain(id);
    expect((await db.select().from(notification).where(eq(notification.dedupeKey, `invoice-paid:${id}`))).length).toBe(1);
  });

  it("a client sees their own invoice once it is sent, never a draft, never internal notes or proofs; another client gets 'not found'", async () => {
    const { purchaseId } = await wonCar(client, "1000");
    const id = await createInvoice(accountant, { purchaseId });
    await expect(getInvoice(client, id)).rejects.toBeInstanceOf(NotFoundError); // draft
    expect((await listInvoices(client)).some((x) => x.id === id)).toBe(false);
    await sendInvoice(accountant, id);
    await recordPayment(accountant, id, { amount: "5", paidOn: today(), method: "", note: "INTERNAL-NOTE" }, file(PNG, "p.png"));
    const mine = await getInvoice(client, id);
    expect(mine.canManage).toBe(false);
    expect(JSON.stringify(mine)).not.toContain("INTERNAL-NOTE");
    expect(mine.payments[0]!.proofs).toEqual([]);
    expect((await listInvoices(client)).some((x) => x.id === id)).toBe(true);
    await expect(getInvoice(otherClient, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(recordPayment(client, id, { amount: "1", paidOn: today(), method: "", note: "" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(voidInvoice(client, id, "no thanks")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createInvoice(client, { purchaseId })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(clientBalances(client)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("PDF and Excel", () => {
  it("the Georgian PDF has the Georgian text and embedded fonts", async () => {
    const { purchaseId } = await wonCar(client, "2800");
    const id = await createInvoice(accountant, { purchaseId, language: "ka" });
    await updateInvoice(accountant, id, { language: "ka", issueDate: today(), dueDate: "", notes: "გმადლობთ თანამშრომლობისთვის", lines: [{ description: "ავტომობილი 2021 KIA SOUL", quantity: "1", unitPrice: "2800" }, { description: "საზღვაო გადაზიდვა", quantity: "1", unitPrice: "1100.50" }] });
    await sendInvoice(accountant, id);
    const inv = await getInvoice(accountant, id);
    const pdf = await invoicePdf(inv, null);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    const dir = join(process.cwd(), "var", "test-pdf");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "invoice-ka.pdf");
    writeFileSync(path, pdf);
    const text = execFileSync("pdftotext", ["-layout", path, "-"], { encoding: "utf8" });
    for (const s of [`ინვოისი ${inv.number}`, "შპს ავტო იმპორტი", "404123456", "ავტომობილი 2021 KIA SOUL", "საზღვაო გადაზიდვა", "1 100.50 USD", "სულ", "3 900.50 USD", "საბანკო რეკვიზიტები", "GE00TB0000000000000000", "გმადლობთ თანამშრომლობისთვის", "1 USD = 2.7 GEL"]) {
      expect(text, s).toContain(s);
    }
    const fonts = execFileSync("pdffonts", [path], { encoding: "utf8" });
    expect(fonts).toMatch(/NotoSansGeorgian/);
    // every font is embedded ("emb" column says yes), so it prints the same everywhere
    const rows = fonts.split("\n").slice(2).filter((l) => l.trim());
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (const r of rows) expect(r).toMatch(/\byes\s+(yes|no)\s+(yes|no)\s+\d+\s+\d+\s*$/);
  });

  it("the English PDF and the Excel export carry the same numbers", async () => {
    const { purchaseId } = await wonCar(client, "1000");
    const id = await createInvoice(accountant, { purchaseId, language: "en" });
    const inv = await getInvoice(accountant, id);
    const path = join(process.cwd(), "var", "test-pdf", "invoice-en.pdf");
    writeFileSync(path, await invoicePdf(inv, { legalName: "", idNumber: "", address: "", bankDetails: "", vatStatus: "" }));
    const text = execFileSync("pdftotext", ["-layout", path, "-"], { encoding: "utf8" });
    expect(text).toContain(`Invoice ${inv.number}`);
    expect(text).toContain("DRAFT");
    expect(text).toContain("not set"); // company details missing: shown as not set, not left blank
    const xlsx = await invoiceExcel(inv);
    expect(xlsx.subarray(0, 2).toString()).toBe("PK");
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.buffer.slice(xlsx.byteOffset, xlsx.byteOffset + xlsx.byteLength) as ArrayBuffer);
    const values = wb.worksheets[0]!.getSheetValues().flat().filter((v) => typeof v === "number");
    expect(values).toContain(Number(inv.total));
    const rep = await reportExcel(await report(owner, { group: "month", from: "2020-01-01", to: "2099-12-31" }));
    expect(rep.subarray(0, 2).toString()).toBe("PK");
  });
});

describe("delivery (5.7)", () => {
  it("each stage change stores date, person, note and files; shipping details; the client sees progress without staff notes", async () => {
    const { purchaseId } = await wonCar(client, "1500");
    await setPurchaseStage(accountant, purchaseId, { stage: "paid_to_auction", happenedOn: "2026-12-20", note: "wire sent" }, [file(PDF, "wire.pdf")]);
    await setPurchaseStage(manager, purchaseId, { stage: "picked_up", happenedOn: "2026-12-22", note: "STAFF-ONLY driver late" }, [file(PNG, "gate pass.png"), file(PDF, "bol.pdf")]);
    await setShipping(manager, purchaseId, { containerNumber: "MSKU1234567", shippingLine: "Maersk", trackingLink: "https://example.test/track/MSKU1234567", titleReceived: true });
    const p = await getPurchase(manager, purchaseId);
    expect(p.purchase).toMatchObject({ stage: "picked_up", containerNumber: "MSKU1234567", shippingLine: "Maersk", state: "paid" });
    expect(p.purchase.paidAt).not.toBeNull(); // moving on from "won" marks it paid
    expect(p.purchase.titleReceivedAt).not.toBeNull();
    expect(p.purchase.events.map((e) => [e.stage, e.happenedOn, e.actorName, e.files.length])).toEqual([["paid_to_auction", "2026-12-20", "Accountant", 1], ["picked_up", "2026-12-22", "Manager", 2]]);
    expect((await db.select().from(purchaseEvent).where(eq(purchaseEvent.purchaseId, purchaseId))).length).toBe(2);
    expect((await db.select().from(actionLog).where(and(eq(actionLog.entityId, purchaseId), eq(actionLog.action, "purchase.stage_changed")))).length).toBe(2);

    const mine = await getPurchase(client, purchaseId);
    expect(mine.staff).toBe(false);
    const json = JSON.stringify(mine);
    for (const secret of ["STAFF-ONLY", "Money account", "costs", "auctionFees", "Accountant"]) expect(json, secret).not.toContain(secret);
    expect(mine.purchase).toMatchObject({ stage: "picked_up", containerNumber: "MSKU1234567", trackingLink: "https://example.test/track/MSKU1234567" });
    await expect(getPurchase(otherClient, purchaseId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(setPurchaseStage(client, purchaseId, { stage: "delivered", happenedOn: "2026-12-25", note: "" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setShipping(bidder, purchaseId, { containerNumber: "X", shippingLine: "", trackingLink: "", titleReceived: false })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setShipping(manager, purchaseId, { containerNumber: "", shippingLine: "", trackingLink: "javascript:alert(1)", titleReceived: false })).rejects.toMatchObject({ code: "invalid" });
    expect((await listPurchases(otherClient)).some((x) => x.id === purchaseId)).toBe(false);
    expect((await db.select().from(notification).where(and(eq(notification.userId, client.userId), eq(notification.type, "purchaseStage"), eq(notification.link, `/purchases/${purchaseId}`)))).length).toBe(2);
    // files are staff-only unless marked for the client: auction paperwork can show the buyer number
    expect(mine.purchase.events.flatMap((e) => e.files)).toEqual([]);
    await setPurchaseStage(manager, purchaseId, { stage: "at_warehouse", happenedOn: "2026-12-23", note: "", filesForClient: true }, [file(PNG, "car at warehouse.png")]);
    const after = await getPurchase(client, purchaseId);
    expect(after.purchase.events.flatMap((e) => e.files.map((f) => f.fileName))).toEqual(["car at warehouse.png"]);
    expect((await getPurchase(manager, purchaseId)).purchase.events.flatMap((e) => e.files).length).toBe(4);
  });

  it("real cost next to the estimate, line by line", async () => {
    const { purchaseId } = await wonCar(client, "2000");
    await setRealCost(accountant, purchaseId, { key: "us", label: "US delivery", amount: "210.50", currency: "USD", note: "storage day" });
    await setRealCost(accountant, purchaseId, { key: "us", label: "US delivery", amount: "215", currency: "USD", note: "" }); // corrected
    await setRealCost(accountant, purchaseId, { key: "other:1", label: "Dismantling fee", amount: "40", currency: "USD", note: "" });
    const p = await getPurchase(accountant, purchaseId);
    if (!p.staff) throw new Error("staff expected");
    const by = Object.fromEntries(p.purchase.costs.map((c) => [c.key.split(":")[0] === "fee" ? "fee" : c.key, c]));
    expect(by["us"]).toMatchObject({ estimate: "180.0000", real: "215.0000" });
    expect(by["sea"]).toMatchObject({ estimate: "900.0000", real: null });
    expect(by["other:1"]).toMatchObject({ estimate: null, real: "40.0000", label: "Dismantling fee" });
    await expect(setRealCost(client, purchaseId, { key: "us", label: "x", amount: "1", currency: "USD", note: "" })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("payment alerts: two days before the deadline, on the day, and daily while overdue", async () => {
    const { purchaseId } = await wonCar(client, "1000");
    const count = async () => (await db.select().from(notification).where(and(eq(notification.userId, accountant.userId), eq(notification.link, "/purchases")))).filter((x) => String(x.dedupeKey).includes(purchaseId));
    await db.update(purchase).set({ paymentDeadline: "2027-03-10" }).where(eq(purchase.id, purchaseId));
    await sendPaymentAlerts("2027-03-07"); // three days before: nothing
    expect((await count()).length).toBe(0);
    await sendPaymentAlerts("2027-03-08"); // two days before
    await sendPaymentAlerts("2027-03-08"); // the job runs twice: still one alert
    expect((await count()).map((x) => x.type)).toEqual(["paymentDue"]);
    await sendPaymentAlerts("2027-03-09"); // the day before: nothing new
    expect((await count()).length).toBe(1);
    await sendPaymentAlerts("2027-03-10"); // on the day
    expect((await count()).map((x) => x.type)).toEqual(["paymentDue", "paymentDue"]);
    await sendPaymentAlerts("2027-03-11");
    await sendPaymentAlerts("2027-03-12");
    expect((await count()).filter((x) => x.type === "paymentOverdue").length).toBe(2);
    await markPaid(accountant, purchaseId, true);
    await sendPaymentAlerts("2027-03-13");
    expect((await count()).length).toBe(4);
    await expect(markPaid(client, purchaseId, false)).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("uploaded files", () => {
  it("type is checked from the bytes, not the name; size is limited", () => {
    expect(checkFile(PDF)).toEqual({ contentType: "application/pdf", ext: "pdf" });
    expect(checkFile(PNG)).toEqual({ contentType: "image/png", ext: "png" });
    expect(() => checkFile(Buffer.from("<html><script>alert(1)</script>"))).toThrow();
    expect(() => checkFile(Buffer.from("#!/bin/sh\nrm -rf /"))).toThrow();
    expect(() => checkFile(Buffer.alloc(0))).toThrow();
    expect(() => checkFile(PDF, "image")).toThrow();
    expect(() => checkFile(Buffer.concat([PDF, Buffer.alloc(15 * 1024 * 1024)]))).toThrow();
  });
  it("download links expire after 10 minutes and cannot be forged", async () => {
    const [doc] = await db.select().from(document).limit(1);
    const path = signedPath(doc!.id, 1_800_000_000_000);
    const q = new URL("http://x" + path).searchParams;
    expect(verifySignedPath(doc!.id, q.get("exp"), q.get("sig"), 1_800_000_000_000 + 9 * 60_000)).toBe(true);
    expect(verifySignedPath(doc!.id, q.get("exp"), q.get("sig"), 1_800_000_000_000 + 10 * 60_000 + 1000)).toBe(false);
    expect(verifySignedPath(doc!.id, String(Number(q.get("exp")) + 9999), q.get("sig"), 1_800_000_000_000)).toBe(false);
    expect(verifySignedPath("00000000-0000-4000-8000-000000000000", q.get("exp"), q.get("sig"), 1_800_000_000_000)).toBe(false);
    expect(verifySignedPath(doc!.id, null, null)).toBe(false);
    const listed = await documentsFor("payment", [doc!.ownerId]);
    for (const d of listed) expect(d.url).toMatch(/^\/api\/files\/[0-9a-f-]{36}\?exp=\d+&sig=/);
    // the storage key never leaves the server
    expect(JSON.stringify(listed)).not.toContain(doc!.storageKey);
  });
});

describe("reports (5.9)", () => {
  it("groups by person, office, account, auction and month, and respects the office scope", async () => {
    for (const group of ["person", "office", "account", "auction", "month"] as const) {
      const r = await report(owner, { group, from: "2020-01-01", to: "2099-12-31" });
      expect(r.rows.length).toBeGreaterThan(0);
      expect(r.rows.reduce((s, x) => s + x.requested, 0)).toBe(r.totals.requested);
      expect(r.rows.reduce((s, x) => s + x.won, 0)).toBe(r.totals.won);
    }
    const mine = await report(manager, { group: "office", from: "2020-01-01", to: "2099-12-31" });
    expect(mine.rows.map((x) => x.key)).toEqual([officeId]);
    const none = await report(outsider, { group: "office", from: "2020-01-01", to: "2099-12-31" });
    expect(none.rows).toEqual([]);
    await expect(report(client, { group: "month", from: "2020-01-01", to: "2099-12-31" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(report(bidder, { group: "month", from: "2020-01-01", to: "2099-12-31" })).rejects.toBeInstanceOf(ForbiddenError);
    // a period with nothing in it
    expect((await report(owner, { group: "month", from: "2001-01-01", to: "2001-12-31" })).totals).toMatchObject({ requested: 0, winRate: null, margin: null, estimateAccuracy: null });
  });
});

describe("automatic invoice on a win (settings)", () => {
  afterAll(async () => {
    await setSetting(owner, "autoInvoiceOnWin", false);
    await setSetting(owner, "autoInvoiceSend", false);
    await setSetting(owner, "autoInvoiceInGeorgian", false);
  });

  it("off by default: a win makes no invoice", async () => {
    const { purchaseId } = await wonCar(client, "1600");
    expect((await db.select().from(invoice).where(eq(invoice.purchaseId, purchaseId))).length).toBe(0);
  });

  it("switched on: a win drafts an invoice from the estimate, never doubled; with send it goes out, in the chosen language, logged as automatic", async () => {
    await setSetting(owner, "autoInvoiceOnWin", true);
    const { purchaseId } = await wonCar(client, "1700");
    const [inv] = await db.select().from(invoice).where(eq(invoice.purchaseId, purchaseId));
    expect(inv).toMatchObject({ status: "draft", language: "en", createdBy: null });
    expect((await db.select().from(invoiceLine).where(eq(invoiceLine.invoiceId, inv!.id))).length).toBeGreaterThan(0);
    expect((await listInvoices(client)).some((x) => x.id === inv!.id)).toBe(false); // a draft is not the client's to see
    await autoInvoiceForPurchase(purchaseId); // the win's follow-up, run again
    expect((await db.select().from(invoice).where(eq(invoice.purchaseId, purchaseId))).length).toBe(1); // still one

    await setSetting(owner, "autoInvoiceSend", true);
    await setSetting(owner, "autoInvoiceInGeorgian", true);
    const { purchaseId: p2 } = await wonCar(client, "1800");
    const [inv2] = await db.select().from(invoice).where(eq(invoice.purchaseId, p2));
    expect(inv2).toMatchObject({ status: "sent", language: "ka" });
    expect(inv2!.sentAt).not.toBeNull();
    expect((await listInvoices(client)).some((x) => x.id === inv2!.id)).toBe(true); // sent: the client sees it
    const log = await db.select().from(actionLog).where(eq(actionLog.entityId, inv2!.id));
    expect(log.some((r) => r.action === "invoice.auto_created" && r.actorId === null)).toBe(true);
    expect(log.some((r) => r.action === "invoice.auto_sent")).toBe(true);
  });
});
