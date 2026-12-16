import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { D } from "@/lib/money";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { logAction } from "../audit/log";
import { type CustomsRule, GEORGIA_STARTING_DATE, GEORGIA_STARTING_RULES } from "../costs/customs";
import { type Step, validateSteps } from "../costs/fees";
import { db, type DbOrTx } from "../db/client";
import { AUCTIONS, clientProfile, customsProfile, customsRule, exchangeRate, EXPORTABLE, EXTRA_MODES, extraCharge, feeStep, feeTable, priceList, priceListVersion, routePrice, stepOf, titleRule } from "../db/schema";
import { type Actor, policy } from "../policy";
import { emptyToNull, parse, uuid } from "./common";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const amount = z.string().regex(/^\d{1,12}(\.\d{1,4})?$/);
const amountOrNull = z.preprocess(emptyToNull, amount.nullable());
export const today = () => new Date().toISOString().slice(0, 10);
const owner = (a: Actor) => {
  if (!policy.manageCostTables(a)) throw new ForbiddenError();
};
const staff = (a: Actor) => {
  if (!policy.seeCostTables(a)) throw new ForbiddenError();
};

// ---------------------------------------------------------------------------
// fee tables and bid steps
// ---------------------------------------------------------------------------

/**
 * Steps typed one per line: from, to, fixed, percent (separated by ; , or tab). "to" empty = and above.
 * For a bid-step table "fixed" is the step.
 */
export function parseStepLines(text: string): Step[] {
  const steps: Step[] = [];
  for (const [i, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const parts = line.split(/[;\t]|,(?=\s*\d|\s*$|\s*,)/).map((p) => p.trim().replace(/[$\s]/g, ""));
    const [from, to = "", fixed = "", percent = ""] = parts;
    const num = (v: string) => (v === "" ? null : v);
    for (const v of [from, to, fixed, percent]) if (v && !/^\d{1,12}(\.\d{1,4})?$/.test(v)) throw new AppError("stepLine", { line: i + 1 });
    if (!from) throw new AppError("stepLine", { line: i + 1 });
    steps.push({ from: from!, to: num(to), fixed: num(fixed), percent: num(percent) });
  }
  return steps;
}

const feeTableInput = z.object({
  kind: z.enum(["fee", "bid_step"]),
  auction: z.enum(AUCTIONS),
  name: z.string().trim().min(1).max(80),
  feeTier: z.string().trim().max(60).default(""),
  paymentMethod: z.string().trim().max(60).default(""),
  bidType: z.enum(["", "pre_bid", "live"]).default(""),
  startsOn: day,
  steps: z.string(),
});

export async function createFeeTable(actor: Actor, input: unknown) {
  owner(actor);
  const v = parse(feeTableInput, input);
  const steps = parseStepLines(v.steps);
  const problem = validateSteps(steps);
  if (problem) throw new AppError("stepsInvalid", { problem });
  if (v.kind === "bid_step" && steps.some((s) => !s.fixed || D(s.fixed).lte(0) || s.percent)) throw new AppError("stepsInvalid", { problem: "a bid step must be a fixed amount above 0" });
  const { steps: _s, ...head } = v;
  void _s;
  return db.transaction(async (tx) => {
    const [dupe] = await tx
      .select({ id: feeTable.id })
      .from(feeTable)
      .where(and(eq(feeTable.kind, v.kind), eq(feeTable.auction, v.auction), eq(feeTable.name, v.name), eq(feeTable.feeTier, v.feeTier), eq(feeTable.paymentMethod, v.paymentMethod), eq(feeTable.bidType, v.bidType), eq(feeTable.startsOn, v.startsOn)));
    if (dupe) throw new AppError("versionExists");
    const [t] = await tx.insert(feeTable).values({ ...head, createdBy: actor.userId }).returning({ id: feeTable.id });
    await tx.insert(feeStep).values(steps.map((s) => ({ tableId: t!.id, fromAmount: s.from, toAmount: s.to, fixedAmount: s.fixed, percent: s.percent })));
    await logAction(tx, actor, { action: "fee_table.created", entityType: "fee_table", entityId: t!.id, newValues: { ...head, steps } });
    return t!.id;
  });
}

export async function listFeeTables(actor: Actor) {
  staff(actor);
  const tables = await db.select().from(feeTable).orderBy(asc(feeTable.auction), asc(feeTable.kind), asc(feeTable.name), desc(feeTable.startsOn));
  const steps = tables.length ? await db.select().from(feeStep).where(inArray(feeStep.tableId, tables.map((t) => t.id))).orderBy(asc(feeStep.fromAmount)) : [];
  return tables.map((t) => ({ ...t, steps: steps.filter((s) => s.tableId === t.id).map(stepOf) }));
}

export type FeeFilter = { auction: string; feeTier: string; paymentMethod: string; bidType: string; on: string };

/**
 * The fee tables that apply: for each charge name, the newest version on or before the date.
 * A table for a specific tier, payment method or bid type beats a general one of the same name.
 */
export async function applicableFeeTables(f: FeeFilter, tx: DbOrTx = db) {
  const rows = await tx.select().from(feeTable).where(and(eq(feeTable.auction, f.auction), lte(feeTable.startsOn, f.on))).orderBy(desc(feeTable.startsOn));
  const fits = (value: string, wanted: string) => value === "" || value === wanted;
  const matching = rows.filter((t) => fits(t.feeTier, f.feeTier) && fits(t.paymentMethod, f.paymentMethod) && fits(t.bidType, f.bidType));
  const specificity = (t: (typeof rows)[number]) => Number(t.feeTier !== "") + Number(t.paymentMethod !== "") + Number(t.bidType !== "");
  const best = new Map<string, (typeof rows)[number]>();
  for (const t of matching) {
    const key = `${t.kind}:${t.name}`;
    const cur = best.get(key);
    if (!cur || specificity(t) > specificity(cur) || (specificity(t) === specificity(cur) && t.startsOn > cur.startsOn)) best.set(key, t);
  }
  const chosen = [...best.values()];
  const steps = chosen.length ? await tx.select().from(feeStep).where(inArray(feeStep.tableId, chosen.map((t) => t.id))).orderBy(asc(feeStep.fromAmount)) : [];
  const withSteps = chosen.map((t) => ({ ...t, steps: steps.filter((s) => s.tableId === t.id).map(stepOf) }));
  return {
    fees: withSteps.filter((t) => t.kind === "fee").sort((a, b) => a.name.localeCompare(b.name)),
    bidSteps: withSteps.find((t) => t.kind === "bid_step") ?? null,
    anyFeeForAuction: rows.some((t) => t.kind === "fee"),
  };
}

// ---------------------------------------------------------------------------
// price lists
// ---------------------------------------------------------------------------

const routeRow = z.object({
  leg: z.enum(["us", "sea"]),
  fromState: z.string().trim().toUpperCase().max(2).default(""),
  fromYard: z.string().trim().max(100).default(""),
  viaPort: z.string().trim().min(1).max(80),
  toPort: z.string().trim().max(80).default(""),
  cost: amountOrNull,
  price: amount,
  days: z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().int().min(0).max(365).nullable()),
});
const extraRow = z.object({ code: z.string().trim().min(1).max(40).regex(/^[a-z0-9_]+$/), label: z.string().trim().min(1).max(80), mode: z.enum(EXTRA_MODES), cost: amountOrNull, price: amount });
export type RouteRow = z.infer<typeof routeRow>;
export type ExtraRow = z.infer<typeof extraRow>;

export const versionInput = z.object({
  startsOn: day,
  serviceFeeFixed: amountOrNull,
  serviceFeePercent: z.preprocess(emptyToNull, z.string().regex(/^\d{1,3}(\.\d{1,4})?$/).nullable()),
  note: z.preprocess(emptyToNull, z.string().max(500).nullable()),
  routes: z.array(routeRow).max(20000),
  extras: z.array(extraRow).max(200),
});
export type VersionInput = z.infer<typeof versionInput>;

export async function createPriceList(actor: Actor, name: unknown) {
  owner(actor);
  const n = parse(z.string().trim().min(1).max(80), name);
  return db.transaction(async (tx) => {
    const [dupe] = await tx.select({ id: priceList.id }).from(priceList).where(eq(priceList.name, n));
    if (dupe) throw new AppError("duplicate");
    const [p] = await tx.insert(priceList).values({ name: n }).returning({ id: priceList.id });
    await logAction(tx, actor, { action: "price_list.created", entityType: "price_list", entityId: p!.id, newValues: { name: n } });
    return p!.id;
  });
}

export async function listPriceLists(actor: Actor) {
  staff(actor);
  return db
    .select({ id: priceList.id, name: priceList.name, currency: priceList.currency, versions: sql<number>`(select count(*)::int from price_list_version v where v.price_list_id = "price_list"."id")`, latest: sql<string | null>`(select max(starts_on)::text from price_list_version v where v.price_list_id = "price_list"."id")` })
    .from(priceList)
    .orderBy(asc(priceList.name));
}

/** A new version never changes an older one: quotes made earlier keep pointing at theirs. */
export async function createPriceListVersion(actor: Actor, priceListId: string, input: unknown) {
  owner(actor);
  const v = parse(versionInput, input);
  for (const r of v.routes) {
    if (r.leg === "us" && !/^[A-Z]{2}$/.test(r.fromState)) throw new AppError("invalid", { field: "fromState" });
    if (r.leg === "sea" && !r.toPort) throw new AppError("invalid", { field: "toPort" });
  }
  if (new Set(v.extras.map((e) => e.code)).size !== v.extras.length) throw new AppError("invalid", { field: "extras.code" });
  return db.transaction(async (tx) => {
    const [pl] = await tx.select().from(priceList).where(eq(priceList.id, parse(uuid, priceListId)));
    if (!pl) throw new NotFoundError();
    const [dupe] = await tx.select({ id: priceListVersion.id }).from(priceListVersion).where(and(eq(priceListVersion.priceListId, priceListId), eq(priceListVersion.startsOn, v.startsOn)));
    if (dupe) throw new AppError("versionExists");
    const [ver] = await tx
      .insert(priceListVersion)
      .values({ priceListId, startsOn: v.startsOn, serviceFeeFixed: v.serviceFeeFixed, serviceFeePercent: v.serviceFeePercent, note: v.note, createdBy: actor.userId })
      .returning({ id: priceListVersion.id });
    for (let i = 0; i < v.routes.length; i += 1000) await tx.insert(routePrice).values(v.routes.slice(i, i + 1000).map((r) => ({ versionId: ver!.id, ...r })));
    if (v.extras.length) await tx.insert(extraCharge).values(v.extras.map((e) => ({ versionId: ver!.id, ...e })));
    await logAction(tx, actor, {
      action: "price_list.version_created",
      entityType: "price_list_version",
      entityId: ver!.id,
      newValues: { priceList: pl.name, startsOn: v.startsOn, serviceFeeFixed: v.serviceFeeFixed, serviceFeePercent: v.serviceFeePercent, routes: v.routes.length, extras: v.extras.length },
    });
    return ver!.id;
  });
}

export async function getPriceList(actor: Actor, id: string) {
  staff(actor);
  if (!uuid.safeParse(id).success) throw new NotFoundError();
  const [pl] = await db.select().from(priceList).where(eq(priceList.id, id));
  if (!pl) throw new NotFoundError();
  const versions = await db.select().from(priceListVersion).where(eq(priceListVersion.priceListId, id)).orderBy(desc(priceListVersion.startsOn));
  return { ...pl, versions };
}

export async function getVersionRows(versionId: string, tx: DbOrTx = db) {
  const [routes, extras] = await Promise.all([
    tx.select().from(routePrice).where(eq(routePrice.versionId, versionId)).orderBy(asc(routePrice.leg), asc(routePrice.fromState), asc(routePrice.fromYard), asc(routePrice.viaPort)),
    tx.select().from(extraCharge).where(eq(extraCharge.versionId, versionId)).orderBy(asc(extraCharge.code)),
  ]);
  return { routes, extras };
}

/** The version in force on a date: the newest that has started. */
export async function versionOn(priceListId: string, on: string, tx: DbOrTx = db) {
  const [v] = await tx
    .select()
    .from(priceListVersion)
    .where(and(eq(priceListVersion.priceListId, priceListId), lte(priceListVersion.startsOn, on)))
    .orderBy(desc(priceListVersion.startsOn))
    .limit(1);
  return v ?? null;
}

export async function assignPriceList(actor: Actor, clientId: string, priceListId: string | null) {
  owner(actor);
  await db.transaction(async (tx) => {
    const [c] = await tx.select().from(clientProfile).where(eq(clientProfile.userId, parse(uuid, clientId))).for("update");
    if (!c) throw new NotFoundError();
    if (priceListId) {
      const [pl] = await tx.select({ id: priceList.id }).from(priceList).where(eq(priceList.id, parse(uuid, priceListId)));
      if (!pl) throw new AppError("invalid", { field: "priceListId" });
    }
    await tx.update(clientProfile).set({ priceListId }).where(eq(clientProfile.userId, clientId));
    await logAction(tx, actor, { action: "client.price_list_changed", entityType: "client", entityId: clientId, officeId: c.officeId, oldValues: { priceListId: c.priceListId }, newValues: { priceListId } });
  });
}

// ---------------------------------------------------------------------------
// customs
// ---------------------------------------------------------------------------

/** Loads the starting values of TASK.md 7.3 once, as UNCONFIRMED. Called after migrations. */
export async function ensureStartingCustoms(tx: DbOrTx = db) {
  const [existing] = await tx.select({ id: customsProfile.id }).from(customsProfile).where(eq(customsProfile.country, "GE")).limit(1);
  if (existing) return;
  const [p] = await tx.insert(customsProfile).values({ country: "GE", name: "Georgia", currency: "GEL", startsOn: GEORGIA_STARTING_DATE }).returning({ id: customsProfile.id });
  await tx.insert(customsRule).values(GEORGIA_STARTING_RULES.map((rule, position) => ({ profileId: p!.id, position, rule })));
}

export async function customsOn(country: string, on: string, tx: DbOrTx = db) {
  const [p] = await tx.select().from(customsProfile).where(and(eq(customsProfile.country, country), lte(customsProfile.startsOn, on))).orderBy(desc(customsProfile.startsOn)).limit(1);
  if (!p) return null;
  const rules = await tx.select().from(customsRule).where(eq(customsRule.profileId, p.id)).orderBy(asc(customsRule.position));
  return { ...p, rules: rules.map((r) => r.rule) };
}

export async function listCustomsProfiles(actor: Actor) {
  staff(actor);
  const profiles = await db.select().from(customsProfile).orderBy(desc(customsProfile.startsOn));
  const rules = profiles.length ? await db.select().from(customsRule).where(inArray(customsRule.profileId, profiles.map((p) => p.id))).orderBy(asc(customsRule.position)) : [];
  return profiles.map((p) => ({ ...p, rules: rules.filter((r) => r.profileId === p.id).map((r) => r.rule) }));
}

export async function confirmCustomsProfile(actor: Actor, id: string) {
  owner(actor);
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(customsProfile).where(eq(customsProfile.id, parse(uuid, id))).for("update");
    if (!p) throw new NotFoundError();
    if (p.confirmedAt) return;
    await tx.update(customsProfile).set({ confirmedAt: new Date(), confirmedBy: actor.userId }).where(eq(customsProfile.id, id));
    await logAction(tx, actor, { action: "customs.confirmed", entityType: "customs_profile", entityId: id, newValues: { startsOn: p.startsOn } });
  });
}

const rate = z.string().regex(/^\d{1,9}(\.\d{1,4})?$/);
const customsForm = z.object({
  startsOn: day,
  youngMaxAge: z.coerce.number().int().min(0).max(50),
  youngPerCc: rate,
  oldPerCc: rate,
  hybridPercentOff: rate,
  hybridMaxAge: z.coerce.number().int().min(0).max(50),
  rhdFactor: rate,
  electricRhdFlat: rate,
  dutyPerCc: rate,
  dutyPerYearPercent: rate,
  fixedFees: z.enum(["notSet", "none", "list"]),
  fixedFeeLines: z.string().max(2000).default(""),
  vat: z.enum(["notSet", "exempt", "percent"]),
  vatPercent: z.preprocess(emptyToNull, rate.nullable()),
});

/** Builds the rule rows from the owner's form. The new version starts UNCONFIRMED. */
export function rulesFromForm(v: z.infer<typeof customsForm>): CustomsRule[] {
  const rules: CustomsRule[] = [
    { kind: "excise_rate", ageFrom: 0, ageTo: v.youngMaxAge, perCc: v.youngPerCc },
    { kind: "excise_rate", ageFrom: v.youngMaxAge + 1, ageTo: null, perCc: v.oldPerCc },
    { kind: "excise_discount", fuel: ["hybrid"], steering: ["lhd"], ageFrom: 0, ageTo: v.hybridMaxAge, percent: v.hybridPercentOff },
    { kind: "excise_multiplier", steering: ["rhd", "converted"], exceptFuel: ["electric"], factor: v.rhdFactor },
    { kind: "excise_flat", fuel: ["electric"], steering: ["lhd"], amount: "0" },
    { kind: "excise_flat", fuel: ["electric"], steering: ["rhd", "converted"], amount: v.electricRhdFlat },
    { kind: "duty", perCc: v.dutyPerCc, perYearPercent: v.dutyPerYearPercent, exemptFuel: ["electric"] },
  ];
  if (v.fixedFees === "none") rules.push({ kind: "no_fixed_fees" });
  if (v.fixedFees === "list") {
    for (const [i, line] of v.fixedFeeLines.split(/\r?\n/).entries()) {
      if (!line.trim()) continue;
      const m = /^(.+?)[;\t]\s*(\d{1,9}(?:\.\d{1,4})?)\s*$/.exec(line.trim());
      if (!m) throw new AppError("stepLine", { line: i + 1 });
      rules.push({ kind: "fixed_fee", label: m[1]!.trim().slice(0, 80), amount: m[2]! });
    }
    if (!rules.some((r) => r.kind === "fixed_fee")) throw new AppError("invalid", { field: "fixedFeeLines" });
  }
  if (v.vat === "exempt") rules.push({ kind: "vat", percent: "0" });
  if (v.vat === "percent") {
    if (!v.vatPercent) throw new AppError("invalid", { field: "vatPercent" });
    rules.push({ kind: "vat", percent: v.vatPercent });
  }
  return rules;
}

export async function createCustomsVersion(actor: Actor, input: unknown) {
  owner(actor);
  const v = parse(customsForm, input);
  const rules = rulesFromForm(v);
  return db.transaction(async (tx) => {
    const [dupe] = await tx.select({ id: customsProfile.id }).from(customsProfile).where(and(eq(customsProfile.country, "GE"), eq(customsProfile.startsOn, v.startsOn)));
    if (dupe) throw new AppError("versionExists");
    const [p] = await tx.insert(customsProfile).values({ country: "GE", name: "Georgia", currency: "GEL", startsOn: v.startsOn, createdBy: actor.userId }).returning({ id: customsProfile.id });
    await tx.insert(customsRule).values(rules.map((rule, position) => ({ profileId: p!.id, position, rule })));
    await logAction(tx, actor, { action: "customs.version_created", entityType: "customs_profile", entityId: p!.id, newValues: { startsOn: v.startsOn, rules } });
    return p!.id;
  });
}

// ---------------------------------------------------------------------------
// title directory
// ---------------------------------------------------------------------------

export const normTitle = (v: string) => v.trim().toUpperCase().replace(/\s+/g, " ");

const titleInput = z.object({
  state: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
  titleType: z.string().trim().min(1).max(100),
  exportable: z.enum(EXPORTABLE),
  extraCost: amountOrNull,
  extraDays: z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().int().min(0).max(365).nullable()),
  note: z.preprocess(emptyToNull, z.string().max(500).nullable()),
  startsOn: day,
});

export async function saveTitleRule(actor: Actor, input: unknown) {
  owner(actor);
  const v = parse(titleInput, input);
  const values = { ...v, titleType: normTitle(v.titleType), createdBy: actor.userId };
  await db.transaction(async (tx) => {
    await tx
      .insert(titleRule)
      .values(values)
      .onConflictDoUpdate({ target: [titleRule.state, titleRule.titleType, titleRule.startsOn], set: { exportable: v.exportable, extraCost: v.extraCost, extraDays: v.extraDays, note: v.note } });
    await logAction(tx, actor, { action: "title_rule.saved", entityType: "title_rule", entityId: `${v.state}:${values.titleType}`, newValues: values });
  });
}

export async function listTitleRules(actor: Actor) {
  staff(actor);
  return db.select().from(titleRule).orderBy(asc(titleRule.state), asc(titleRule.titleType), desc(titleRule.startsOn));
}

/** An unknown combination means "ask": a manager must confirm it before approving a bid. */
export async function titleRuleFor(state: string | null, titleType: string | null, on: string, tx: DbOrTx = db) {
  const unknown = { known: false as const, exportable: "ask" as const, extraCost: null, extraDays: null, note: null };
  if (!state || !titleType) return unknown;
  const [r] = await tx
    .select()
    .from(titleRule)
    .where(and(eq(titleRule.state, state.toUpperCase()), eq(titleRule.titleType, normTitle(titleType)), lte(titleRule.startsOn, on)))
    .orderBy(desc(titleRule.startsOn))
    .limit(1);
  return r ? { known: true as const, exportable: r.exportable, extraCost: r.extraCost, extraDays: r.extraDays, note: r.note } : unknown;
}

// ---------------------------------------------------------------------------
// exchange rates
// ---------------------------------------------------------------------------

/** GEL per 1 USD on a day: the newest rate on or before it. A manual rate beats the bank's for the same day. */
export async function rateOn(on: string, base = "USD", quoteCur = "GEL", tx: DbOrTx = db) {
  const [r] = await tx
    .select()
    .from(exchangeRate)
    .where(and(eq(exchangeRate.base, base), eq(exchangeRate.quote, quoteCur), lte(exchangeRate.day, on)))
    .orderBy(desc(exchangeRate.day), sql`case when ${exchangeRate.source} = 'manual' then 0 else 1 end`)
    .limit(1);
  return r ?? null;
}

export async function listRates(actor: Actor) {
  staff(actor);
  return db.select().from(exchangeRate).orderBy(desc(exchangeRate.day), asc(exchangeRate.source)).limit(60);
}

const rateInput = z.object({ day, rate: z.string().regex(/^\d{1,6}(\.\d{1,6})?$/).refine((v) => Number(v) > 0) });

export async function setManualRate(actor: Actor, input: unknown) {
  owner(actor);
  const v = parse(rateInput, input);
  await db.transaction(async (tx) => {
    await tx
      .insert(exchangeRate)
      .values({ day: v.day, base: "USD", quote: "GEL", rate: v.rate, source: "manual", createdBy: actor.userId })
      .onConflictDoUpdate({ target: [exchangeRate.day, exchangeRate.base, exchangeRate.quote, exchangeRate.source], set: { rate: v.rate, createdBy: actor.userId } });
    await logAction(tx, actor, { action: "exchange_rate.manual", entityType: "exchange_rate", entityId: v.day, newValues: v });
  });
}

/** National Bank of Georgia, official rate of the day. Daily job. A failure leaves the last rate in place. */
export async function fetchNbgRate(on = today()): Promise<"stored" | "failed"> {
  try {
    const res = await fetch(`https://nbg.gov.ge/gw/api/ct/monetarypolicy/currencies/en/json/?currencies=USD&date=${on}`, { signal: AbortSignal.timeout(10000), headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`NBG answered ${res.status}`);
    const json = (await res.json()) as { date?: string; currencies?: { code?: string; quantity?: number; rate?: number }[] }[];
    const cur = json[0]?.currencies?.find((c) => c.code === "USD");
    if (!cur?.rate || !(cur.rate > 0)) throw new Error("no USD rate in the answer");
    // the bank publishes numbers such as 2.7083 per `quantity` units
    const perUnit = D(String(cur.rate)).div(cur.quantity && cur.quantity > 0 ? cur.quantity : 1);
    const dayOf = /^\d{4}-\d{2}-\d{2}/.exec(json[0]?.date ?? "")?.[0] ?? on;
    await db
      .insert(exchangeRate)
      .values({ day: dayOf, base: "USD", quote: "GEL", rate: perUnit.toFixed(6), source: "nbg" })
      .onConflictDoUpdate({ target: [exchangeRate.day, exchangeRate.base, exchangeRate.quote, exchangeRate.source], set: { rate: perUnit.toFixed(6) } });
    return "stored";
  } catch (e) {
    console.error("exchange rate:", e instanceof Error ? e.message : "failed");
    return "failed";
  }
}
