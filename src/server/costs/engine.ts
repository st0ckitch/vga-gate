import { D, type Decimal, sum } from "@/lib/money";
import { arrival, customsFor, type CustomsRule, type Fuel, type Steering } from "./customs";
import { feeFor, type Step, stepBreakpoints } from "./fees";
import { highestBid } from "./highest-bid";

/**
 * Full cost of a car at a bid (TASK.md 7.1):
 *   bid + auction fees + US delivery + sea freight + extra charges + customs + service fee
 *
 * Pure: everything it needs is passed in, already loaded for the right dates.
 * A line whose value is unknown has amount null ("not set") and makes the total incomplete.
 */
export type CostContext = {
  currency: string; // of the bid and the price list, USD
  feeTables: { id: string; name: string; label: string; steps: Step[] }[];
  /** true when no fee table exists for this auction at all */
  feesNotSet: boolean;
  bidSteps: Step[] | null;
  route: {
    us: { viaPort: string; price: string; cost: string | null; days: number | null } | null;
    sea: { toPort: string; price: string; cost: string | null; days: number | null } | null;
  };
  extras: { code: string; label: string; price: string; cost: string | null }[];
  service: { fixed: string | null; percent: string | null } | null;
  priceListLabel: string | null;
  title: { known: boolean; exportable: "yes" | "no" | "ask"; extraCost: string | null; extraDays: number | null; note: string | null };
  customs: { rules: CustomsRule[]; currency: string; label: string; confirmed: boolean } | null;
  /** units of customs currency per 1 unit of `currency` */
  rate: { value: string; day: string; source: string } | null;
  car: { fuel: Fuel | null; engineCc: number | null; steering: Steering | null; year: number | null };
  saleDate: string | null;
  today: string;
};

export type CostLine = {
  key: string;
  label: string;
  amount: Decimal | null;
  currency: string;
  /** what we pay. null = unknown */
  cost: Decimal | null;
  source: string | null;
  detail?: string;
};

export type Warning =
  | "feesNotSet" | "feeStepMissing" | "routeNotSet" | "serviceFeeNotSet" | "priceListNotSet" | "customsNotSet" | "customsUnconfirmed" | "rateNotSet"
  | "deliveryDaysNotSet" | "arrivalCrossesYear" | "titleAsk" | "titleNotExportable" | "carDataMissing" | "bidStepNotSet" | "fixedFeesNotSet" | "vatNotSet";

export type CostResult = {
  lines: CostLine[];
  /** sum of the lines that are set, in `currency` */
  total: Decimal;
  /** what we pay, when every cost is known */
  totalCost: Decimal | null;
  incomplete: boolean;
  warnings: Warning[];
  deliveryDays: number | null;
  arrival: ReturnType<typeof arrival>;
  clearanceYear: number;
  /** excise if the car were cleared in the sale year, for the "rate changes on 1 January" warning */
  exciseIfSaleYear: Decimal | null;
};

export function fullCost(ctx: CostContext, bid: Decimal): CostResult {
  const lines: CostLine[] = [];
  const warnings = new Set<Warning>();
  const cur = ctx.currency;
  lines.push({ key: "bid", label: "Bid", amount: bid, currency: cur, cost: bid, source: null });

  // ---- auction fees ----
  if (ctx.feesNotSet) {
    lines.push({ key: "fee", label: "Auction fees", amount: null, currency: cur, cost: null, source: null });
    warnings.add("feesNotSet");
  }
  for (const t of ctx.feeTables) {
    const fee = feeFor(t.steps, bid);
    if (fee === null) warnings.add("feeStepMissing");
    lines.push({ key: `fee:${t.id}`, label: t.name, amount: fee, currency: cur, cost: fee, source: t.label });
  }

  // ---- delivery ----
  const { us, sea } = ctx.route;
  if (!ctx.priceListLabel) warnings.add("priceListNotSet");
  if (!us || !sea) warnings.add("routeNotSet");
  lines.push({ key: "us", label: "US delivery", amount: us ? D(us.price) : null, currency: cur, cost: us?.cost ? D(us.cost) : null, source: ctx.priceListLabel, detail: us ? `to ${us.viaPort}` : undefined });
  lines.push({ key: "sea", label: "Sea freight", amount: sea ? D(sea.price) : null, currency: cur, cost: sea?.cost ? D(sea.cost) : null, source: ctx.priceListLabel, detail: sea && us ? `${us.viaPort} to ${sea.toPort}` : undefined });

  // ---- extra charges ----
  for (const e of ctx.extras) lines.push({ key: `extra:${e.code}`, label: e.label, amount: D(e.price), currency: cur, cost: e.cost ? D(e.cost) : null, source: ctx.priceListLabel });
  if (ctx.title.extraCost && D(ctx.title.extraCost).gt(0)) {
    lines.push({ key: "title", label: "Title handling", amount: D(ctx.title.extraCost), currency: cur, cost: D(ctx.title.extraCost), source: "Title directory" });
  }
  if (!ctx.title.known || ctx.title.exportable === "ask") warnings.add("titleAsk");
  if (ctx.title.exportable === "no") warnings.add("titleNotExportable");

  // ---- arrival year ----
  const deliveryDays = us?.days != null && sea?.days != null ? us.days + sea.days + (ctx.title.extraDays ?? 0) : null;
  const arr = arrival(ctx.saleDate, deliveryDays);
  if (!arr) warnings.add("deliveryDaysNotSet");
  const saleYear = ctx.saleDate ? Number(ctx.saleDate.slice(0, 4)) : Number(ctx.today.slice(0, 4));
  const clearanceYear = arr?.year ?? saleYear;

  // ---- customs ----
  let exciseIfSaleYear: Decimal | null = null;
  if (!ctx.customs) {
    lines.push({ key: "customs", label: "Customs", amount: null, currency: cur, cost: null, source: null });
    warnings.add("customsNotSet");
  } else {
    const cc = ctx.customs.currency;
    const src = ctx.customs.label + (ctx.customs.confirmed ? "" : " (unconfirmed)");
    if (!ctx.customs.confirmed) warnings.add("customsUnconfirmed");
    const c = customsFor(ctx.customs.rules, { ...ctx.car, clearanceYear });
    if (c.excise === null || c.duty === null) warnings.add("carDataMissing");
    if (c.fixedFees === null) warnings.add("fixedFeesNotSet");
    if (c.vatPercent === null) warnings.add("vatNotSet");
    const detail = c.age === null ? undefined : `age ${c.age} in ${clearanceYear}${c.notes.length ? `: ${c.notes.join(", ")}` : ""}`;
    lines.push({ key: "excise", label: "Excise", amount: c.excise, currency: cc, cost: c.excise, source: src, detail });
    lines.push({ key: "duty", label: "Import duty", amount: c.duty, currency: cc, cost: c.duty, source: src });
    if (c.fixedFeeLines.length) for (const [i, f] of c.fixedFeeLines.entries()) lines.push({ key: `fixed:${i}`, label: f.label, amount: f.amount, currency: cc, cost: f.amount, source: src });
    else lines.push({ key: "fixed", label: "Fixed customs fees", amount: c.fixedFees, currency: cc, cost: c.fixedFees, source: src });

    // VAT base: price of the car with fees and transport, plus duty and excise. Only used once the owner sets a rate.
    let vat: Decimal | null = null;
    if (c.vatPercent !== null) {
      if (c.vatPercent.isZero()) vat = D(0);
      else if (ctx.rate && c.excise !== null && c.duty !== null) {
        const imported = sum(lines.filter((l) => ["bid", "us", "sea"].includes(l.key) || l.key.startsWith("fee")).map((l) => l.amount));
        vat = imported.times(ctx.rate.value).plus(c.excise).plus(c.duty).times(c.vatPercent).div(100);
      }
    }
    lines.push({ key: "vat", label: "VAT", amount: vat, currency: cc, cost: vat, source: src, detail: c.vatPercent && !c.vatPercent.isZero() ? `${c.vatPercent}% of car, fees, transport, duty and excise` : undefined });

    if (arr?.crossesYear) {
      exciseIfSaleYear = customsFor(ctx.customs.rules, { ...ctx.car, clearanceYear: arr.saleYear }).excise;
      if (c.excise !== null && exciseIfSaleYear !== null && !c.excise.eq(exciseIfSaleYear)) warnings.add("arrivalCrossesYear");
    }
    if (cc !== cur && !ctx.rate) warnings.add("rateNotSet");
  }

  // ---- service fee ----
  let service: Decimal | null = null;
  if (ctx.service && (ctx.service.fixed !== null || ctx.service.percent !== null)) {
    service = D(ctx.service.fixed ?? 0).plus(ctx.service.percent ? bid.times(ctx.service.percent).div(100) : 0);
  } else warnings.add("serviceFeeNotSet");
  lines.push({ key: "service", label: "Service fee", amount: service, currency: cur, cost: service === null ? null : D(0), source: ctx.priceListLabel });

  // ---- totals, in the bid currency ----
  const convert = (amount: Decimal | null, currency: string): Decimal | null => {
    if (amount === null) return null;
    if (currency === cur) return amount;
    return ctx.rate ? amount.div(ctx.rate.value) : null;
  };
  const converted = lines.map((l) => convert(l.amount, l.currency));
  const total = sum(converted);
  const costs = lines.map((l) => convert(l.cost, l.currency));
  const incomplete = converted.some((v) => v === null) || warnings.has("deliveryDaysNotSet") || warnings.has("feesNotSet");
  const totalCost = incomplete || costs.some((v) => v === null) ? null : sum(costs);

  return { lines, total, totalCost, incomplete, warnings: [...warnings], deliveryDays, arrival: arr, clearanceYear, exciseIfSaleYear };
}

/** 7.5: the highest valid bid whose full cost is not above the target. */
export function highestBidFor(ctx: CostContext, target: Decimal, stepOverride: Decimal | null) {
  const stepFor = (bid: Decimal) => stepOverride ?? (ctx.bidSteps ? (feeFor(ctx.bidSteps, bid) ?? D(1)) : D(1));
  const breakpoints = [...ctx.feeTables.flatMap((t) => stepBreakpoints(t.steps)), ...(ctx.bidSteps && !stepOverride ? stepBreakpoints(ctx.bidSteps) : [])];
  const found = highestBid({
    target,
    // a bid no fee step covers cannot be costed, so the search stops there
    fullCost: (bid) => {
      const r = fullCost(ctx, bid);
      return r.warnings.includes("feeStepMissing") ? null : r.total;
    },
    breakpoints,
    stepFor,
  });
  if (!found) return null;
  return { bid: found.bid, step: stepFor(found.bid), stepNotSet: !stepOverride && !ctx.bidSteps, result: fullCost(ctx, found.bid) };
}
