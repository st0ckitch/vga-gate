/** Fields the browser helper may fill in on the form for a new lot, with the shape each must have. Saving checks them again. */
const PATTERNS = {
  vin: /^[A-Z0-9*]{5,17}$/,
  year: /^(19|20)\d{2}$/,
  make: /^[^<>]{1,60}$/,
  model: /^[^<>]{1,60}$/,
  engineCc: /^\d{2,5}$/,
  fuel: /^[^<>]{1,40}$/,
  titleType: /^[^<>]{1,100}$/,
  state: /^[A-Z]{2}$/,
  yardName: /^[^<>]{1,100}$/,
  primaryDamage: /^[^<>]{1,100}$/,
  odometer: /^\d{1,7}$/,
} as const;

export const PREFILL = Object.keys(PATTERNS) as (keyof typeof PATTERNS)[];
const NUMBERS = new Set(["year", "engineCc", "odometer"]);

export function prefill(sp: Record<string, string | string[] | undefined>) {
  const out: Record<string, string | number> = {};
  for (const k of PREFILL) {
    const v = sp[k];
    if (typeof v === "string" && PATTERNS[k].test(v)) out[k] = NUMBERS.has(k) ? Number(v) : v;
  }
  return out;
}
