import { D, type Decimal } from "@/lib/money";

/**
 * Customs rules are DATA (rows of customs_rule), not code. This file only knows how to apply a rule
 * of each kind. The owner changes rates by saving a new profile version with a start date.
 */
export type Fuel = "petrol" | "diesel" | "hybrid" | "electric";
export type Steering = "lhd" | "rhd" | "converted";

export type CustomsRule =
  /** excise per cm³ for an age range (ageTo null = and older) */
  | { kind: "excise_rate"; ageFrom: number; ageTo: number | null; perCc: string }
  /** percentage off the excise */
  | { kind: "excise_discount"; fuel: Fuel[]; steering: Steering[]; ageFrom: number; ageTo: number | null; percent: string }
  /** excise multiplied, for example right-hand drive */
  | { kind: "excise_multiplier"; steering: Steering[]; exceptFuel: Fuel[]; factor: string }
  /** a flat excise that replaces the calculation */
  | { kind: "excise_flat"; fuel: Fuel[]; steering: Steering[]; amount: string }
  | { kind: "duty"; perCc: string; perYearPercent: string; exemptFuel: Fuel[] }
  | { kind: "fixed_fee"; label: string; amount: string }
  /** the owner states that there are no fixed fees (otherwise they are "not set") */
  | { kind: "no_fixed_fees" }
  /** 0 = exempt. Absent = "not set" */
  | { kind: "vat"; percent: string };

/**
 * Starting values from TASK.md 7.3, in force from 2 April 2026. Loaded as UNCONFIRMED.
 * Fixed fees and VAT are deliberately absent: they are "not set" until the owner enters them.
 */
export const GEORGIA_STARTING_RULES: CustomsRule[] = [
  { kind: "excise_rate", ageFrom: 0, ageTo: 6, perCc: "1.50" },
  { kind: "excise_rate", ageFrom: 7, ageTo: null, perCc: "4.50" },
  { kind: "excise_discount", fuel: ["hybrid"], steering: ["lhd"], ageFrom: 0, ageTo: 6, percent: "60" },
  { kind: "excise_multiplier", steering: ["rhd", "converted"], exceptFuel: ["electric"], factor: "3" },
  { kind: "excise_flat", fuel: ["electric"], steering: ["lhd"], amount: "0" },
  { kind: "excise_flat", fuel: ["electric"], steering: ["rhd", "converted"], amount: "3000" },
  { kind: "duty", perCc: "0.05", perYearPercent: "5", exemptFuel: ["electric"] },
];
export const GEORGIA_STARTING_DATE = "2026-04-02";

export type CustomsInput = { fuel: Fuel | null; engineCc: number | null; steering: Steering | null; year: number | null; clearanceYear: number };

export type CustomsResult = {
  /** year of customs declaration minus year of manufacture */
  age: number | null;
  /** null = cannot be worked out from what is known: "not set" */
  excise: Decimal | null;
  duty: Decimal | null;
  fixedFees: Decimal | null;
  fixedFeeLines: { label: string; amount: Decimal }[];
  vatPercent: Decimal | null;
  incomplete: boolean;
  /** which rules were applied, for the breakdown */
  notes: string[];
};

const inAge = (age: number, from: number, to: number | null) => age >= from && (to === null || age <= to);

export function customsFor(rules: CustomsRule[], c: CustomsInput): CustomsResult {
  const notes: string[] = [];
  const age = c.year === null ? null : Math.max(0, c.clearanceYear - c.year);
  let excise: Decimal | null = null;
  let duty: Decimal | null = null;

  if (age !== null && c.fuel !== null && c.steering !== null) {
    const flat = rules.find((r) => r.kind === "excise_flat" && r.fuel.includes(c.fuel!) && r.steering.includes(c.steering!));
    if (flat && flat.kind === "excise_flat") {
      excise = D(flat.amount);
      notes.push(`flat excise ${flat.amount}`);
    } else if (c.engineCc !== null) {
      const rate = rules.find((r) => r.kind === "excise_rate" && inAge(age, r.ageFrom, r.ageTo));
      if (rate && rate.kind === "excise_rate") {
        excise = D(rate.perCc).times(c.engineCc);
        notes.push(`${rate.perCc} per cm³ at age ${age}`);
        for (const r of rules) {
          if (r.kind === "excise_discount" && r.fuel.includes(c.fuel) && r.steering.includes(c.steering) && inAge(age, r.ageFrom, r.ageTo)) {
            excise = excise.times(D(100).minus(r.percent)).div(100);
            notes.push(`${r.percent}% off`);
          }
          if (r.kind === "excise_multiplier" && r.steering.includes(c.steering) && !r.exceptFuel.includes(c.fuel)) {
            excise = excise.times(r.factor);
            notes.push(`× ${r.factor}`);
          }
        }
      }
    }
    const d = rules.find((r) => r.kind === "duty");
    if (d && d.kind === "duty") {
      if (d.exemptFuel.includes(c.fuel)) duty = D(0);
      else if (c.engineCc !== null) {
        const base = D(d.perCc).times(c.engineCc);
        duty = base.plus(base.times(d.perYearPercent).div(100).times(age));
      }
    }
  }

  const feeRules = rules.filter((r) => r.kind === "fixed_fee");
  const fixedFeeLines = feeRules.map((r) => ({ label: r.label, amount: D(r.amount) }));
  const fixedFees = feeRules.length ? fixedFeeLines.reduce((a, f) => a.plus(f.amount), D(0)) : rules.some((r) => r.kind === "no_fixed_fees") ? D(0) : null;
  const vat = rules.find((r) => r.kind === "vat");
  const vatPercent = vat && vat.kind === "vat" ? D(vat.percent) : null;

  return { age, excise, duty, fixedFees, fixedFeeLines, vatPercent, incomplete: excise === null || duty === null || fixedFees === null || vatPercent === null, notes };
}

/** Expected arrival = sale date plus delivery days. The clearance year is the arrival year, not today's year. */
export function arrival(saleDate: string | null, deliveryDays: number | null): { date: string; year: number; saleYear: number; crossesYear: boolean } | null {
  if (!saleDate || deliveryDays === null) return null;
  const sale = new Date(saleDate + "T00:00:00Z");
  if (Number.isNaN(sale.getTime())) return null;
  const at = new Date(sale.getTime() + deliveryDays * 86400000);
  const date = at.toISOString().slice(0, 10);
  return { date, year: at.getUTCFullYear(), saleYear: sale.getUTCFullYear(), crossesYear: at.getUTCFullYear() !== sale.getUTCFullYear() };
}

/** Reads the fuel words used in auction data. Unknown stays unknown. */
export function fuelFromText(raw: string | null): Fuel | null {
  if (!raw) return null;
  const v = raw.toUpperCase();
  if (v.includes("HYBRID")) return "hybrid";
  if (v.includes("ELECTRIC")) return "electric";
  if (v.includes("DIESEL")) return "diesel";
  if (/GAS|PETROL|FLEX|BENZIN/.test(v)) return "petrol";
  return null;
}
