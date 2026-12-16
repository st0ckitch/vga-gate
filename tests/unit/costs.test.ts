/**
 * Section 7 of TASK.md. These tests were written before the code they test.
 * Every number below comes from that file.
 */
import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import { roundMoney } from "@/lib/money";
import { arrival, customsFor, GEORGIA_STARTING_RULES, type CustomsRule } from "@/server/costs/customs";
import { feeFor, type Step, validateSteps } from "@/server/costs/fees";
import { highestBid } from "@/server/costs/highest-bid";

const D = (v: string | number) => new Decimal(v);
const rules = GEORGIA_STARTING_RULES;

describe("7.3 customs, Georgia", () => {
  const cases: [string, { fuel: "petrol" | "hybrid" | "electric"; cc: number | null; steering: "lhd" | "rhd"; year: number; cleared: number }, number, string, string][] = [
    ["Petrol 2,000 left 2021 cleared 2027", { fuel: "petrol", cc: 2000, steering: "lhd", year: 2021, cleared: 2027 }, 6, "3000", "130"],
    ["Petrol 2,000 left 2020 cleared 2026", { fuel: "petrol", cc: 2000, steering: "lhd", year: 2020, cleared: 2026 }, 6, "3000", "130"],
    ["Petrol 2,000 left 2020 cleared 2027", { fuel: "petrol", cc: 2000, steering: "lhd", year: 2020, cleared: 2027 }, 7, "9000", "135"],
    ["Hybrid 2,500 left 2022 cleared 2027", { fuel: "hybrid", cc: 2500, steering: "lhd", year: 2022, cleared: 2027 }, 5, "1500", "156.25"],
    ["Hybrid 2,500 left 2019 cleared 2027", { fuel: "hybrid", cc: 2500, steering: "lhd", year: 2019, cleared: 2027 }, 8, "11250", "175"],
    ["Petrol 2,000 right 2021 cleared 2027", { fuel: "petrol", cc: 2000, steering: "rhd", year: 2021, cleared: 2027 }, 6, "9000", "130"],
  ];
  for (const [name, c, age, excise, duty] of cases) {
    it(name, () => {
      const r = customsFor(rules, { fuel: c.fuel, engineCc: c.cc, steering: c.steering, year: c.year, clearanceYear: c.cleared });
      expect(r.age).toBe(age);
      expect(r.excise!.toString()).toBe(excise);
      expect(r.duty!.toString()).toBe(duty);
    });
  }
  it("Electric, left-hand: no excise, no duty, any age", () => {
    for (const [year, cleared] of [[2024, 2027], [2012, 2026], [2027, 2027]]) {
      const r = customsFor(rules, { fuel: "electric", engineCc: null, steering: "lhd", year: year!, clearanceYear: cleared! });
      expect([r.excise!.toString(), r.duty!.toString()]).toEqual(["0", "0"]);
    }
  });
  it("Electric, right-hand: flat 3,000, no duty, any age", () => {
    for (const [year, cleared] of [[2024, 2027], [2012, 2026]]) {
      const r = customsFor(rules, { fuel: "electric", engineCc: null, steering: "rhd", year: year!, clearanceYear: cleared! });
      expect([r.excise!.toString(), r.duty!.toString()]).toEqual(["3000", "0"]);
    }
  });
  it("converted steering counts as right-hand", () => {
    const r = customsFor(rules, { fuel: "petrol", engineCc: 2000, steering: "converted", year: 2021, clearanceYear: 2027 });
    expect(r.excise!.toString()).toBe("9000");
  });
  it("a 2020 petrol car cleared in 2027 pays three times the excise of 2026", () => {
    const a = customsFor(rules, { fuel: "petrol", engineCc: 2000, steering: "lhd", year: 2020, clearanceYear: 2026 });
    const b = customsFor(rules, { fuel: "petrol", engineCc: 2000, steering: "lhd", year: 2020, clearanceYear: 2027 });
    expect(b.excise!.div(a.excise!).toString()).toBe("3");
  });
  it("fixed fees and VAT are 'not set' in the starting values, so the result is incomplete", () => {
    const r = customsFor(rules, { fuel: "petrol", engineCc: 2000, steering: "lhd", year: 2021, clearanceYear: 2027 });
    expect(r.fixedFees).toBeNull();
    expect(r.vatPercent).toBeNull();
    expect(r.incomplete).toBe(true);
  });
  it("an unknown engine size or fuel gives 'not set', never a guess", () => {
    const noCc = customsFor(rules, { fuel: "petrol", engineCc: null, steering: "lhd", year: 2021, clearanceYear: 2027 });
    expect([noCc.excise, noCc.duty]).toEqual([null, null]);
    const noFuel = customsFor(rules, { fuel: null, engineCc: 2000, steering: "lhd", year: 2021, clearanceYear: 2027 });
    expect(noFuel.excise).toBeNull();
    const noYear = customsFor(rules, { fuel: "petrol", engineCc: 2000, steering: "lhd", year: null, clearanceYear: 2027 });
    expect(noYear.excise).toBeNull();
  });
  it("rules are data: changing a rate changes the result without touching code", () => {
    const changed: CustomsRule[] = rules.map((r) => (r.kind === "excise_rate" && r.ageFrom === 0 ? { ...r, perCc: "2" } : r));
    const r = customsFor(changed, { fuel: "petrol", engineCc: 2000, steering: "lhd", year: 2021, clearanceYear: 2027 });
    expect(r.excise!.toString()).toBe("4000");
  });
  it("fixed fees and VAT work once the owner sets them", () => {
    const withFees: CustomsRule[] = [...rules, { kind: "fixed_fee", label: "Declaration", amount: "150" }, { kind: "fixed_fee", label: "Registration", amount: "50.5" }, { kind: "vat", percent: "18" }];
    const r = customsFor(withFees, { fuel: "petrol", engineCc: 2000, steering: "lhd", year: 2021, clearanceYear: 2027 });
    expect(r.fixedFees!.toString()).toBe("200.5");
    expect(r.vatPercent!.toString()).toBe("18");
    expect(r.incomplete).toBe(false);
    const none: CustomsRule[] = [...rules, { kind: "no_fixed_fees" }, { kind: "vat", percent: "0" }];
    const z = customsFor(none, { fuel: "petrol", engineCc: 2000, steering: "lhd", year: 2021, clearanceYear: 2027 });
    expect([z.fixedFees!.toString(), z.vatPercent!.toString(), z.incomplete]).toEqual(["0", "0", false]);
  });
});

describe("7.3 expected arrival year", () => {
  it("sale on 15 December 2026 plus 60 delivery days is 13 February 2027, so the clearance year is 2027", () => {
    const a = arrival("2026-12-15", 60);
    expect(a).toEqual({ date: "2027-02-13", year: 2027, saleYear: 2026, crossesYear: true });
  });
  it("stays in the same year when it does", () => {
    expect(arrival("2026-06-01", 60)).toMatchObject({ date: "2026-07-31", year: 2026, crossesYear: false });
  });
  it("without delivery days the arrival is unknown", () => {
    expect(arrival("2026-12-15", null)).toBeNull();
    expect(arrival(null, 60)).toBeNull();
  });
});

describe("7.2 auction fee step tables", () => {
  const s = (from: string, to: string | null, fixed: string | null, percent: string | null = null): Step => ({ from, to, fixed, percent });
  const table = [s("0", "1000", "200"), s("1000", "2000", "300"), s("2000", null, "400")];
  it("picks the step: 'from' is included, 'to' is not", () => {
    expect(feeFor(table, D("999.99"))!.toString()).toBe("200");
    expect(feeFor(table, D(1000))!.toString()).toBe("300");
    expect(feeFor(table, D(1999))!.toString()).toBe("300");
    expect(feeFor(table, D(2000))!.toString()).toBe("400");
    expect(feeFor(table, D(1_000_000))!.toString()).toBe("400");
  });
  it("a step can be a percentage, or fixed plus percentage", () => {
    const t = [s("0", "5000", "100"), s("5000", null, "50", "2.5")];
    expect(feeFor(t, D(8000))!.toString()).toBe("250");
  });
  it("a bid above the last step is 'not set'", () => {
    expect(feeFor([s("0", "1000", "200")], D(1500))).toBeNull();
  });
  it("rejects tables with gaps or overlaps, or that do not start at 0", () => {
    expect(validateSteps(table)).toBeNull();
    expect(validateSteps([s("0", "1000", "200"), s("1001", null, "300")])).toMatch(/gap/);
    expect(validateSteps([s("0", "1000", "200"), s("900", null, "300")])).toMatch(/overlap/);
    expect(validateSteps([s("100", null, "200")])).toMatch(/start at 0/);
    expect(validateSteps([s("0", null, "200"), s("1000", null, "300")])).toMatch(/open-ended/);
    expect(validateSteps([s("0", "0", "200")])).toMatch(/empty/);
    expect(validateSteps([s("0", null, null)])).toMatch(/amount/);
    expect(validateSteps([])).toMatch(/at least one/);
    // order in the input does not matter
    expect(validateSteps([table[2]!, table[0]!, table[1]!])).toBeNull();
  });
});

describe("7.5 highest bid for a budget", () => {
  // made-up fees: 200 below 1,000, then 300 from 1,000, then 400 from 2,000. Other costs are 1,500.
  const fees: Step[] = [
    { from: "0", to: "1000", fixed: "200", percent: null },
    { from: "1000", to: "2000", fixed: "300", percent: null },
    { from: "2000", to: null, fixed: "400", percent: null },
  ];
  const full = (bid: Decimal) => bid.plus(feeFor(fees, bid)!).plus(1500);
  const breakpoints = ["1000", "2000"];
  const cases: [number, number, number, number][] = [
    [3900, 1, 2000, 3900],
    [3850, 1, 1999, 3799],
    [3850, 25, 1975, 3775],
  ];
  for (const [target, step, bid, cost] of cases) {
    it(`target ${target}, bid step ${step}: highest bid ${bid}, full cost ${cost}`, () => {
      const r = highestBid({ target: D(target), fullCost: full, breakpoints, stepFor: () => D(step) });
      expect(r!.bid.toString()).toBe(String(bid));
      expect(r!.fullCost.toString()).toBe(String(cost));
    });
  }
  it("the total jumps at a fee step, so a bid just under the step can be the answer", () => {
    // 3,899 is 1 short of affording bid 2,000 (3,900), so the answer drops back to 2,099? No: to 1,999 + 300 + 1,500 = 3,799
    const r = highestBid({ target: D(3899), fullCost: full, breakpoints, stepFor: () => D(1) });
    expect(r!.bid.toString()).toBe("1999");
  });
  it("returns nothing when even the smallest bid is over budget", () => {
    expect(highestBid({ target: D(1000), fullCost: full, breakpoints, stepFor: () => D(1) })).toBeNull();
  });
  it("never returns a bid whose full cost is above the target, with percentage fees and changing bid steps", () => {
    const pct: Step[] = [
      { from: "0", to: "500", fixed: "49", percent: null },
      { from: "500", to: "3000", fixed: "100", percent: "7.25" },
      { from: "3000", to: null, fixed: null, percent: "12" },
    ];
    const f = (bid: Decimal) => bid.plus(feeFor(pct, bid)!).plus(bid.times("0.03")).plus("1234.56");
    const stepFor = (bid: Decimal) => (bid.lt(1000) ? D(10) : bid.lt(5000) ? D(25) : D(100));
    for (const target of [1500, 2222, 4575.33, 4800, 5000, 9999.99, 20000]) {
      const r = highestBid({ target: D(target), fullCost: f, breakpoints: ["500", "3000", "1000", "5000"], stepFor });
      expect(r, String(target)).not.toBeNull();
      expect(r!.fullCost.lte(target), `${target}: ${r!.fullCost}`).toBe(true);
      expect(r!.bid.mod(stepFor(r!.bid)).isZero()).toBe(true);
      // one step higher is over budget, or lands in a costlier fee step
      const next = r!.bid.plus(stepFor(r!.bid));
      expect(f(next).gt(target)).toBe(true);
    }
  });
  it("a cost that is 'not set' at some bid stops the search there instead of guessing", () => {
    const partial = (bid: Decimal) => (bid.gte(1000) ? null : bid.plus(100));
    const r = highestBid({ target: D(5000), fullCost: partial, breakpoints: ["1000"], stepFor: () => D(1) });
    expect(r!.bid.toString()).toBe("999");
  });
});

describe("7.7 money", () => {
  it("rounds half up to two decimals", () => {
    expect(roundMoney("1.005")).toBe("1.01");
    expect(roundMoney("2.675")).toBe("2.68");
    expect(roundMoney("156.25")).toBe("156.25");
    expect(roundMoney("0.004")).toBe("0.00");
    expect(roundMoney("-1.005")).toBe("-1.01");
  });
  it("is exact where floating point is not", () => {
    expect(D("0.1").plus("0.2").toString()).toBe("0.3");
    expect(D("1.15").times(100).toString()).toBe("115");
  });
});
