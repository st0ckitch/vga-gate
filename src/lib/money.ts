import Decimal from "decimal.js";

// exact decimal arithmetic everywhere; 40 significant digits is far more than money needs
Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export { Decimal };
export type Money = { amount: Decimal; currency: string };

export const D = (v: string | number | Decimal) => new Decimal(v);

/** Half up to two decimals, away from zero for negatives. Use on invoice lines and on screen only. */
export function roundMoney(v: string | number | Decimal): string {
  const d = new Decimal(v);
  return d.abs().toDecimalPlaces(2, Decimal.ROUND_HALF_UP).times(d.isNegative() ? -1 : 1).toFixed(2);
}

/** For numeric(18,4) columns */
export const toDb = (d: Decimal) => d.toFixed(4);

export const sum = (values: (Decimal | null)[]) => values.reduce<Decimal>((a, v) => (v ? a.plus(v) : a), new Decimal(0));
