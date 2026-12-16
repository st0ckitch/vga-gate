import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { db } from "@/server/db/client";
import { customsProfile, customsRule, exchangeRate, extraCharge, feeStep, feeTable, priceList, priceListVersion, quote, routePrice, titleRule } from "@/server/db/schema";
import type { Actor } from "@/server/policy";
import {
  applicableFeeTables, assignPriceList, confirmCustomsProfile, createCustomsVersion, createFeeTable, createPriceList, createPriceListVersion, customsOn,
  ensureStartingCustoms, fetchNbgRate, getVersionRows, parseStepLines, rateOn, saveTitleRule, setManualRate, titleRuleFor, today, versionOn,
} from "@/server/services/cost-tables";
import { exportPriceList, importPriceListWorkbook, readPriceListWorkbook } from "@/server/services/price-list-excel";
import { calculate, getQuote, highestBidForBudget, saveQuote } from "@/server/services/quotes";
import { makeOffice, makeOwner, makeUser } from "../helpers";

let owner: Actor;
let manager: Actor;
let clientA: Actor;
let clientB: Actor;
let listId: string;
const AUCTION = "manheim"; // kept apart from other test files
const on = today();
const past = "2026-01-01";

const version = (startsOn: string, usPrice: string, extra: Partial<Record<string, unknown>> = {}) => ({
  startsOn,
  serviceFeeFixed: "300",
  serviceFeePercent: "",
  note: "",
  routes: [
    { leg: "us", fromState: "TX", fromYard: "", viaPort: "Houston", toPort: "", cost: "180", price: usPrice, days: 5 },
    { leg: "us", fromState: "TX", fromYard: "Dallas", viaPort: "Houston", toPort: "", cost: "200", price: "290", days: 6 },
    { leg: "us", fromState: "TX", fromYard: "", viaPort: "Savannah", toPort: "", cost: "500", price: "650", days: 9 },
    { leg: "sea", fromState: "", fromYard: "", viaPort: "Houston", toPort: "Poti", cost: "900", price: "1100", days: 45 },
    { leg: "sea", fromState: "", fromYard: "", viaPort: "Savannah", toPort: "Poti", cost: "800", price: "950", days: 40 },
    { leg: "sea", fromState: "", fromYard: "", viaPort: "Houston", toPort: "Batumi", cost: "950", price: "1150", days: 47 },
  ],
  extras: [
    { code: "hybrid", label: "Hybrid or electric cargo", mode: "hybrid_electric", cost: "100", price: "150" },
    { code: "documents", label: "Documents", mode: "always", cost: "", price: "50" },
    { code: "forklift", label: "Forklift", mode: "optional", cost: "80", price: "100" },
  ],
  ...extra,
});

const car = { auction: AUCTION, bid: "2000", state: "TX", yardName: "", titleType: "Salvage Certificate", titleState: "TX", fuel: "petrol", engineCc: "2000", steering: "lhd", year: "2021", saleDate: "2026-12-15", destination: "Poti" };

beforeAll(async () => {
  // other test files fill cost tables too: start from the state a new installation has
  for (const t of [quote, routePrice, extraCharge, priceListVersion, priceList, feeStep, feeTable, customsRule, customsProfile, titleRule, exchangeRate]) await db.delete(t);
  await ensureStartingCustoms();
  owner = await makeOwner();
  const office = await makeOffice();
  manager = await makeUser([{ role: "manager", officeId: office.id }]);
  clientA = await makeUser([{ role: "client", officeId: office.id }], "Client A");
  clientB = await makeUser([{ role: "client", officeId: office.id }], "Client B");
  listId = await createPriceList(owner, "Standard " + Date.now());
  await createPriceListVersion(owner, listId, version(past, "250"));
  await assignPriceList(owner, clientA.userId, listId);
  await createFeeTable(owner, { kind: "fee", auction: AUCTION, name: "Buyer fee", startsOn: past, steps: "0;1000;200\n1000;2000;300\n2000;;400" });
  await createFeeTable(owner, { kind: "fee", auction: AUCTION, name: "Gate fee", startsOn: past, steps: "0;;79" });
  await setManualRate(owner, { day: past, rate: "2.7" });
});

describe("full cost (7.1)", () => {
  it("adds bid, auction fees, US delivery, sea freight, extras, customs and service fee, each with its table version", async () => {
    const { view } = await calculate(manager, { ...car, priceListId: listId });
    const by = Object.fromEntries(view.lines.map((l) => [l.label, l]));
    expect(by["Bid"]!.amount).toBe("2000.0000");
    expect(by["Buyer fee"]).toMatchObject({ amount: "400.0000", source: `Buyer fee, from ${past}` });
    expect(by["Gate fee"]!.amount).toBe("79.0000");
    // Houston (250 + 1100) is cheaper than Savannah (650 + 950)
    expect(by["US delivery"]).toMatchObject({ amount: "250.0000", cost: "180.0000", detail: "to Houston" });
    expect(by["Sea freight"]).toMatchObject({ amount: "1100.0000", cost: "900.0000" });
    expect(by["Documents"]!.amount).toBe("50.0000");
    expect(by["Hybrid or electric cargo"]).toBeUndefined();
    expect(by["Forklift"]).toBeUndefined();
    // sale 15 Dec 2026 + 50 days = 3 Feb 2027, so age is 6 in 2027
    expect(view).toMatchObject({ deliveryDays: 50, arrivalDate: "2027-02-03", clearanceYear: 2027 });
    expect(by["Excise"]).toMatchObject({ amount: "3000.0000", currency: "GEL" });
    expect(by["Excise"]!.source).toMatch(/Georgia customs, from 2026-04-02 \(unconfirmed\)/);
    expect(by["Import duty"]!.amount).toBe("130.0000");
    expect(by["Service fee"]!.amount).toBe("300.0000");
    // not set in the starting values
    expect(by["Fixed customs fees"]!.amount).toBeNull();
    expect(by["VAT"]!.amount).toBeNull();
    expect(view.incomplete).toBe(true);
    expect(view.warnings).toEqual(expect.arrayContaining(["customsUnconfirmed", "fixedFeesNotSet", "vatNotSet", "titleAsk"]));
    // known lines: 2000 + 400 + 79 + 250 + 1100 + 50 + 300 + (3000 + 130) / 2.7
    expect(Number(view.total)).toBeCloseTo(4179 + 3130 / 2.7, 3);
    expect(view.totalCost).toBeNull(); // not all costs are known, so no margin is shown
  });

  it("a yard-specific route beats the state-wide one; an optional extra is added when ticked; hybrid cargo is automatic", async () => {
    const { view } = await calculate(manager, { ...car, yardName: "dallas", fuel: "hybrid", extras: ["forklift"], priceListId: listId });
    const by = Object.fromEntries(view.lines.map((l) => [l.label, l.amount]));
    expect(by["US delivery"]).toBe("290.0000");
    expect(by["Forklift"]).toBe("100.0000");
    expect(by["Hybrid or electric cargo"]).toBe("150.0000");
  });

  it("missing tables show as 'not set' and mark the total incomplete: nothing is invented", async () => {
    const { view } = await calculate(manager, { ...car, auction: "other", state: "AK", priceListId: "" });
    const by = Object.fromEntries(view.lines.map((l) => [l.label, l.amount]));
    expect(by["Auction fees"]).toBeNull();
    expect(by["US delivery"]).toBeNull();
    expect(by["Sea freight"]).toBeNull();
    expect(by["Service fee"]).toBeNull();
    expect(view.incomplete).toBe(true);
    expect(view.warnings).toEqual(expect.arrayContaining(["feesNotSet", "routeNotSet", "priceListNotSet", "serviceFeeNotSet", "deliveryDaysNotSet"]));
  });

  it("warns when sale and arrival fall in different years and the rate changes", async () => {
    // a 2020 car: age 6 if cleared in 2026, age 7 in 2027
    const { view } = await calculate(manager, { ...car, year: "2020", priceListId: listId });
    expect(view.warnings).toContain("arrivalCrossesYear");
    expect(view.lines.find((l) => l.key === "excise")!.amount).toBe("9000.0000");
    expect(view.exciseIfSaleYear).toBe("3000.0000");
    // a 2021 car is age 5 or 6 either way: same rate, no warning
    expect((await calculate(manager, { ...car, priceListId: listId })).view.warnings).not.toContain("arrivalCrossesYear");
  });

  it("once the owner sets fixed fees and VAT and confirms, the total is complete and staff see the margin", async () => {
    const id = await createCustomsVersion(owner, {
      startsOn: "2026-06-01", youngMaxAge: 6, youngPerCc: "1.5", oldPerCc: "4.5", hybridPercentOff: "60", hybridMaxAge: 6, rhdFactor: "3", electricRhdFlat: "3000",
      dutyPerCc: "0.05", dutyPerYearPercent: "5", fixedFees: "list", fixedFeeLines: "Declaration;150\nRegistration;50", vat: "exempt", vatPercent: "",
    });
    expect((await customsOn("GE", on))!.confirmedAt).toBeNull();
    await confirmCustomsProfile(owner, id);
    await saveTitleRule(owner, { state: "TX", titleType: "salvage  certificate", exportable: "yes", extraCost: "75", extraDays: "3", note: "", startsOn: past });
    const { view } = await calculate(manager, { ...car, priceListId: listId });
    expect(view.incomplete).toBe(false);
    expect(view.warnings).toEqual([]);
    const by = Object.fromEntries(view.lines.map((l) => [l.label, l.amount]));
    expect([by["Declaration"], by["Registration"], by["VAT"], by["Title handling"]]).toEqual(["150.0000", "50.0000", "0.0000", "75.0000"]);
    expect(view.deliveryDays).toBe(53);
    const usd = 2000 + 400 + 79 + 250 + 1100 + 50 + 75 + 300;
    const gel = 3000 + 130 + 200;
    expect(Number(view.total)).toBeCloseTo(usd + gel / 2.7, 3);
    // cost: US 180, sea 900, documents unknown -> margin cannot be shown
    expect(view.totalCost).toBeNull();
    await createPriceListVersion(owner, listId, version("2026-02-01", "250", { extras: [{ code: "documents", label: "Documents", mode: "always", cost: "10", price: "50" }] }));
    const full = await calculate(manager, { ...car, priceListId: listId });
    // margin = (250-180) + (1100-900) + (50-10) + 300 service
    expect(Number(full.view.margin)).toBeCloseTo(610, 6);
  });

  it("customs rules can only be confirmed and created by the owner", async () => {
    const [p] = await db.select().from(customsProfile).limit(1);
    await expect(confirmCustomsProfile(manager, p!.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createFeeTable(manager, { kind: "fee", auction: AUCTION, name: "X", startsOn: past, steps: "0;;1" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createPriceList(manager, "Nope")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setManualRate(manager, { day: on, rate: "3" })).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("no cost price or margin reaches a client", () => {
  const FORBIDDEN_KEYS = ["cost", "totalCost", "margin"];
  const keysDeep = (v: unknown, out = new Set<string>()): Set<string> => {
    if (Array.isArray(v)) v.forEach((x) => keysDeep(x, out));
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        out.add(k);
        keysDeep(x, out);
      }
    }
    return out;
  };

  it("the calculator result for a client has no cost fields at all, and always uses the client's own price list", async () => {
    const other = await createPriceList(owner, "Expensive " + Date.now());
    await createPriceListVersion(owner, other, version(past, "999"));
    // the client asks for another list and another client: both are ignored
    const { view } = await calculate(clientA, { ...car, priceListId: other, clientId: clientB.userId });
    const keys = keysDeep(view);
    for (const k of FORBIDDEN_KEYS) expect(keys.has(k), k).toBe(false);
    expect(view.lines.find((l) => l.key === "us")!.amount).toBe("250.0000");
    const json = JSON.stringify(view);
    expect(json).not.toContain("180.0000"); // our US delivery cost
    expect(json).not.toContain("900.0000"); // our sea freight cost
    // staff get them
    const staffView = (await calculate(manager, { ...car, priceListId: listId })).view;
    expect(keysDeep(staffView).has("cost")).toBe(true);
  });

  it("a client without a price list gets 'not set', not somebody else's prices", async () => {
    const { view } = await calculate(clientB, car);
    expect(view.lines.find((l) => l.key === "us")!.amount).toBeNull();
    expect(view.warnings).toContain("priceListNotSet");
  });

  it("a saved quote: the client it is for reads it without costs, another client gets 'not found'", async () => {
    const id = await saveQuote(manager, { ...car, clientId: clientA.userId });
    const asStaff = await getQuote(manager, id);
    expect(asStaff.lines.find((l) => l.key === "us")).toMatchObject({ cost: "180.0000" });
    expect(asStaff.margin).not.toBeUndefined();
    const asClient = await getQuote(clientA, id);
    const keys = keysDeep(asClient);
    for (const k of FORBIDDEN_KEYS) expect(keys.has(k), k).toBe(false);
    expect(JSON.stringify(asClient)).not.toContain("180.0000");
    await expect(getQuote(clientB, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getQuote(clientB, "not-an-id")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("the highest-bid result for a client has no cost fields either", async () => {
    const r = await highestBidForBudget(clientA, car, { target: "9000", bidStep: "25" });
    const keys = keysDeep(r);
    for (const k of FORBIDDEN_KEYS) expect(keys.has(k), k).toBe(false);
  });
});

describe("versions", () => {
  it("an old quote does not change when a price list is updated", async () => {
    const id = await saveQuote(manager, { ...car, priceListId: listId });
    const before = await getQuote(manager, id);
    const [raw] = await db.select().from(quote).where(eq(quote.id, id));
    const oldVersion = raw!.priceListVersionId!;
    expect(before.lines.find((l) => l.key === "us")!.amount).toBe("250.0000");

    // prices go up from today
    await createPriceListVersion(owner, listId, version(on, "400", { serviceFeeFixed: "500" }));
    await createFeeTable(owner, { kind: "fee", auction: AUCTION, name: "Buyer fee", startsOn: on, steps: "0;;999" });
    await setManualRate(owner, { day: on, rate: "3.1" });

    const after = await getQuote(manager, id);
    expect(after).toEqual(before);
    const [rawAfter] = await db.select().from(quote).where(eq(quote.id, id));
    expect(rawAfter!.priceListVersionId).toBe(oldVersion);
    expect(rawAfter!.exchangeRate).toBe("2.700000");
    // the old version's rows are untouched
    expect((await getVersionRows(oldVersion)).routes.find((r) => r.leg === "us" && r.fromYard === "")!.price).toBe("250.0000");

    // a new calculation uses the new versions
    const fresh = (await calculate(manager, { ...car, priceListId: listId })).view;
    const by = Object.fromEntries(fresh.lines.map((l) => [l.label, l.amount]));
    expect([by["US delivery"], by["Buyer fee"], by["Service fee"]]).toEqual(["400.0000", "999.0000", "500.0000"]);
    expect(fresh.rate!.value).toBe("3.100000");
    expect((await versionOn(listId, "2026-01-15"))!.startsOn).toBe(past);
  });

  it("a version cannot be saved twice for the same start date, and a future version is not used yet", async () => {
    await expect(createPriceListVersion(owner, listId, version(on, "1"))).rejects.toMatchObject({ code: "versionExists" });
    await createPriceListVersion(owner, listId, version("2099-01-01", "1"));
    expect((await versionOn(listId, on))!.startsOn).toBe(on);
  });

  it("fee tables: the more specific table wins, and bad tables are refused", async () => {
    await createFeeTable(owner, { kind: "fee", auction: "iaai_ca", name: "Buyer fee", startsOn: past, steps: "0;;100" });
    await createFeeTable(owner, { kind: "fee", auction: "iaai_ca", name: "Buyer fee", feeTier: "Gold", paymentMethod: "wire", startsOn: past, steps: "0;;60" });
    await createFeeTable(owner, { kind: "bid_step", auction: "iaai_ca", name: "Bid step", startsOn: past, steps: "0;1000;25\n1000;;50" });
    const general = await applicableFeeTables({ auction: "iaai_ca", feeTier: "", paymentMethod: "", bidType: "", on });
    expect(general.fees.map((f) => f.steps[0]!.fixed)).toEqual(["100.0000"]);
    const gold = await applicableFeeTables({ auction: "iaai_ca", feeTier: "Gold", paymentMethod: "wire", bidType: "live", on });
    expect(gold.fees.map((f) => f.steps[0]!.fixed)).toEqual(["60.0000"]);
    expect(gold.bidSteps!.steps.length).toBe(2);
    await expect(createFeeTable(owner, { kind: "fee", auction: "iaai_ca", name: "Gap", startsOn: past, steps: "0;1000;1\n1500;;2" })).rejects.toMatchObject({ code: "stepsInvalid" });
    await expect(createFeeTable(owner, { kind: "fee", auction: "iaai_ca", name: "Overlap", startsOn: past, steps: "0;1000;1\n900;;2" })).rejects.toMatchObject({ code: "stepsInvalid" });
    await expect(createFeeTable(owner, { kind: "fee", auction: "iaai_ca", name: "Text", startsOn: past, steps: "0;lots;1" })).rejects.toMatchObject({ code: "stepLine" });
    expect(parseStepLines("# comment\n0\t1000\t200\n1000,,300,1.5")).toEqual([
      { from: "0", to: "1000", fixed: "200", percent: null },
      { from: "1000", to: null, fixed: "300", percent: "1.5" },
    ]);
  });
});

describe("highest bid for a budget (7.5) with real tables", () => {
  it("returns a bid on the bid step whose full cost is not above the target", async () => {
    const id = await createPriceList(owner, "Budget " + Date.now());
    await createPriceListVersion(owner, id, version(past, "250", { serviceFeeFixed: "", serviceFeePercent: "5" }));
    await createFeeTable(owner, { kind: "fee", auction: "iaai_us", name: "Buyer fee", startsOn: past, steps: "0;1000;200\n1000;2000;300\n2000;;400" });
    await createFeeTable(owner, { kind: "bid_step", auction: "iaai_us", name: "Bid step", startsOn: past, steps: "0;1000;10\n1000;5000;25\n5000;;100" });
    const input = { ...car, auction: "iaai_us", priceListId: id };
    for (const target of ["4000", "6000", "9000"]) {
      const r = await highestBidForBudget(manager, input, { target, bidStep: "" });
      expect(r).not.toBeNull();
      expect(Number(r!.view.total)).toBeLessThanOrEqual(Number(target));
      expect(Number(r!.bid) % Number(r!.step)).toBe(0);
      expect(r!.stepNotSet).toBe(false);
      const next = await calculate(manager, { ...input, bid: (Number(r!.bid) + Number(r!.step)).toFixed(2) });
      expect(Number(next.view.total)).toBeGreaterThan(Number(target));
    }
    expect(await highestBidForBudget(manager, input, { target: "100", bidStep: "" })).toBeNull();
    // without a bid-step table the result says so
    const noStep = await highestBidForBudget(manager, { ...car, priceListId: listId }, { target: "9000", bidStep: "" });
    expect(noStep!.stepNotSet).toBe(true);
  });
});

describe("title directory", () => {
  it("an unknown combination means 'ask'", async () => {
    expect(await titleRuleFor("ZZ", "Anything", on)).toMatchObject({ known: false, exportable: "ask" });
    expect(await titleRuleFor(null, null, on)).toMatchObject({ known: false, exportable: "ask" });
    await saveTitleRule(owner, { state: "ny", titleType: "Parts Only", exportable: "no", extraCost: "", extraDays: "", note: "cannot be exported", startsOn: past });
    expect(await titleRuleFor("NY", "parts  only", on)).toMatchObject({ known: true, exportable: "no", note: "cannot be exported" });
    const { view } = await calculate(manager, { ...car, titleState: "NY", titleType: "PARTS ONLY", priceListId: listId });
    expect(view.warnings).toContain("titleNotExportable");
  });
});

describe("exchange rate", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("a manual rate beats the bank's for the same day, and the newest day on or before the date is used", async () => {
    await db.insert(exchangeRate).values({ day: "2025-03-01", base: "USD", quote: "GEL", rate: "2.800000", source: "nbg" });
    expect((await rateOn("2025-03-05"))!.rate).toBe("2.800000");
    await db.insert(exchangeRate).values({ day: "2025-03-01", base: "USD", quote: "GEL", rate: "2.850000", source: "manual" });
    expect(await rateOn("2025-03-05")).toMatchObject({ rate: "2.850000", source: "manual" });
    expect(await rateOn("2024-01-01")).toBeNull();
  });
  it("the daily job stores the National Bank rate, and a failure changes nothing", async () => {
    let asked = "";
    vi.stubGlobal("fetch", async (url: string) => {
      asked = url;
      return new Response(JSON.stringify([{ date: "2025-04-10T00:00:00.000Z", currencies: [{ code: "USD", quantity: 1, rate: 2.7512 }] }]), { status: 200 });
    });
    expect(await fetchNbgRate("2025-04-10")).toBe("stored");
    expect(asked).toContain("nbg.gov.ge");
    expect(asked).toContain("currencies=USD&date=2025-04-10");
    expect(await rateOn("2025-04-10")).toMatchObject({ rate: "2.751200", source: "nbg" });
    vi.stubGlobal("fetch", async () => new Response("down", { status: 503 }));
    expect(await fetchNbgRate("2025-04-11")).toBe("failed");
    expect((await rateOn("2025-04-11"))!.day).toBe("2025-04-10");
  });
});

describe("Excel import and export", () => {
  it("the template can be downloaded, and an exported version imports back as a new version with the same numbers", async () => {
    const template = await exportPriceList(owner, null);
    const parsedTemplate = await readPriceListWorkbook(template.buffer.slice(template.byteOffset, template.byteOffset + template.byteLength) as ArrayBuffer);
    expect(parsedTemplate.routes.length).toBeGreaterThan(0);

    const id = await createPriceList(owner, "Excel " + Date.now());
    const v1 = await createPriceListVersion(owner, id, version(past, "250.75"));
    const file = await exportPriceList(owner, v1);
    const v2 = await importPriceListWorkbook(owner, id, file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, "2026-03-01");
    const a = await getVersionRows(v1);
    const b = await getVersionRows(v2);
    const strip = <T extends { id: string; versionId: string }>(rows: T[]) => rows.map(({ id: _i, versionId: _v, ...rest }) => rest);
    expect(strip(b.routes)).toEqual(strip(a.routes));
    expect(strip(b.extras)).toEqual(strip(a.extras));
    expect((await versionOn(id, "2026-03-02"))!.serviceFeeFixed).toBe("300.0000");
    await expect(importPriceListWorkbook(manager, id, file.buffer as ArrayBuffer, "2026-04-01")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(exportPriceList(clientA, v1)).rejects.toBeInstanceOf(NotFoundError);
    await expect(readPriceListWorkbook(new TextEncoder().encode("not a spreadsheet").buffer as ArrayBuffer)).rejects.toMatchObject({ code: "notExcel" });
  });
});
