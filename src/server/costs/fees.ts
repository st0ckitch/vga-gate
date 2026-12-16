import { D, type Decimal } from "@/lib/money";

/** One step of a fee table: applies when from <= amount < to. `to` null means "and above". */
export type Step = { from: string; to: string | null; fixed: string | null; percent: string | null };

/** null when no step covers the amount: the caller shows "not set". */
export function feeFor(steps: Step[], amount: Decimal): Decimal | null {
  for (const s of steps) {
    if (amount.gte(s.from) && (s.to === null || amount.lt(s.to))) {
      return D(s.fixed ?? 0).plus(s.percent ? amount.times(s.percent).div(100) : 0);
    }
  }
  return null;
}

/** Returns a message when the table is unusable, or null when it is fine. */
export function validateSteps(input: Step[]): string | null {
  if (input.length === 0) return "a table needs at least one step";
  const steps = [...input].sort((a, b) => D(a.from).cmp(b.from));
  if (!D(steps[0]!.from).isZero()) return "the first step must start at 0";
  for (const [i, s] of steps.entries()) {
    if (s.fixed === null && s.percent === null) return `step ${i + 1} needs an amount: fixed, percentage, or both`;
    if (D(s.fixed ?? 0).isNegative() || D(s.percent ?? 0).isNegative()) return `step ${i + 1} has a negative amount`;
    if (s.to !== null && D(s.to).lte(s.from)) return `step ${i + 1} is empty: "to" must be above "from"`;
    const next = steps[i + 1];
    if (!next) break;
    if (s.to === null) return `step ${i + 1} is open-ended but is not the last one`;
    const c = D(next.from).cmp(s.to);
    if (c > 0) return `gap between ${s.to} and ${next.from}`;
    if (c < 0) return `overlap: step ${i + 2} starts at ${next.from}, before step ${i + 1} ends at ${s.to}`;
  }
  return null;
}

export const stepBreakpoints = (steps: Step[]) => steps.flatMap((s) => (s.to === null ? [s.from] : [s.from, s.to]));
