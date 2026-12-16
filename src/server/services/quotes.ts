import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { dateInZone } from "@/lib/dates";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { D, type Decimal, toDb } from "@/lib/money";
import { type Fuel, fuelFromText, type Steering } from "../costs/customs";
import { type CostContext, type CostLine, type CostResult, fullCost, highestBidFor } from "../costs/engine";
import { db } from "../db/client";
import { AUCTIONS, auctionAccount, clientProfile, lot, priceList, quote, type StoredLine, user } from "../db/schema";
import { type Actor, hasRole, policy } from "../policy";
import { emptyToNull, parse, uuid } from "./common";
import { applicableFeeTables, customsOn, getVersionRows, rateOn, titleRuleFor, today, versionOn } from "./cost-tables";

const text = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max).nullable());
export const costInput = z.object({
  lotId: z.preprocess(emptyToNull, uuid.nullable()),
  bid: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/),
  auction: z.enum(AUCTIONS),
  state: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim().toUpperCase() : null), z.string().regex(/^[A-Z]{2}$/).nullable()),
  yardName: text(100),
  titleType: text(100),
  titleState: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim().toUpperCase() : null), z.string().regex(/^[A-Z]{2}$/).nullable()),
  fuel: z.preprocess(emptyToNull, z.enum(["petrol", "diesel", "hybrid", "electric"]).nullable()),
  engineCc: z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().int().min(0).max(12000).nullable()),
  steering: z.preprocess(emptyToNull, z.enum(["lhd", "rhd", "converted"]).nullable()),
  year: z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().int().min(1900).max(2100).nullable()),
  saleDate: z.preprocess(emptyToNull, z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable()),
  destination: text(80),
  feeTier: z.string().trim().max(60).default(""),
  paymentMethod: z.string().trim().max(60).default(""),
  bidType: z.enum(["", "pre_bid", "live"]).default(""),
  /** staff choose the list, or the client it is for. A client always gets their own */
  priceListId: z.preprocess(emptyToNull, uuid.nullable()),
  clientId: z.preprocess(emptyToNull, uuid.nullable()),
  extras: z.array(z.string().max(40)).max(50).default([]),
});
export type CostInput = z.infer<typeof costInput>;

/** Fills the calculator from a lot. Only what the lot really says: nothing is assumed. */
export async function inputFromLot(lotId: string): Promise<Partial<Record<keyof CostInput, string>> | null> {
  if (!uuid.safeParse(lotId).success) return null;
  const [l] = await db.select().from(lot).where(eq(lot.id, lotId));
  if (!l) return null;
  return {
    lotId: l.id,
    auction: l.auction,
    state: l.state ?? "",
    yardName: l.yardName ?? "",
    titleType: l.titleType ?? "",
    titleState: l.titleState ?? "",
    fuel: fuelFromText(l.fuel) ?? "",
    engineCc: l.engineCc ? String(l.engineCc) : "",
    steering: l.steering ?? "",
    year: l.year ? String(l.year) : "",
    saleDate: l.saleAt ? dateInZone(l.saleAt, l.saleTimeZone ?? "UTC") : "",
  };
}

type Loaded = { ctx: CostContext; priceListVersionId: string | null; customsProfileId: string | null; feeTableIds: string[]; clientId: string | null; destinations: string[]; optionalExtras: { code: string; label: string }[] };

/** Reads every table version that applies today and picks the route. */
export async function loadContext(actor: Actor, v: CostInput): Promise<Loaded> {
  if (!policy.useCalculator(actor)) throw new ForbiddenError();
  const on = today();
  const staff = policy.seeCostAndMargin(actor);

  // which price list: a client is always quoted from their own assigned list
  let priceListId: string | null = null;
  let clientId: string | null = null;
  if (!staff) {
    const [me] = await db.select().from(clientProfile).where(eq(clientProfile.userId, actor.userId));
    if (!me || !hasRole(actor, "client")) throw new ForbiddenError();
    priceListId = me.priceListId;
    clientId = actor.userId;
  } else if (v.clientId) {
    const [c] = await db.select().from(clientProfile).where(eq(clientProfile.userId, v.clientId));
    if (!c || !policy.viewClient(actor, c)) throw new NotFoundError();
    priceListId = c.priceListId;
    clientId = c.userId;
  } else priceListId = v.priceListId;

  const [pl] = priceListId ? await db.select().from(priceList).where(eq(priceList.id, priceListId)) : [];
  const version = pl ? await versionOn(pl.id, on) : null;
  const rows = version ? await getVersionRows(version.id) : { routes: [], extras: [] };

  // route: yard-specific beats state-wide; among US ports that connect to the destination, the lowest total price
  const seaAll = rows.routes.filter((r) => r.leg === "sea");
  const destinations = [...new Set(seaAll.map((r) => r.toPort))].sort();
  const destination = v.destination ?? (destinations.length === 1 ? destinations[0]! : null);
  let best: { us: (typeof rows.routes)[number]; sea: (typeof rows.routes)[number] } | null = null;
  if (v.state && destination) {
    const usState = rows.routes.filter((r) => r.leg === "us" && r.fromState === v.state);
    const yard = (v.yardName ?? "").toUpperCase();
    const exact = usState.filter((r) => r.fromYard !== "" && r.fromYard.toUpperCase() === yard);
    const candidates = exact.length ? exact : usState.filter((r) => r.fromYard === "");
    for (const us of candidates) {
      const sea = seaAll.find((s) => s.viaPort === us.viaPort && s.toPort === destination);
      if (!sea) continue;
      if (!best || D(us.price).plus(sea.price).lt(D(best.us.price).plus(best.sea.price))) best = { us, sea };
    }
  }

  const car = { fuel: v.fuel as Fuel | null, engineCc: v.fuel === "electric" ? (v.engineCc ?? null) : v.engineCc, steering: v.steering as Steering | null, year: v.year };
  const hybridOrElectric = v.fuel === "hybrid" || v.fuel === "electric";
  const extras = rows.extras.filter((e) => e.mode === "always" || (e.mode === "hybrid_electric" && hybridOrElectric) || (e.mode === "optional" && v.extras.includes(e.code)));

  const fees = await applicableFeeTables({ auction: v.auction, feeTier: v.feeTier, paymentMethod: v.paymentMethod, bidType: v.bidType, on });
  const customs = await customsOn("GE", on);
  const rate = await rateOn(on);
  const title = await titleRuleFor(v.titleState ?? v.state, v.titleType, on);
  const label = pl && version ? `${pl.name}, from ${version.startsOn}` : null;

  const ctx: CostContext = {
    currency: pl?.currency ?? "USD",
    feeTables: fees.fees.map((t) => ({ id: t.id, name: t.name, label: `${t.name}, from ${t.startsOn}`, steps: t.steps })),
    feesNotSet: fees.fees.length === 0,
    bidSteps: fees.bidSteps?.steps ?? null,
    route: {
      us: best ? { viaPort: best.us.viaPort, price: best.us.price, cost: best.us.cost, days: best.us.days } : null,
      sea: best ? { toPort: best.sea.toPort, price: best.sea.price, cost: best.sea.cost, days: best.sea.days } : null,
    },
    extras: extras.map((e) => ({ code: e.code, label: e.label, price: e.price, cost: e.cost })),
    service: version ? { fixed: version.serviceFeeFixed, percent: version.serviceFeePercent } : null,
    priceListLabel: label,
    title,
    customs: customs ? { rules: customs.rules, currency: customs.currency, label: `${customs.name} customs, from ${customs.startsOn}`, confirmed: !!customs.confirmedAt } : null,
    rate: rate ? { value: rate.rate, day: rate.day, source: rate.source } : null,
    car,
    saleDate: v.saleDate,
    today: on,
  };
  return {
    ctx,
    priceListVersionId: version?.id ?? null,
    customsProfileId: customs?.id ?? null,
    feeTableIds: [...fees.fees.map((t) => t.id), ...(fees.bidSteps ? [fees.bidSteps.id] : [])],
    clientId,
    destinations,
    optionalExtras: rows.extras.filter((e) => e.mode === "optional").map((e) => ({ code: e.code, label: e.label })),
  };
}

/** What a breakdown looks like once it leaves the server. */
export type LineView = { key: string; label: string; amount: string | null; currency: string; source: string | null; detail?: string; cost?: string | null };
export type CostView = {
  lines: LineView[];
  currency: string;
  total: string;
  incomplete: boolean;
  warnings: string[];
  deliveryDays: number | null;
  arrivalDate: string | null;
  clearanceYear: number;
  exciseIfSaleYear: string | null;
  rate: { value: string; day: string; source: string } | null;
  title: CostContext["title"];
  customsConfirmed: boolean | null;
  /** staff only: these keys do not exist in what a client receives */
  totalCost?: string | null;
  margin?: string | null;
};

const str = (d: Decimal | null) => (d === null ? null : d.toFixed(4));

/**
 * Builds the view from an allow-list. For a client, `cost`, `totalCost` and `margin` are never added,
 * so they cannot leak through a screen or an API response.
 */
export function toView(ctx: CostContext, r: CostResult, staff: boolean): CostView {
  const line = (l: CostLine): LineView => {
    const base: LineView = { key: l.key, label: l.label, amount: str(l.amount), currency: l.currency, source: l.source, detail: l.detail };
    return staff ? { ...base, cost: str(l.cost) } : base;
  };
  const view: CostView = {
    lines: r.lines.map(line),
    currency: ctx.currency,
    total: r.total.toFixed(4),
    incomplete: r.incomplete,
    warnings: r.warnings,
    deliveryDays: r.deliveryDays,
    arrivalDate: r.arrival?.date ?? null,
    clearanceYear: r.clearanceYear,
    exciseIfSaleYear: str(r.exciseIfSaleYear),
    rate: ctx.rate,
    title: ctx.title,
    customsConfirmed: ctx.customs ? ctx.customs.confirmed : null,
  };
  if (staff) {
    view.totalCost = str(r.totalCost);
    view.margin = r.totalCost ? r.total.minus(r.totalCost).toFixed(4) : null;
  }
  return view;
}

export async function calculate(actor: Actor, input: unknown) {
  const v = parse(costInput, input);
  const loaded = await loadContext(actor, v);
  const result = fullCost(loaded.ctx, D(v.bid));
  return { input: v, loaded, result, view: toView(loaded.ctx, result, policy.seeCostAndMargin(actor)) };
}

const budgetInput = z.object({ target: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/), bidStep: z.preprocess(emptyToNull, z.string().regex(/^\d{1,6}(\.\d{1,2})?$/).nullable()) });

/** 7.5 highest bid for a budget, with the same tables as the full cost. */
export async function highestBidForBudget(actor: Actor, input: unknown, budget: unknown) {
  const v = parse(costInput, { ...(input as object), bid: "0" });
  const b = parse(budgetInput, budget);
  if (b.bidStep && D(b.bidStep).lte(0)) throw new AppError("invalid", { field: "bidStep" });
  const loaded = await loadContext(actor, v);
  const found = highestBidFor(loaded.ctx, D(b.target), b.bidStep ? D(b.bidStep) : null);
  if (!found) return null;
  return { bid: found.bid.toFixed(2), step: found.step.toString(), stepNotSet: found.stepNotSet, view: toView(loaded.ctx, found.result, policy.seeCostAndMargin(actor)) };
}

/** Freezes a calculation. The stored lines are never recalculated, whatever happens to the tables later. */
export async function saveQuote(actor: Actor, input: unknown) {
  const { input: v, loaded, result } = await calculate(actor, input);
  const lines: StoredLine[] = result.lines.map((l) => ({ key: l.key, label: l.label, amount: str(l.amount), currency: l.currency, cost: str(l.cost), source: l.source, detail: l.detail }));
  const [q] = await db
    .insert(quote)
    .values({
      lotId: v.lotId,
      clientId: loaded.clientId,
      createdBy: actor.userId,
      bid: v.bid,
      inputs: { ...v, extras: v.extras, deliveryDays: result.deliveryDays, arrivalDate: result.arrival?.date ?? null, clearanceYear: result.clearanceYear, currency: loaded.ctx.currency, title: loaded.ctx.title.exportable, titleKnown: loaded.ctx.title.known, customsConfirmed: loaded.ctx.customs?.confirmed ?? null },
      lines,
      total: toDb(result.total),
      totalCost: result.totalCost ? toDb(result.totalCost) : null,
      incomplete: result.incomplete,
      warnings: result.warnings,
      priceListVersionId: loaded.priceListVersionId,
      customsProfileId: loaded.customsProfileId,
      feeTableIds: loaded.feeTableIds,
      exchangeRate: loaded.ctx.rate?.value ?? null,
      exchangeRateDay: loaded.ctx.rate?.day ?? null,
    })
    .returning({ id: quote.id });
  return q!.id;
}

export type QuoteView = {
  id: string;
  lotId: string | null;
  clientId: string | null;
  bid: string;
  createdAt: Date;
  createdByName: string;
  currency: string;
  lines: LineView[];
  total: string;
  incomplete: boolean;
  warnings: string[];
  exchangeRate: string | null;
  exchangeRateDay: string | null;
  inputs: Record<string, unknown>;
  totalCost?: string | null;
  margin?: string | null;
};

export async function getQuote(actor: Actor, id: string): Promise<QuoteView> {
  if (!uuid.safeParse(id).success) throw new NotFoundError();
  const [row] = await db
    .select({ q: quote, createdByName: user.name, clientOfficeId: clientProfile.officeId })
    .from(quote)
    .innerJoin(user, eq(user.id, quote.createdBy))
    .leftJoin(clientProfile, eq(clientProfile.userId, quote.clientId))
    .where(eq(quote.id, id));
  if (!row || !policy.viewQuote(actor, { createdBy: row.q.createdBy, clientId: row.q.clientId, clientOfficeId: row.clientOfficeId })) throw new NotFoundError();
  const staff = policy.seeCostAndMargin(actor);
  const q = row.q;
  const view: QuoteView = {
    id: q.id,
    lotId: q.lotId,
    clientId: q.clientId,
    bid: q.bid,
    createdAt: q.createdAt,
    createdByName: staff || q.createdBy === actor.userId ? row.createdByName : "",
    currency: String(q.inputs.currency ?? "USD"),
    lines: q.lines.map((l) => {
      const base: LineView = { key: l.key, label: l.label, amount: l.amount, currency: l.currency, source: l.source, detail: l.detail };
      return staff ? { ...base, cost: l.cost } : base;
    }),
    total: q.total,
    incomplete: q.incomplete,
    warnings: q.warnings,
    exchangeRate: q.exchangeRate,
    exchangeRateDay: q.exchangeRateDay,
    // a client gets the facts about the car and the result, not which price list, fee tier or payment method was used
    inputs: staff ? q.inputs : Object.fromEntries(Object.entries(q.inputs).filter(([k]) => ["bid", "auction", "state", "fuel", "engineCc", "steering", "year", "saleDate", "destination", "deliveryDays", "arrivalDate", "clearanceYear", "currency"].includes(k))),
  };
  if (staff) {
    view.totalCost = q.totalCost;
    view.margin = q.totalCost ? D(q.total).minus(q.totalCost).toFixed(4) : null;
  }
  return view;
}

export async function listQuotesForLot(actor: Actor, lotId: string) {
  const rows = await db
    .select({ id: quote.id, bid: quote.bid, total: quote.total, incomplete: quote.incomplete, createdAt: quote.createdAt, createdBy: quote.createdBy, clientId: quote.clientId, clientOfficeId: clientProfile.officeId })
    .from(quote)
    .leftJoin(clientProfile, eq(clientProfile.userId, quote.clientId))
    .where(eq(quote.lotId, lotId))
    .orderBy(desc(quote.createdAt))
    .limit(50);
  return rows.filter((r) => policy.viewQuote(actor, r)).map(({ id, bid, total, incomplete, createdAt }) => ({ id, bid, total, incomplete, createdAt }));
}

/** Fee tier of an auction account, for the calculator's default. */
export async function accountTiers(actor: Actor) {
  if (!policy.seeCostAndMargin(actor)) return [];
  const rows = await db.selectDistinct({ auction: auctionAccount.auction, feeTier: auctionAccount.feeTier }).from(auctionAccount).where(eq(auctionAccount.active, true));
  return rows.filter((r) => r.feeTier);
}
