import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { db } from "@/server/db/client";
import { actionLog, bidEvent, bidRequest, lot, notification, purchase } from "@/server/db/schema";
import type { Actor } from "@/server/policy";
import { saveAccount, saveBidder } from "@/server/services/accounts";
import { approveBid, approvalContext, cancelBid, createBidRequest, expireBids, getBid, LimitError, listBids, lotBidQueue, recordAwaitingSeller, recordLost, recordPlaced, recordWon, rejectBid, submitBidRequest, usageOf } from "@/server/services/bids";
import { assignPriceList, createCustomsVersion, confirmCustomsProfile, createFeeTable, createPriceList, createPriceListVersion, ensureStartingCustoms, saveTitleRule, setManualRate, today } from "@/server/services/cost-tables";
import { setLimits } from "@/server/services/limits";
import { saveManualLot } from "@/server/services/lots";
import { setSetting } from "@/server/services/settings";
import { makeOffice, makeOwner, makeUser } from "../helpers";

let owner: Actor, manager: Actor, manager2: Actor, bidder: Actor, bidder2: Actor, client: Actor, otherClient: Actor, outsider: Actor;
let officeId: string, accountId: string;
let n = 0;
const AUCTION = "other";

const limits = (extra: Record<string, unknown> = {}) => ({
  maxBidPerLot: "5000", maxActiveBids: 10, maxUnpaidPurchases: 10, maxExposure: "10000", allowedAuctions: [AUCTION], allowedStates: ["TX"], bidTypes: ["pre_bid", "live"], autoApproveAmount: "", validUntil: "2099-12-31", ...extra,
});

/** a lot whose sale is `hours` from now, in Texas */
async function makeLot(hours = 48, extra: Record<string, unknown> = {}) {
  const id = await saveManualLot(owner, null, { auction: AUCTION, lotNumber: `B${Date.now()}${n++}`, vin: "", state: "TX", titleType: "Clean", saleDate: "", ...extra });
  await db.update(lot).set({ saleAt: new Date(Date.now() + hours * 3600000), saleTimeZone: "America/Chicago" }).where(eq(lot.id, id));
  return id;
}
const request = async (who: Actor, lotId: string, max: string, extra: Record<string, unknown> = {}) => {
  const id = await createBidRequest(who, { lotId, maxAmount: max, bidType: "pre_bid", ...extra });
  await submitBidRequest(who, id);
  return id;
};
const approve = (who: Actor, id: string, extra: Record<string, unknown> = {}) => approveBid(who, id, { accountId, bidderId: bidder.userId, titleConfirmed: true, ...extra });
const status = async (id: string) => (await db.select({ s: bidRequest.status }).from(bidRequest).where(eq(bidRequest.id, id)))[0]!.s;

beforeAll(async () => {
  await ensureStartingCustoms();
  owner = await makeOwner();
  const office = await makeOffice();
  officeId = office.id;
  const other = await makeOffice();
  manager = await makeUser([{ role: "manager", officeId }], "Manager One");
  manager2 = await makeUser([{ role: "manager", officeId }], "Manager Two");
  bidder = await makeUser([{ role: "bidder", officeId }], "Bidder One");
  bidder2 = await makeUser([{ role: "bidder", officeId }], "Bidder Two");
  client = await makeUser([{ role: "client", officeId }], "Client");
  otherClient = await makeUser([{ role: "client", officeId }], "Other Client");
  outsider = await makeUser([{ role: "manager", officeId: other.id }], "Outsider");
  accountId = await saveAccount(owner, null, { auction: AUCTION, label: "Main", officeId, buyerNumber: "555111", feeTier: "", allowedStates: [], licenceExpiry: "", paymentDeadlineDays: "3", freeStorageDays: "5", notes: "", active: true });
  await saveBidder(owner, accountId, { userId: bidder.userId, approvedOn: "2026-01-01", status: "confirmed" });
  await saveBidder(owner, accountId, { userId: bidder2.userId, approvedOn: "", status: "pending" });
  for (const p of [manager, manager2, bidder, client, otherClient]) await setLimits(owner, p.userId, limits());
});

describe("request (section 6)", () => {
  it("draft -> requested when all limits pass; managers and owners are told", async () => {
    const lotId = await makeLot();
    const id = await request(client, lotId, "4000");
    expect(await status(id)).toBe("requested");
    const notes = await db.select().from(notification).where(and(eq(notification.userId, manager.userId), eq(notification.type, "approvalWaiting"), eq(notification.link, `/bids/${id}`)));
    expect(notes.length).toBe(1);
    expect((await db.select().from(bidEvent).where(eq(bidEvent.bidRequestId, id))).map((e) => e.toStatus)).toEqual(["draft", "requested"]);
  });

  it("a blocked request stays a draft and says which limit failed and by how much", async () => {
    const lotId = await makeLot();
    const id = await createBidRequest(client, { lotId, maxAmount: "5250", bidType: "pre_bid" });
    const err = await submitBidRequest(client, id).catch((e) => e);
    expect(err).toBeInstanceOf(LimitError);
    expect(err.failures).toEqual([{ limit: "maxBidPerLot", reason: "exceeded", by: "250", limitValue: "5000" }]);
    expect(await status(id)).toBe("draft");
  });

  it("a missing limit blocks: a person with no limits cannot send a request; the owner is exempt", async () => {
    const nobody = await makeUser([{ role: "client", officeId }]);
    const lotId = await makeLot();
    const id = await createBidRequest(nobody, { lotId, maxAmount: "100", bidType: "pre_bid" });
    const err = await submitBidRequest(nobody, id).catch((e) => e);
    expect(err).toBeInstanceOf(LimitError);
    expect(err.failures.every((f: { reason: string }) => f.reason === "notSet")).toBe(true);
    const own = await createBidRequest(owner, { lotId: await makeLot(), maxAmount: "99999", bidType: "live", officeId });
    await expect(submitBidRequest(owner, own)).resolves.toEqual({ status: "requested" });
  });

  it("a manager can send a blocked request with a written reason (limit override); the requester cannot", async () => {
    const lotId = await makeLot();
    const id = await createBidRequest(client, { lotId, maxAmount: "6000", bidType: "pre_bid" });
    await expect(submitBidRequest(client, id, "I really want it")).rejects.toBeInstanceOf(LimitError);
    await expect(submitBidRequest(manager, id, "")).rejects.toBeInstanceOf(LimitError);
    await submitBidRequest(manager, id, "Client paid a deposit of 2,000");
    const [row] = await db.select().from(bidRequest).where(eq(bidRequest.id, id));
    expect(row).toMatchObject({ status: "requested", limitOverrideReason: "Client paid a deposit of 2,000", limitOverrideBy: manager.userId });
    const [log] = await db.select().from(actionLog).where(and(eq(actionLog.entityId, id), eq(actionLog.action, "bid.limit_overridden")));
    expect(log!.newValues).toMatchObject({ reason: "Client paid a deposit of 2,000" });
    // the override carries through approval
    await approve(manager2, id);
    expect(await status(id)).toBe("approved");
    await cancelBid(manager, id);
  });

  it("a request for a sale that has passed is refused; a client asks only for themselves", async () => {
    const past = await makeLot(-1);
    const id = await createBidRequest(client, { lotId: past, maxAmount: "100", bidType: "pre_bid" });
    await expect(submitBidRequest(client, id)).rejects.toMatchObject({ code: "salePassed" });
    const mine = await createBidRequest(client, { lotId: await makeLot(), maxAmount: "100", bidType: "pre_bid", clientId: otherClient.userId });
    const [row] = await db.select().from(bidRequest).where(eq(bidRequest.id, mine));
    expect(row).toMatchObject({ clientId: client.userId, requesterId: client.userId, officeId });
  });
});

describe("approval", () => {
  it("assigns an account and one of its authorised bidders; both are told; it is in the action log", async () => {
    const id = await request(client, await makeLot(), "1000");
    await approve(manager, id, { staffNote: "check keys" });
    const [row] = await db.select().from(bidRequest).where(eq(bidRequest.id, id));
    expect(row).toMatchObject({ status: "approved", accountId, bidderId: bidder.userId, approvedBy: manager.userId, autoApproved: false });
    expect((await db.select().from(actionLog).where(and(eq(actionLog.entityId, id), eq(actionLog.action, "bid.approved")))).length).toBe(1);
    expect((await db.select().from(notification).where(and(eq(notification.userId, bidder.userId), eq(notification.dedupeKey, `approved:${id}:b`)))).length).toBe(1);
    await cancelBid(client, id);
  });

  it("nobody can override the authorised-bidder rule, not even the owner", async () => {
    const id = await request(client, await makeLot(), "1000");
    // pending at the auction, a manager, a client: none is a confirmed authorised bidder of this account
    for (const person of [bidder2, manager, client]) {
      for (const who of [manager, owner]) {
        await expect(approve(who, id, { bidderId: person.userId, limitOverrideReason: "please", overdueOverrideReason: "please" })).rejects.toMatchObject({ code: "bidderNotAuthorised" });
      }
    }
    expect(await status(id)).toBe("requested");
    await cancelBid(client, id);
  });

  it("nobody approves their own request unless the owner allows it in settings", async () => {
    const id = await request(manager, await makeLot(), "1000");
    await expect(approve(manager, id)).rejects.toMatchObject({ code: "selfApproval" });
    const ownId = await request(owner, await makeLot(), "1000", { officeId });
    await expect(approve(owner, ownId)).rejects.toMatchObject({ code: "selfApproval" });
    await setSetting(owner, "allowSelfApproval", true);
    await approve(manager, id);
    expect(await status(id)).toBe("approved");
    await setSetting(owner, "allowSelfApproval", false);
    await approve(manager2, ownId);
    await cancelBid(manager, id);
    await cancelBid(owner, ownId);
  });

  it("only a manager of that office or the owner approves; others get 'not found' or 'forbidden'", async () => {
    const id = await request(client, await makeLot(), "1000");
    await expect(approve(outsider, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(approve(bidder, id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(approve(client, id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(rejectBid(client, id, "not for me")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(rejectBid(manager, id, "")).rejects.toMatchObject({ code: "invalid" });
    await rejectBid(manager, id, "Too much damage");
    expect((await db.select().from(bidRequest).where(eq(bidRequest.id, id)))[0]).toMatchObject({ status: "rejected", rejectReason: "Too much damage" });
  });

  it("an unknown title means 'ask': the manager must confirm it; a title marked 'no' blocks", async () => {
    const id = await request(client, await makeLot(48, { titleType: "Mystery Title" }), "1000");
    const ctx = await approvalContext(manager, id);
    expect(ctx.title).toMatchObject({ known: false, exportable: "ask" });
    await expect(approve(manager, id, { titleConfirmed: false })).rejects.toMatchObject({ code: "titleNeedsConfirmation" });
    await approve(manager, id, { titleConfirmed: true });
    expect((await db.select().from(bidRequest).where(eq(bidRequest.id, id)))[0]!.titleConfirmedBy).toBe(manager.userId);
    await cancelBid(client, id);
    await saveTitleRule(owner, { state: "TX", titleType: "Parts Only Bill", exportable: "no", extraCost: "", extraDays: "", note: "", startsOn: "2026-01-01" });
    const no = await request(client, await makeLot(48, { titleType: "parts only bill" }), "1000");
    await expect(approve(manager, no)).rejects.toMatchObject({ code: "titleNotExportable" });
    await cancelBid(client, no);
  });

  it("account checks: wrong auction, no payment deadline, expired licence, state not allowed", async () => {
    const id = await request(client, await makeLot(), "1000");
    const make = async (extra: Record<string, unknown>) => {
      const a = await saveAccount(owner, null, { auction: AUCTION, label: "X" + n++, officeId, buyerNumber: "", feeTier: "", allowedStates: [], licenceExpiry: "", paymentDeadlineDays: "3", freeStorageDays: "", notes: "", active: true, ...extra });
      await saveBidder(owner, a, { userId: bidder.userId, approvedOn: "2026-01-01", status: "confirmed" });
      return a;
    };
    await expect(approve(manager, id, { accountId: await make({ auction: "iaai_ca" }) })).rejects.toMatchObject({ code: "accountWrongAuction" });
    await expect(approve(manager, id, { accountId: await make({ paymentDeadlineDays: "" }) })).rejects.toMatchObject({ code: "accountDeadlineNotSet" });
    await expect(approve(manager, id, { accountId: await make({ licenceExpiry: "2020-01-01" }) })).rejects.toMatchObject({ code: "accountLicenceExpired" });
    await expect(approve(manager, id, { accountId: await make({ allowedStates: ["GA"] }) })).rejects.toMatchObject({ code: "accountStateNotAllowed" });
    await expect(approve(manager, id, { accountId: await make({ active: false }) })).rejects.toMatchObject({ code: "accountInvalid" });
    await cancelBid(client, id);
  });
});

describe("7.4 exposure, with a limit of 10,000 and 6,000 already used", () => {
  async function personWith6000Used() {
    const p = await makeUser([{ role: "client", officeId }], "Exposure");
    await setLimits(owner, p.userId, limits({ maxBidPerLot: "10000" }));
    const used = await request(p, await makeLot(), "6000");
    await approve(manager, used);
    expect((await db.transaction((tx) => usageOf(tx, p.userId))).exposure).toBe("6000");
    return p;
  }

  it("4,000 passes and 4,001 is blocked", async () => {
    const p = await personWith6000Used();
    const over = await createBidRequest(p, { lotId: await makeLot(), maxAmount: "4001", bidType: "pre_bid" });
    const err = await submitBidRequest(p, over).catch((e) => e);
    expect(err).toBeInstanceOf(LimitError);
    expect(err.failures).toEqual([{ limit: "maxExposure", reason: "exceeded", by: "1", limitValue: "10000" }]);
    const ok = await request(p, await makeLot(), "4000");
    expect(await status(ok)).toBe("requested");
    await approve(manager, ok);
    expect((await db.transaction((tx) => usageOf(tx, p.userId))).exposure).toBe("10000");
  });

  it("two requests of 4,000 approved at the same moment: only one goes through", async () => {
    const p = await personWith6000Used();
    // both pass at request time, because a waiting request is not yet exposure
    const a = await request(p, await makeLot(), "4000");
    const b = await request(p, await makeLot(), "4000");
    const results = await Promise.allSettled([approve(manager, a), approve(manager2, b)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toBeInstanceOf(LimitError);
    expect(failed.reason.failures[0]).toMatchObject({ limit: "maxExposure", by: "4000" });
    expect([await status(a), await status(b)].sort()).toEqual(["approved", "requested"]);
    expect((await db.transaction((tx) => usageOf(tx, p.userId))).exposure).toBe("10000");
  });

  it("the same at scale: ten approvals at once never exceed the limit", async () => {
    const p = await makeUser([{ role: "client", officeId }], "Burst");
    await setLimits(owner, p.userId, limits({ maxExposure: "3000", maxBidPerLot: "1000" }));
    const ids = [];
    for (let i = 0; i < 10; i++) ids.push(await request(p, await makeLot(), "1000"));
    const results = await Promise.allSettled(ids.map((id, i) => approve(i % 2 ? manager : manager2, id)));
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(3);
    expect((await db.transaction((tx) => usageOf(tx, p.userId))).exposure).toBe("3000");
  });

  it("a manager can override the limit at approval with a written reason", async () => {
    const p = await personWith6000Used();
    const a = await request(p, await makeLot(), "4000");
    const b = await request(p, await makeLot(), "4000");
    await approve(manager, a);
    await expect(approve(manager, b)).rejects.toBeInstanceOf(LimitError);
    await expect(approve(manager, b, { limitOverrideReason: "ok" })).rejects.toBeInstanceOf(LimitError); // too short to be a reason
    await approve(manager, b, { limitOverrideReason: "Second car is prepaid in full" });
    expect((await db.select().from(bidRequest).where(eq(bidRequest.id, b)))[0]).toMatchObject({ status: "approved", limitOverrideReason: "Second car is prepaid in full", limitOverrideBy: manager.userId });
  });

  it("unpaid auction amounts on won cars count as exposure until paid", async () => {
    const p = await makeUser([{ role: "client", officeId }], "Winner");
    await setLimits(owner, p.userId, limits({ maxBidPerLot: "10000" }));
    const id = await request(p, await makeLot(), "6000");
    await approve(manager, id);
    await recordPlaced(bidder, id, "5500");
    const purchaseId = await recordWon(bidder, id, "5500");
    const usage = await db.transaction((tx) => usageOf(tx, p.userId));
    expect(usage).toMatchObject({ activeBids: 0, unpaidPurchases: 1, exposure: "5500" });
    // 10,000 - 5,500 = 4,500 left
    const over = await createBidRequest(p, { lotId: await makeLot(), maxAmount: "4501", bidType: "pre_bid" });
    await expect(submitBidRequest(p, over)).rejects.toBeInstanceOf(LimitError);
    await db.update(purchase).set({ paidAt: new Date() }).where(eq(purchase.id, purchaseId));
    await expect(submitBidRequest(p, over)).resolves.toEqual({ status: "requested" });
  });
});

describe("one lot, one live bid", () => {
  it("only one request per lot can be approved; the others wait in a visible queue", async () => {
    const lotId = await makeLot();
    const first = await request(client, lotId, "1000");
    const second = await request(otherClient, lotId, "1500");
    await approve(manager, first);
    await expect(approve(manager, second)).rejects.toMatchObject({ code: "lotHasLiveBid" });
    const q = await lotBidQueue(manager, lotId);
    expect(q.live).toBe(true);
    expect(q.queue.map((x) => [x.position, x.status])).toEqual([[1, "approved"], [2, "requested"]]);
    // the other client sees that a place is taken, but not whose it is or how much
    const asOther = await lotBidQueue(otherClient, lotId);
    expect(asOther.queue[0]).toEqual({ id: null, status: "approved", maxAmount: null, requesterName: null, position: 1, own: false });
    expect(asOther.queue[1]).toMatchObject({ own: true, maxAmount: "1500.0000" });
    // once the first is lost, the second can be approved
    await recordPlaced(bidder, first, "900");
    await recordLost(bidder, first);
    await approve(manager, second);
    expect(await status(second)).toBe("approved");
  });

  it("two approvals for the same lot at the same moment: the database lets only one through", async () => {
    const lotId = await makeLot();
    const a = await request(client, lotId, "1000");
    const b = await request(otherClient, lotId, "1000");
    const results = await Promise.allSettled([approve(manager, a), approve(manager2, b)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ code: "lotHasLiveBid" });
    const live = await db.select().from(bidRequest).where(and(eq(bidRequest.lotId, lotId), eq(bidRequest.status, "approved")));
    expect(live.length).toBe(1);
  });

  it("the index itself refuses a second live row, whatever the code does", async () => {
    const lotId = await makeLot();
    const a = await request(client, lotId, "1000");
    const b = await request(otherClient, lotId, "1000");
    await approve(manager, a);
    await expect(db.update(bidRequest).set({ status: "placed" }).where(eq(bidRequest.id, b))).rejects.toThrow();
  });

  it("to raise a bid, a new request is linked to the old one and replaces it when approved", async () => {
    const lotId = await makeLot();
    const before = (await db.transaction((tx) => usageOf(tx, client.userId))).exposure;
    const first = await request(client, lotId, "1000");
    await approve(manager, first);
    await expect(createBidRequest(client, { lotId, maxAmount: "900", bidType: "pre_bid", parentId: first })).rejects.toMatchObject({ code: "raiseMustBeHigher" });
    const raise = await request(client, lotId, "1800", { parentId: first });
    await approve(manager, raise);
    expect([await status(first), await status(raise)]).toEqual(["cancelled", "approved"]);
    // the raise replaces the first request: exposure grows by 1,800, not by 1,000 + 1,800
    expect(Number((await db.transaction((tx) => usageOf(tx, client.userId))).exposure) - Number(before)).toBe(1800);
    await cancelBid(client, raise);
  });
});

describe("placing and the result", () => {
  it("the whole path: approved -> placed -> awaiting seller -> won creates the purchase with its payment deadline", async () => {
    const lotId = await makeLot();
    // Wednesday 23 December 2026 at 10:00 in Chicago
    await db.update(lot).set({ saleAt: new Date("2026-12-23T16:00:00Z"), saleTimeZone: "America/Chicago" }).where(eq(lot.id, lotId));
    const id = await createBidRequest(client, { lotId, maxAmount: "3000", bidType: "live" });
    await db.update(lot).set({ saleAt: new Date(Date.now() + 3600000) }).where(eq(lot.id, lotId));
    await submitBidRequest(client, id);
    await approve(manager, id);
    await db.update(lot).set({ saleAt: new Date("2026-12-23T16:00:00Z") }).where(eq(lot.id, lotId));

    // only the assigned bidder records the placement: not the manager, not the owner, not another bidder
    for (const who of [manager, owner, bidder2, client]) await expect(recordPlaced(who, id, "2800")).rejects.toBeTruthy();
    await recordPlaced(bidder, id, "2800");
    await recordAwaitingSeller(manager, id);
    await expect(recordWon(bidder, id, "")).rejects.toMatchObject({ code: "invalid" }); // final price required
    const purchaseId = await recordWon(bidder, id, "2800");
    const [p] = await db.select().from(purchase).where(eq(purchase.id, purchaseId));
    // 7.6 with N = 3 from the account: won on Wednesday 23 December 2026, due on Tuesday 29 December 2026
    expect(p).toMatchObject({ amount: "2800.0000", saleDate: "2026-12-23", paymentDeadline: "2026-12-29", paidAt: null, clientId: client.userId, accountId, stage: "won" });
    expect((await db.select().from(bidEvent).where(eq(bidEvent.bidRequestId, id))).map((e) => e.toStatus)).toEqual(["draft", "requested", "approved", "placed", "awaiting_seller", "won"]);
    expect((await db.select().from(notification).where(and(eq(notification.userId, client.userId), eq(notification.dedupeKey, `won:${id}:${client.userId}`)))).length).toBe(1);
    // nothing more can happen to it
    await expect(recordLost(manager, id)).rejects.toMatchObject({ code: "wrongStatus" });
    await expect(cancelBid(client, id)).rejects.toMatchObject({ code: "wrongStatus" });
  });

  it("an amount above the approved maximum is saved as it is, flagged, and the manager and the owner are alerted", async () => {
    const id = await request(client, await makeLot(), "2000");
    await approve(manager, id);
    await recordPlaced(bidder, id, "2150");
    const [row] = await db.select().from(bidRequest).where(eq(bidRequest.id, id));
    expect(row).toMatchObject({ status: "placed", placedAmount: "2150.0000", overLimit: true });
    for (const who of [manager, owner]) {
      const [a] = await db.select().from(notification).where(and(eq(notification.userId, who.userId), eq(notification.dedupeKey, `over:${id}:placed:${who.userId}`)));
      expect(a!.data).toMatchObject({ max: "2000.0000", actual: "2150", kind: "placed" });
    }
    await recordWon(manager, id, "2300");
    expect((await db.select().from(bidRequest).where(eq(bidRequest.id, id)))[0]).toMatchObject({ finalPrice: "2300.0000", overLimit: true });
    expect((await db.select().from(notification).where(eq(notification.dedupeKey, `over:${id}:final:${owner.userId}`))).length).toBe(1);
  });

  it("a final price within the maximum is not flagged", async () => {
    const id = await request(client, await makeLot(), "2000");
    await approve(manager, id);
    await recordPlaced(bidder, id, "2000");
    await recordWon(bidder, id, "1900");
    expect((await db.select().from(bidRequest).where(eq(bidRequest.id, id)))[0]!.overLimit).toBe(false);
  });
});

describe("expiry (system)", () => {
  it("a waiting request expires when the sale time has passed; an approved one 24 hours later", async () => {
    const lotA = await makeLot();
    const lotB = await makeLot();
    const waiting = await request(client, lotA, "500");
    const approved = await request(otherClient, lotB, "500");
    await approve(manager, approved);
    const sale = new Date(Date.now() - 3600000); // one hour ago
    await db.update(lot).set({ saleAt: sale }).where(eq(lot.id, lotA));
    await db.update(lot).set({ saleAt: sale }).where(eq(lot.id, lotB));
    await expireBids();
    expect([await status(waiting), await status(approved)]).toEqual(["expired", "approved"]);
    // a live bid can still be recorded after the sale
    await recordPlaced(bidder, approved, "450");
    await recordLost(bidder, approved);

    const late = await request(client, await makeLot(), "500");
    await approve(manager, late);
    const [row] = await db.select().from(bidRequest).where(eq(bidRequest.id, late));
    await db.update(lot).set({ saleAt: new Date(Date.now() - 23 * 3600000) }).where(eq(lot.id, row!.lotId));
    await expireBids();
    expect(await status(late)).toBe("approved");
    await db.update(lot).set({ saleAt: new Date(Date.now() - 25 * 3600000) }).where(eq(lot.id, row!.lotId));
    await expireBids();
    expect(await status(late)).toBe("expired");
    expect((await db.select().from(bidEvent).where(and(eq(bidEvent.bidRequestId, late), eq(bidEvent.toStatus, "expired"))))[0]!.actorName).toBe("system");
    await expect(recordPlaced(bidder, late, "400")).rejects.toMatchObject({ code: "wrongStatus" });
  });
});

describe("overdue account", () => {
  it("an overdue payment blocks new approvals on that account; the owner can override with a written reason", async () => {
    const acc = await saveAccount(owner, null, { auction: AUCTION, label: "Overdue account", officeId, buyerNumber: "", feeTier: "", allowedStates: [], licenceExpiry: "", paymentDeadlineDays: "3", freeStorageDays: "", notes: "", active: true });
    await saveBidder(owner, acc, { userId: bidder.userId, approvedOn: "2026-01-01", status: "confirmed" });
    const won = await request(client, await makeLot(), "1000");
    await approveBid(manager, won, { accountId: acc, bidderId: bidder.userId, titleConfirmed: true });
    await recordPlaced(bidder, won, "1000");
    const purchaseId = await recordWon(bidder, won, "1000");

    const next = await request(otherClient, await makeLot(), "1000");
    const ok = { accountId: acc, bidderId: bidder.userId, titleConfirmed: true };
    // due but not yet overdue: no block
    await db.update(purchase).set({ paymentDeadline: today() }).where(eq(purchase.id, purchaseId));
    expect((await approvalContext(manager, next)).accounts.find((a) => a.id === acc)!.overdue).toBe(false);
    // one day late
    await db.update(purchase).set({ paymentDeadline: "2026-01-02" }).where(eq(purchase.id, purchaseId));
    expect((await approvalContext(manager, next)).accounts.find((a) => a.id === acc)!.overdue).toBe(true);
    await expect(approveBid(manager, next, ok)).rejects.toMatchObject({ code: "accountOverdue" });
    await expect(approveBid(manager, next, { ...ok, overdueOverrideReason: "Wire is on its way" })).rejects.toMatchObject({ code: "accountOverdue" }); // a manager cannot
    await expect(approveBid(owner, next, ok)).rejects.toMatchObject({ code: "accountOverdue" }); // not without a reason
    await approveBid(owner, next, { ...ok, overdueOverrideReason: "Wire is on its way, confirmed by the bank" });
    expect((await db.select().from(bidRequest).where(eq(bidRequest.id, next)))[0]).toMatchObject({ status: "approved", overdueOverrideReason: "Wire is on its way, confirmed by the bank" });
    // other accounts are not affected, and paying clears the block
    await db.update(purchase).set({ paidAt: new Date() }).where(eq(purchase.id, purchaseId));
    const after = await request(client, await makeLot(), "1000");
    await approveBid(manager, after, ok);
    expect(await status(after)).toBe("approved");
  });
});

describe("automatic approval", () => {
  let auto: Actor;
  let listId: string;
  beforeAll(async () => {
    auto = await makeUser([{ role: "client", officeId }], "Auto");
    await setLimits(owner, auto.userId, limits({ autoApproveAmount: "1500", defaultAccountId: accountId, defaultBidderId: bidder.userId }));
    // complete cost tables for this auction, so that the full cost can be complete
    listId = await createPriceList(owner, "Auto " + Date.now());
    await createPriceListVersion(owner, listId, { startsOn: "2026-01-01", serviceFeeFixed: "100", serviceFeePercent: "", note: "", routes: [{ leg: "us", fromState: "TX", fromYard: "", viaPort: "Houston", toPort: "", cost: "1", price: "2", days: 5 }, { leg: "sea", fromState: "", fromYard: "", viaPort: "Houston", toPort: "Poti", cost: "1", price: "2", days: 40 }], extras: [] });
    await assignPriceList(owner, auto.userId, listId);
    await createFeeTable(owner, { kind: "fee", auction: AUCTION, name: "Buyer fee", startsOn: "2026-01-01", steps: "0;;100" });
    await setManualRate(owner, { day: "2026-01-01", rate: "2.7" });
    const customs = await createCustomsVersion(owner, { startsOn: "2026-05-01", youngMaxAge: 6, youngPerCc: "1.5", oldPerCc: "4.5", hybridPercentOff: "60", hybridMaxAge: 6, rhdFactor: "3", electricRhdFlat: "3000", dutyPerCc: "0.05", dutyPerYearPercent: "5", fixedFees: "none", fixedFeeLines: "", vat: "exempt", vatPercent: "" });
    await confirmCustomsProfile(owner, customs);
    await saveTitleRule(owner, { state: "TX", titleType: "Auto Clean", exportable: "yes", extraCost: "", extraDays: "", note: "", startsOn: "2026-01-01" });
  });
  const goodLot = () => makeLot(48, { titleType: "Auto Clean", year: "2021", engineCc: "2000", fuel: "GAS", steering: "lhd" });

  it("approves up to the person's auto-approve amount with their default account and bidder", async () => {
    const id = await createBidRequest(auto, { lotId: await goodLot(), maxAmount: "1500", bidType: "pre_bid" });
    expect(await submitBidRequest(auto, id)).toEqual({ status: "approved" });
    expect((await db.select().from(bidRequest).where(eq(bidRequest.id, id)))[0]).toMatchObject({ status: "approved", autoApproved: true, approvedBy: null, accountId, bidderId: bidder.userId });
    expect((await db.select().from(actionLog).where(and(eq(actionLog.entityId, id), eq(actionLog.action, "bid.auto_approved")))).length).toBe(1);
    await cancelBid(auto, id);
  });

  it("waits for a manager when: above the amount, title is 'ask', full cost incomplete, no default account, or the account is overdue", async () => {
    const submit = async (lotId: string, max = "1000") => (await submitBidRequest(auto, await createBidRequest(auto, { lotId, maxAmount: max, bidType: "pre_bid" }))).status;
    expect(await submit(await goodLot(), "1501")).toBe("requested");
    expect(await submit(await makeLot(48, { titleType: "Never Seen", year: "2021", engineCc: "2000", fuel: "GAS", steering: "lhd" }))).toBe("requested");
    // engine size unknown: customs cannot be worked out, so the full cost is incomplete
    expect(await submit(await makeLot(48, { titleType: "Auto Clean", year: "2021", fuel: "GAS", steering: "lhd" }))).toBe("requested");
    await setLimits(owner, auto.userId, limits({ autoApproveAmount: "1500", defaultAccountId: "", defaultBidderId: "" }));
    expect(await submit(await goodLot())).toBe("requested");
    await setLimits(owner, auto.userId, limits({ autoApproveAmount: "1500", defaultAccountId: accountId, defaultBidderId: bidder.userId }));
    const [p] = await db.insert(purchase).values({ bidRequestId: (await db.select().from(bidRequest).where(eq(bidRequest.status, "lost")).limit(1))[0]!.id, lotId: await makeLot(), accountId, requesterId: owner.userId, amount: "1", saleDate: "2026-01-01", paymentDeadline: "2026-01-02" }).returning();
    expect(await submit(await goodLot())).toBe("requested");
    await db.update(purchase).set({ paidAt: new Date() }).where(eq(purchase.id, p!.id));
    expect(await submit(await goodLot())).toBe("approved");
  });

  it("the auto-approve amount starts at 0, so every bid needs approval", async () => {
    const fresh = await makeUser([{ role: "client", officeId }]);
    await setLimits(owner, fresh.userId, limits({ defaultAccountId: accountId, defaultBidderId: bidder.userId }));
    await assignPriceList(owner, fresh.userId, listId);
    const id = await createBidRequest(fresh, { lotId: await goodLot(), maxAmount: "1", bidType: "pre_bid" });
    expect(await submitBidRequest(fresh, id)).toEqual({ status: "requested" });
  });
});

describe("who sees what", () => {
  it("a client sees their own request without account, bidder, staff note or who acted; another client gets 'not found'", async () => {
    // a fresh client, so that earlier tests have not used up the limits
    const client = await makeUser([{ role: "client", officeId }], "Viewer");
    await setLimits(owner, client.userId, limits());
    const id = await request(client, await makeLot(), "1000", { note: "my note" });
    await approve(manager, id, { staffNote: "STAFF-NOTE-XYZ" });
    const asClient = await getBid(client, id);
    expect(asClient.staff).toBe(false);
    const json = JSON.stringify(asClient);
    for (const secret of ["STAFF-NOTE-XYZ", "Main", accountId, bidder.userId, "Manager One", "Bidder One"]) expect(json, secret).not.toContain(secret);
    expect(Object.keys(asClient.bid)).not.toContain("account");
    const asManager = await getBid(manager, id);
    expect(asManager.bid).toMatchObject({ staffNote: "STAFF-NOTE-XYZ", account: { label: "Main" }, bidderName: "Bidder One" });
    await expect(getBid(otherClient, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getBid(outsider, id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(cancelBid(otherClient, id)).rejects.toBeInstanceOf(NotFoundError);
    // lists
    expect((await listBids(client, "mine")).some((b) => b.id === id)).toBe(true);
    expect(JSON.stringify(await listBids(client, "mine"))).not.toContain("accountLabel");
    expect((await listBids(otherClient, "mine")).some((b) => b.id === id)).toBe(false);
    await expect(listBids(client, "approvals")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listBids(client, "todo")).rejects.toBeInstanceOf(ForbiddenError);
    expect((await listBids(outsider, "office")).some((b) => b.id === id)).toBe(false);
    // the bidder's to-do list: sorted by sale time, with the account label
    const todo = await listBids(bidder, "todo");
    const mine = todo.find((b) => b.id === id)!;
    expect(mine).toMatchObject({ accountLabel: "Main", maxAmount: "1000.0000" });
    const times = todo.map((b) => b.saleAt?.getTime() ?? Infinity);
    expect([...times].sort((x, y) => x - y)).toEqual(times);
    await cancelBid(client, id);
  });
});
