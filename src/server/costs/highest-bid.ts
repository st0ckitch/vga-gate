import { D, type Decimal } from "@/lib/money";

export type HighestBidInput = {
  target: Decimal;
  /** full cost at a bid, or null where some line is "not set" */
  fullCost: (bid: Decimal) => Decimal | null;
  /** every amount at which a fee or the bid step changes */
  breakpoints: string[];
  /** the auction's bid step at a bid */
  stepFor: (bid: Decimal) => Decimal;
  /** search ceiling */
  max?: Decimal;
};

/**
 * The highest valid bid whose full cost is not above the target.
 *
 * Fees move in steps, so the total jumps and one formula cannot be solved for the bid.
 * Instead every stretch between two breakpoints is checked on its own: inside a stretch the
 * cost only rises with the bid, so the best bid there is found by halving the range.
 * The answer is the best of all stretches, always a multiple of the bid step.
 */
export function highestBid(input: HighestBidInput): { bid: Decimal; fullCost: Decimal } | null {
  const max = input.max ?? D(10_000_000);
  const edges = [...new Set(["0", ...input.breakpoints])].map((b) => D(b)).filter((b) => b.gte(0) && b.lt(max)).sort((a, b) => a.cmp(b));
  let best: { bid: Decimal; fullCost: Decimal } | null = null;

  for (const [i, from] of edges.entries()) {
    const to = edges[i + 1] ?? max; // exclusive
    const step = input.stepFor(from);
    if (step.lte(0)) continue;
    // multiples of the step inside [from, to)
    let lo = from.div(step).ceil();
    let hi = to.div(step).ceil().minus(1);
    if (hi.lt(lo)) continue;
    const costAt = (k: Decimal) => input.fullCost(k.times(step));
    const first = costAt(lo);
    if (first === null || first.gt(input.target)) continue;
    // largest k in [lo, hi] with cost <= target
    while (lo.lt(hi)) {
      const mid = lo.plus(hi).plus(1).div(2).floor();
      const c = costAt(mid);
      if (c !== null && c.lte(input.target)) lo = mid;
      else hi = mid.minus(1);
    }
    const bid = lo.times(step);
    const cost = input.fullCost(bid);
    if (cost !== null && cost.lte(input.target) && (best === null || bid.gt(best.bid))) best = { bid, fullCost: cost };
  }
  return best;
}
