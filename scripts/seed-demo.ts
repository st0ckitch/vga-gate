/**
 * Made-up data for a TEST system: people, prices, lots, bids, purchases and invoices, all marked DEMO.
 * Runs once (the office "DEMO office" marks it as done) and only when SEED_DEMO_PASSWORD is set.
 * It goes through the same services as the screens, so limits, costs and the action log behave as in real use.
 * Prices and fees are invented round numbers. The action log cannot be cleaned: start a new database before real use.
 */
import "dotenv/config";

const CARS: [number, string, string, number, string, string][] = [
  [2021, "KIA", "SOUL", 2000, "GAS", "FRONT END"], [2019, "TOYOTA", "CAMRY", 2500, "GAS", "REAR END"], [2020, "HONDA", "CIVIC", 1500, "GAS", "SIDE"],
  [2018, "HYUNDAI", "ELANTRA", 2000, "GAS", "HAIL"], [2022, "TOYOTA", "PRIUS", 1800, "HYBRID", "FRONT END"], [2017, "BMW", "328I", 2000, "GAS", "MINOR DENTS"],
  [2020, "FORD", "ESCAPE", 1500, "GAS", "FRONT END"], [2019, "NISSAN", "ROGUE", 2500, "GAS", "REAR END"], [2021, "MAZDA", "CX-5", 2500, "GAS", "SIDE"],
  [2018, "LEXUS", "RX350", 3500, "GAS", "UNDERCARRIAGE"], [2020, "SUBARU", "FORESTER", 2500, "GAS", "FRONT END"], [2016, "MERCEDES", "C300", 2000, "GAS", "SIDE"],
  [2019, "VOLKSWAGEN", "JETTA", 1400, "GAS", "HAIL"], [2021, "HYUNDAI", "TUCSON", 2000, "GAS", "REAR END"], [2017, "TOYOTA", "RAV4", 2500, "GAS", "FRONT END"],
];

async function main() {
  const password = process.env.SEED_DEMO_PASSWORD ?? "";
  if (password.length < 10) throw new Error("SEED_DEMO_PASSWORD must have at least 10 characters");
  const { and, eq } = await import("drizzle-orm");
  const { db, pool } = await import("../src/server/db/client");
  const s = await import("../src/server/db/schema");
  const { auth } = await import("../src/server/auth/auth");
  const { loadActor } = await import("../src/server/auth/session");
  const { logAction } = await import("../src/server/audit/log");
  const accounts = await import("../src/server/services/accounts");
  const bids = await import("../src/server/services/bids");
  const costs = await import("../src/server/services/cost-tables");
  const invoices = await import("../src/server/services/invoices");
  const { setLimits } = await import("../src/server/services/limits");
  const { saveManualLot } = await import("../src/server/services/lots");
  const purchases = await import("../src/server/services/purchases");
  const { getSettings, setSetting } = await import("../src/server/services/settings");
  const { setWatch } = await import("../src/server/services/watch");

  const [done] = await db.select().from(s.office).where(eq(s.office.name, "DEMO office"));
  if (done) {
    console.log("demo data: already there");
    return pool.end();
  }
  const [ownerRole] = await db.select().from(s.roleAssignment).where(eq(s.roleAssignment.role, "owner")).limit(1);
  if (!ownerRole) throw new Error("create an owner first");
  const owner = (await loadActor(ownerRole.userId))!;
  const officeId = (await db.insert(s.office).values({ name: "DEMO office" }).returning())[0]!.id;

  // ---- people ----
  const hash = await (await auth.$context).password.hash(password);
  const person = async (role: "manager" | "bidder" | "accountant" | "client", key: string, name: string) => {
    const id = await db.transaction(async (tx) => {
      const [u] = await tx.insert(s.user).values({ email: `demo-${key}@example.test`, name, emailVerified: true }).returning({ id: s.user.id });
      await tx.insert(s.account).values({ userId: u!.id, providerId: "credential", accountId: u!.id, password: hash });
      await tx.insert(s.roleAssignment).values({ userId: u!.id, role, officeId });
      if (role === "client") await tx.insert(s.clientProfile).values({ userId: u!.id, officeId });
      await logAction(tx, null, { action: "demo.user_created", entityType: "user", entityId: u!.id, officeId, newValues: { role } });
      return u!.id;
    });
    return (await loadActor(id))!;
  };
  const manager = await person("manager", "manager", "DEMO Manager");
  const bidder = await person("bidder", "bidder", "DEMO Bidder");
  const accountant = await person("accountant", "accountant", "DEMO Accountant");
  const nino = await person("client", "client1", "DEMO Nino");
  const giorgi = await person("client", "client2", "DEMO Giorgi");

  // ---- prices, fees, rate, company: only where the owner has entered nothing yet ----
  const [hasFees] = await db.select().from(s.feeTable).where(and(eq(s.feeTable.auction, "copart_us"), eq(s.feeTable.kind, "fee"))).limit(1);
  if (!hasFees) await costs.createFeeTable(owner, { kind: "fee", auction: "copart_us", name: "DEMO buyer fee", startsOn: "2026-01-01", steps: "0;1000;200\n1000;3000;400\n3000;;600" });
  if (!(await costs.rateOn(costs.today()))) await costs.setManualRate(owner, { day: "2026-01-01", rate: "2.7" });
  const settings = await getSettings();
  const company = { companyLegalName: "DEMO Company LLC", companyIdNumber: "000000000", companyAddress: "1 Demo Street, Tbilisi", companyBankDetails: "DEMO Bank\nGE00DEMO0000000000" } as const;
  for (const [k, v] of Object.entries(company)) if (!settings[k as keyof typeof company]) await setSetting(owner, k as keyof typeof company, v);
  const list = await costs.createPriceList(owner, "DEMO prices");
  await costs.createPriceListVersion(owner, list, {
    startsOn: "2026-01-01", serviceFeeFixed: "300", serviceFeePercent: "", note: "DEMO",
    routes: [
      { leg: "us", fromState: "TX", fromYard: "", viaPort: "Houston", toPort: "", cost: "200", price: "300", days: 5 },
      { leg: "sea", fromState: "", fromYard: "", viaPort: "Houston", toPort: "Poti", cost: "900", price: "1100", days: 45 },
    ],
    extras: [{ code: "documents", label: "DEMO documents", mode: "always", cost: "10", price: "50" }],
  });

  // ---- auction account and limits ----
  const accountId = await accounts.saveAccount(owner, null, { auction: "copart_us", label: "DEMO account", officeId, buyerNumber: "", feeTier: "", allowedStates: [], licenceExpiry: "", paymentDeadlineDays: "3", freeStorageDays: "", notes: "", active: true });
  await accounts.saveBidder(owner, accountId, { userId: bidder.userId, approvedOn: "2026-01-01", status: "confirmed" });
  for (const c of [nino, giorgi]) {
    await costs.assignPriceList(owner, c.userId, list);
    await setLimits(owner, c.userId, { maxBidPerLot: "5000", maxActiveBids: 5, maxUnpaidPurchases: 5, maxExposure: "25000", allowedAuctions: ["copart_us"], allowedStates: ["TX"], bidTypes: ["pre_bid", "live"], autoApproveAmount: "", validUntil: "2099-12-31" });
  }

  // ---- lots: numbers are not real lot numbers, so no link to the auction is made ----
  const lots: string[] = [];
  for (const [i, [year, make, model, engineCc, fuel, primaryDamage]] of CARS.entries()) {
    const id = await saveManualLot(owner, null, {
      auction: "copart_us", lotNumber: `DEMO-${1001 + i}`, vin: `DEMO${String(1001 + i).padStart(13, "0")}`, year, make, model, engineCc, fuel, steering: "lhd", titleType: "DEMO SALVAGE", state: "TX", yardName: "DEMO Houston",
      primaryDamage, odometer: 30000 + i * 4000, saleDate: new Date(Date.now() + (30 + i * 3) * 86400000).toISOString().slice(0, 10), saleTime: "10:00", saleTimeZone: "America/Chicago", notes: "DEMO",
    });
    lots.push(id);
  }
  await setWatch(nino, lots[13]!, true);
  await setWatch(nino, lots[14]!, true);

  // ---- bids at every step ----
  const request = async (c: typeof nino, i: number, maxAmount: string) => {
    const id = await bids.createBidRequest(c, { lotId: lots[i], maxAmount, bidType: "pre_bid" });
    await bids.submitBidRequest(c, id);
    return id;
  };
  const approved = async (c: typeof nino, i: number, max: string) => {
    const id = await request(c, i, max);
    await bids.approveBid(manager, id, { accountId, bidderId: bidder.userId, titleConfirmed: true });
    return id;
  };
  const placed = async (c: typeof nino, i: number, max: string) => {
    const id = await approved(c, i, max);
    await bids.recordPlaced(bidder, id, max);
    return id;
  };
  const won = async (c: typeof nino, i: number, max: string, price: string) => bids.recordWon(bidder, await placed(c, i, max), price);

  await bids.recordLost(bidder, await placed(nino, 0, "1500"));
  await bids.rejectBid(manager, await request(giorgi, 1, "4500"), "DEMO: ask for a lower amount");

  // delivered and paid in full
  const a = await won(nino, 2, "3000", "2800");
  const stages = ["paid_to_auction", "picked_up", "at_warehouse", "loaded", "at_sea", "arrived", "customs_cleared", "delivered"] as const;
  const to = async (id: string, last: (typeof stages)[number]) => {
    for (const stage of stages.slice(0, stages.indexOf(last) + 1)) await purchases.setPurchaseStage(accountant, id, { stage, happenedOn: costs.today(), note: "DEMO" });
  };
  await to(a, "delivered");
  await purchases.setRealCost(accountant, a, { key: "us", label: "DEMO US delivery", amount: "210", currency: "USD", note: "" });
  const bill = async (purchaseId: string, language: "en" | "ka") => {
    const [there] = await db.select({ id: s.invoice.id, status: s.invoice.status }).from(s.invoice).where(eq(s.invoice.purchaseId, purchaseId));
    const id = there?.id ?? (await invoices.createInvoice(accountant, { purchaseId, language }));
    if (there?.status !== "sent") await invoices.sendInvoice(accountant, id);
    return (await db.select().from(s.invoice).where(eq(s.invoice.id, id)))[0]!;
  };
  const inv = await bill(a, "en");
  await invoices.recordPayment(accountant, inv.id, { amount: Number(inv.total).toFixed(2), paidOn: costs.today(), method: "DEMO transfer", note: "" });

  // at sea, partly paid
  const b = await won(giorgi, 3, "2500", "2200");
  await to(b, "at_sea");
  await purchases.setShipping(manager, b, { containerNumber: "DEMO1234567", shippingLine: "DEMO Line", trackingLink: "", titleReceived: true });
  await invoices.recordPayment(accountant, (await bill(b, "ka")).id, { amount: "1000.00", paidOn: costs.today(), method: "DEMO transfer", note: "" });

  // just won, not paid, no invoice yet
  await won(nino, 4, "4800", "4600");
  await placed(giorgi, 5, "2000"); // waiting for a result
  await approved(nino, 6, "1800"); // in the bidder's to-do list
  await request(nino, 7, "1200"); // waiting for a manager
  await request(giorgi, 8, "3500");
  console.log(`demo data: created (${CARS.length} lots, 5 people)`);
  await pool.end();
}

main().catch((e) => {
  console.error("demo data:", e instanceof Error ? e.message : e, JSON.stringify((e as { failures?: unknown }).failures ?? ""));
  process.exit(1);
});
