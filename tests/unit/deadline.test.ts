/** TASK.md 7.6. Written before the code. */
import { describe, expect, it } from "vitest";
import { addBusinessDays, isBusinessDay, paymentDeadline, usFederalHolidays } from "@/lib/business-days";

describe("7.6 payment deadline", () => {
  it("N = 3: won on Wednesday 23 December 2026, due on Tuesday 29 December 2026", () => {
    // Thu 24 (1), Fri 25 is Christmas, weekend, Mon 28 (2), Tue 29 (3)
    expect(addBusinessDays("2026-12-23", 3)).toBe("2026-12-29");
  });
  it("skips weekends", () => {
    expect(addBusinessDays("2027-03-05", 1)).toBe("2027-03-08"); // Friday -> Monday
    expect(addBusinessDays("2027-03-06", 1)).toBe("2027-03-08"); // Saturday -> Monday
    expect(addBusinessDays("2027-03-01", 5)).toBe("2027-03-08");
  });
  it("skips US federal holidays, including the observed day when one falls on a weekend", () => {
    expect(usFederalHolidays(2026)).toEqual([
      "2026-01-01", "2026-01-19", "2026-02-16", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-10-12", "2026-11-11", "2026-11-26", "2026-12-25",
    ]);
    // 4 July 2026 is a Saturday, so Friday 3 July is the holiday
    expect(isBusinessDay("2026-07-03")).toBe(false);
    expect(addBusinessDays("2026-07-02", 1)).toBe("2026-07-06");
    // 1 January 2028 is a Saturday: observed on Friday 31 December 2027
    expect(isBusinessDay("2027-12-31")).toBe(false);
    expect(addBusinessDays("2027-12-30", 1)).toBe("2028-01-03");
    // Thanksgiving 2027 is 25 November
    expect(addBusinessDays("2027-11-24", 2)).toBe("2027-11-29");
  });
  it("0 days means the sale day itself", () => {
    expect(addBusinessDays("2026-12-23", 0)).toBe("2026-12-23");
  });
  it("the sale date is taken in the yard's time zone, not in UTC", () => {
    // 23:30 on Wednesday 23 December in Los Angeles is already Thursday 24 December in UTC
    const sale = new Date("2026-12-24T07:30:00Z");
    expect(paymentDeadline(sale, "America/Los_Angeles", 3)).toEqual({ saleDate: "2026-12-23", due: "2026-12-29" });
    expect(paymentDeadline(sale, "UTC", 3)).toEqual({ saleDate: "2026-12-24", due: "2026-12-30" });
  });
});
