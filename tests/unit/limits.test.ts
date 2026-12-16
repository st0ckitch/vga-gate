import { describe, expect, it } from "vitest";
import { checkLimits, EMPTY_LIMITS, type LimitRequest, type LimitValues } from "@/server/services/limits";
import { accountHealth, licenceLevel } from "@/server/services/accounts";

const full: LimitValues = {
  maxBidPerLot: "5000",
  maxActiveBids: 3,
  maxUnpaidPurchases: 2,
  maxExposure: "10000",
  allowedAuctions: ["copart_us"],
  allowedStates: ["TX", "GA"],
  bidTypes: ["pre_bid"],
  autoApproveAmount: "0",
  validUntil: "2027-06-30",
  defaultAccountId: null,
  defaultBidderId: null,
};
const req: LimitRequest = { amount: "4000", auction: "copart_us", state: "TX", bidType: "pre_bid", activeBids: 0, unpaidPurchases: 0, exposure: "6000", today: "2026-12-16" };

describe("checkLimits", () => {
  it("passes when everything is inside the limits", () => {
    expect(checkLimits(full, req, { isOwner: false })).toEqual([]);
  });
  it("a missing limit blocks: no row at all fails every check", () => {
    const f = checkLimits(null, req, { isOwner: false });
    expect(f.map((x) => x.limit).sort()).toEqual(
      ["allowedAuctions", "allowedStates", "bidTypes", "maxActiveBids", "maxBidPerLot", "maxExposure", "maxUnpaidPurchases", "validUntil"].sort(),
    );
    expect(f.every((x) => x.reason === "notSet")).toBe(true);
  });
  it("one missing value blocks on its own", () => {
    const f = checkLimits({ ...full, maxExposure: null }, req, { isOwner: false });
    expect(f).toEqual([{ limit: "maxExposure", reason: "notSet" }]);
  });
  it("only the owner is exempt", () => {
    expect(checkLimits(null, req, { isOwner: true })).toEqual([]);
    expect(checkLimits(EMPTY_LIMITS, req, { isOwner: true })).toEqual([]);
  });
  it("exposure (7.4): limit 10,000 with 6,000 used, 4,000 passes and 4,001 is blocked by 1", () => {
    expect(checkLimits(full, { ...req, amount: "4000" }, { isOwner: false })).toEqual([]);
    expect(checkLimits(full, { ...req, amount: "4001" }, { isOwner: false })).toEqual([
      { limit: "maxExposure", reason: "exceeded", by: "1", limitValue: "10000" },
    ]);
  });
  it("says which limit failed and by how much", () => {
    const f = checkLimits(full, { ...req, amount: "5250.50", exposure: "0" }, { isOwner: false });
    expect(f).toEqual([{ limit: "maxBidPerLot", reason: "exceeded", by: "250.5", limitValue: "5000" }]);
  });
  it("counts: the new bid is one more active bid", () => {
    expect(checkLimits(full, { ...req, activeBids: 2 }, { isOwner: false })).toEqual([]);
    expect(checkLimits(full, { ...req, activeBids: 3 }, { isOwner: false })[0]).toMatchObject({ limit: "maxActiveBids", reason: "exceeded", by: "1" });
    expect(checkLimits(full, { ...req, unpaidPurchases: 2 }, { isOwner: false })[0]).toMatchObject({ limit: "maxUnpaidPurchases", reason: "exceeded" });
  });
  it("auction, state and bid type must be on the list", () => {
    expect(checkLimits(full, { ...req, auction: "iaai_us" }, { isOwner: false })).toEqual([{ limit: "allowedAuctions", reason: "notAllowed" }]);
    expect(checkLimits(full, { ...req, state: "CA" }, { isOwner: false })).toEqual([{ limit: "allowedStates", reason: "notAllowed" }]);
    expect(checkLimits(full, { ...req, state: null }, { isOwner: false })).toEqual([{ limit: "allowedStates", reason: "notAllowed" }]);
    expect(checkLimits(full, { ...req, bidType: "live" }, { isOwner: false })).toEqual([{ limit: "bidTypes", reason: "notAllowed" }]);
  });
  it("valid-until: the last day still counts, the day after does not", () => {
    expect(checkLimits(full, { ...req, today: "2027-06-30" }, { isOwner: false })).toEqual([]);
    expect(checkLimits(full, { ...req, today: "2027-07-01" }, { isOwner: false })).toEqual([{ limit: "validUntil", reason: "expired", limitValue: "2027-06-30" }]);
  });
  it("no floating point: 0.1 + 0.2 against a limit of 0.3", () => {
    const l = { ...full, maxExposure: "0.3", maxBidPerLot: "1" };
    expect(checkLimits(l, { ...req, exposure: "0.1", amount: "0.2" }, { isOwner: false })).toEqual([]);
  });
});

describe("account health", () => {
  it("licence warning levels at 60, 30 and 7 days", () => {
    const today = "2026-12-16";
    expect(licenceLevel(null, today)).toEqual({ level: "notSet", daysLeft: null });
    expect(licenceLevel("2027-03-01", today).level).toBe("ok");
    expect(licenceLevel("2027-02-14", today)).toEqual({ level: "60", daysLeft: 60 });
    expect(licenceLevel("2027-01-15", today)).toEqual({ level: "30", daysLeft: 30 });
    expect(licenceLevel("2026-12-23", today)).toEqual({ level: "7", daysLeft: 7 });
    expect(licenceLevel("2026-12-16", today)).toEqual({ level: "7", daysLeft: 0 });
    expect(licenceLevel("2026-12-15", today).level).toBe("expired");
  });
  it("warns above three bidders on Copart only, ignoring revoked ones", () => {
    const acc = { auction: "copart_us", licenceExpiry: null, paymentDeadlineDays: null, freeStorageDays: 5 };
    const b = (n: number, status = "confirmed") => Array.from({ length: n }, () => ({ status }));
    expect(accountHealth(acc, b(3), "2026-12-16").tooManyBidders).toBe(false);
    expect(accountHealth(acc, b(4), "2026-12-16").tooManyBidders).toBe(true);
    expect(accountHealth(acc, [...b(3), ...b(2, "revoked")], "2026-12-16").tooManyBidders).toBe(false);
    expect(accountHealth({ ...acc, auction: "iaai_us" }, b(4), "2026-12-16").tooManyBidders).toBe(false);
    const h = accountHealth(acc, [...b(1, "pending"), ...b(2)], "2026-12-16");
    expect(h).toMatchObject({ biddersPending: 1, biddersConfirmed: 2, deadlineNotSet: true, storageNotSet: false });
  });
});
