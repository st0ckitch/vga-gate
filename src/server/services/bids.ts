import { and, asc, desc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { paymentDeadline } from "@/lib/business-days";
import { dateInZone } from "@/lib/dates";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { D, sum, toDb } from "@/lib/money";
import { logAction } from "../audit/log";
import { feeFor } from "../costs/fees";
import { db, type Tx } from "../db/client";
import { auctionAccount, authorisedBidder, bidEvent, bidRequest, type BidStatus, clientProfile, LIVE_STATUSES, lot, purchase, roleAssignment, user, userLimit, yard } from "../db/schema";
import { type Actor, isOwner, isStaff, policy } from "../policy";
import { emptyToNull, parse, uuid } from "./common";
import { applicableFeeTables, titleRuleFor, today } from "./cost-tables";
import { checkLimits, EMPTY_LIMITS, type LimitFailure, type LimitValues } from "./limits";
import { type NewNotification, notify } from "./notifications";
import { getSettings } from "./settings";

/** Thrown when a limit blocks. Carries which limit failed and by how much. */
export class LimitError extends AppError {
  constructor(public failures: LimitFailure[]) {
    super("limitsFailed");
  }
}

type Bid = typeof bidRequest.$inferSelect;
const LIVE = [...LIVE_STATUSES] as BidStatus[];

async function event(tx: Tx, bid: { id: string }, actor: Actor | null, from: string | null, to: BidStatus, note?: string | null, data?: Record<string, unknown>) {
  await tx.insert(bidEvent).values({ bidRequestId: bid.id, actorId: actor?.userId ?? null, actorName: actor?.name ?? "system", fromStatus: from, toStatus: to, note: note ?? null, data: data ?? null });
}

/** Managers of the office and every owner. */
async function approvers(tx: Tx, officeId: string | null): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ userId: roleAssignment.userId })
    .from(roleAssignment)
    .innerJoin(user, eq(user.id, roleAssignment.userId))
    .where(and(eq(user.status, "active"), or(eq(roleAssignment.role, "owner"), officeId ? and(eq(roleAssignment.role, "manager"), eq(roleAssignment.officeId, officeId)) : sql`false`)));
  return rows.map((r) => r.userId);
}

/**
 * 7.4: exposure = approved, placed and awaiting-seller bids at their maximum + unpaid auction amounts on won cars.
 * `exclude` leaves out the request being checked.
 */
export async function usageOf(tx: Tx, requesterId: string, exclude?: string) {
  const [bids] = await tx
    .select({ n: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(${bidRequest.maxAmount}), 0)::text` })
    .from(bidRequest)
    .where(and(eq(bidRequest.requesterId, requesterId), inArray(bidRequest.status, LIVE), exclude ? ne(bidRequest.id, exclude) : undefined));
  const [unpaid] = await tx
    .select({ n: sql<number>`count(*)::int`, total: sql<string>`coalesce(sum(${purchase.amount} + coalesce(${purchase.auctionFees}, 0)), 0)::text` })
    .from(purchase)
    .where(and(eq(purchase.requesterId, requesterId), isNull(purchase.paidAt)));
  return { activeBids: bids!.n, unpaidPurchases: unpaid!.n, exposure: D(bids!.total).plus(unpaid!.total).toString() };
}

/** Locks the person's limit row for the rest of the transaction, creating an empty one if needed. */
async function lockLimits(tx: Tx, userId: string): Promise<LimitValues> {
  await tx.insert(userLimit).values({ userId }).onConflictDoNothing();
  const [r] = await tx.select().from(userLimit).where(eq(userLimit.userId, userId)).for("update");
  if (!r) return EMPTY_LIMITS;
  return {
    maxBidPerLot: r.maxBidPerLot,
    maxActiveBids: r.maxActiveBids,
    maxUnpaidPurchases: r.maxUnpaidPurchases,
    maxExposure: r.maxExposure,
    allowedAuctions: r.allowedAuctions as LimitValues["allowedAuctions"],
    allowedStates: r.allowedStates,
    bidTypes: r.bidTypes as LimitValues["bidTypes"],
    autoApproveAmount: r.autoApproveAmount,
    validUntil: r.validUntil,
    defaultAccountId: r.defaultAccountId,
    defaultBidderId: r.defaultBidderId,
  };
}

async function requesterIsOwner(tx: Tx, userId: string) {
  const [r] = await tx.select({ id: roleAssignment.id }).from(roleAssignment).where(and(eq(roleAssignment.userId, userId), eq(roleAssignment.role, "owner"))).limit(1);
  return !!r;
}

async function limitFailures(tx: Tx, bid: Pick<Bid, "id" | "requesterId" | "maxAmount" | "bidType">, l: { auction: string; state: string | null }, limits: LimitValues) {
  const usage = await usageOf(tx, bid.requesterId, bid.id);
  return checkLimits(limits, { amount: bid.maxAmount, auction: l.auction, state: l.state, bidType: bid.bidType, ...usage, today: today() }, { isOwner: await requesterIsOwner(tx, bid.requesterId) });
}

// ---------------------------------------------------------------------------
// request
// ---------------------------------------------------------------------------

const requestInput = z.object({
  lotId: uuid,
  maxAmount: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/).refine((v) => Number(v) > 0),
  bidType: z.enum(["pre_bid", "live"]),
  clientId: z.preprocess(emptyToNull, uuid.nullable()).default(null),
  officeId: z.preprocess(emptyToNull, uuid.nullable()).default(null),
  note: z.preprocess(emptyToNull, z.string().trim().max(1000).nullable()).default(null),
  parentId: z.preprocess(emptyToNull, uuid.nullable()).default(null),
});

/** Creates a draft. Nothing is checked against limits until it is sent. */
export async function createBidRequest(actor: Actor, input: unknown): Promise<string> {
  if (!policy.requestBid(actor)) throw new ForbiddenError();
  const v = parse(requestInput, input);
  return db.transaction(async (tx) => {
    const [l] = await tx.select({ id: lot.id }).from(lot).where(eq(lot.id, v.lotId));
    if (!l) throw new NotFoundError();
    let clientId: string | null = null;
    let officeId: string | null = null;
    if (!isStaff(actor)) {
      // a client asks for themselves, in their own office
      const [me] = await tx.select().from(clientProfile).where(eq(clientProfile.userId, actor.userId));
      if (!me) throw new ForbiddenError();
      clientId = actor.userId;
      officeId = me.officeId;
    } else {
      if (v.clientId) {
        const [c] = await tx.select().from(clientProfile).where(eq(clientProfile.userId, v.clientId));
        if (!c || !policy.viewClient(actor, c)) throw new NotFoundError();
        clientId = c.userId;
        officeId = c.officeId;
      }
      const mine = [...new Set(actor.roles.map((r) => r.officeId).filter((o): o is string => !!o))];
      if (!officeId) officeId = v.officeId && (isOwner(actor) || mine.includes(v.officeId)) ? v.officeId : (mine[0] ?? null);
    }
    if (v.parentId) {
      const [p] = await tx.select().from(bidRequest).where(eq(bidRequest.id, v.parentId));
      if (!p || p.lotId !== v.lotId || !policy.viewBid(actor, p)) throw new AppError("invalid", { field: "parentId" });
      if (D(v.maxAmount).lte(p.maxAmount)) throw new AppError("raiseMustBeHigher");
    }
    const [row] = await tx
      .insert(bidRequest)
      .values({ lotId: v.lotId, requesterId: actor.userId, clientId, officeId, maxAmount: v.maxAmount, bidType: v.bidType, note: v.note, parentId: v.parentId })
      .returning({ id: bidRequest.id });
    await event(tx, row!, actor, null, "draft", v.note);
    return row!.id;
  });
}

/**
 * draft -> requested. All limits must pass. A manager of the office (or the owner) can send a blocked
 * request with a written reason: that is the limit override.
 */
export async function submitBidRequest(actor: Actor, id: string, overrideReason?: string | null): Promise<{ status: BidStatus }> {
  parse(uuid, id);
  const reason = overrideReason?.trim() || null;
  await db.transaction(async (tx) => {
    const [bid] = await tx.select().from(bidRequest).where(eq(bidRequest.id, id)).for("update");
    if (!bid || !policy.viewBid(actor, bid)) throw new NotFoundError();
    if (bid.status !== "draft") throw new AppError("wrongStatus");
    const canOverride = policy.approveBid(actor, bid);
    if (actor.userId !== bid.requesterId && !canOverride) throw new ForbiddenError();
    const [l] = await tx.select().from(lot).where(eq(lot.id, bid.lotId));
    if (!l) throw new NotFoundError();
    if (l.saleAt && l.saleAt.getTime() <= Date.now()) throw new AppError("salePassed");
    const limits = await lockLimits(tx, bid.requesterId);
    const failures = await limitFailures(tx, bid, l, limits);
    let override: { limitOverrideReason: string; limitOverrideBy: string } | null = null;
    if (failures.length) {
      if (!reason || !canOverride) throw new LimitError(failures);
      if (reason.length < 5) throw new AppError("reasonRequired");
      if (actor.userId === bid.requesterId && !(await getSettings(tx)).allowSelfApproval) throw new AppError("selfApproval");
      override = { limitOverrideReason: reason, limitOverrideBy: actor.userId };
    }
    await tx.update(bidRequest).set({ status: "requested", ...(override ?? {}), updatedAt: new Date() }).where(eq(bidRequest.id, id));
    await event(tx, bid, actor, "draft", "requested", override?.limitOverrideReason, override ? { limitOverride: failures } : undefined);
    if (override) {
      await logAction(tx, actor, { action: "bid.limit_overridden", entityType: "bid_request", entityId: id, officeId: bid.officeId, newValues: { failures, reason: override.limitOverrideReason } });
    }
    const to = (await approvers(tx, bid.officeId)).filter((u) => u !== bid.requesterId || true);
    await notify(tx, to.map((userId) => ({ userId, type: "approvalWaiting" as const, data: { lotNumber: l.lotNumber, amount: bid.maxAmount }, link: `/bids/${id}`, dedupeKey: `approval:${id}:${userId}` })));
  });
  // automatic approval, up to the person's auto-approve amount
  const auto = await tryAutoApprove(id).catch(() => false);
  return { status: auto ? "approved" : "requested" };
}

// ---------------------------------------------------------------------------
// approval
// ---------------------------------------------------------------------------

type ApproveInput = {
  accountId: string;
  bidderId: string;
  /** null = automatic approval */
  approver: Actor | null;
  titleConfirmed: boolean;
  limitOverrideReason: string | null;
  overdueOverrideReason: string | null;
  staffNote: string | null;
};

/** True when the account has a won car that is unpaid after its deadline. */
export async function accountIsOverdue(tx: Tx | typeof db, accountId: string, on = today()) {
  const [r] = await tx.select({ id: purchase.id }).from(purchase).where(and(eq(purchase.accountId, accountId), isNull(purchase.paidAt), lt(purchase.paymentDeadline, on))).limit(1);
  return !!r;
}

/**
 * requested -> approved, in ONE transaction that locks the requester's limit row.
 * Two approvals for the same person therefore run one after the other, and the second sees the first.
 * The partial unique index on bid_request(lot_id) is the last guard against two live bids on one lot.
 */
async function approveInTx(tx: Tx, id: string, a: ApproveInput) {
  const [peek] = await tx.select({ requesterId: bidRequest.requesterId }).from(bidRequest).where(eq(bidRequest.id, id));
  if (!peek) throw new NotFoundError();
  const limits = await lockLimits(tx, peek.requesterId);
  const [bid] = await tx.select().from(bidRequest).where(eq(bidRequest.id, id)).for("update");
  if (!bid) throw new NotFoundError();
  if (a.approver) {
    if (!policy.viewBid(a.approver, bid)) throw new NotFoundError();
    if (!policy.approveBid(a.approver, bid)) throw new ForbiddenError();
    if (a.approver.userId === bid.requesterId && !(await getSettings(tx)).allowSelfApproval) throw new AppError("selfApproval");
  }
  if (bid.status !== "requested") throw new AppError("wrongStatus");
  const [l] = await tx.select().from(lot).where(eq(lot.id, bid.lotId));
  if (!l) throw new NotFoundError();
  if (l.saleAt && l.saleAt.getTime() <= Date.now()) throw new AppError("salePassed");

  // ---- auction account ----
  const [acc] = await tx.select().from(auctionAccount).where(eq(auctionAccount.id, a.accountId));
  if (!acc || !acc.active) throw new AppError("accountInvalid");
  if (a.approver && !isOwner(a.approver) && !policy.viewAccount(a.approver, acc)) throw new AppError("accountInvalid");
  if (acc.auction !== l.auction) throw new AppError("accountWrongAuction");
  if (acc.paymentDeadlineDays === null) throw new AppError("accountDeadlineNotSet");
  if (acc.licenceExpiry && acc.licenceExpiry < today()) throw new AppError("accountLicenceExpired");
  if (acc.allowedStates && (!l.state || !acc.allowedStates.includes(l.state))) throw new AppError("accountStateNotAllowed");

  // ---- authorised bidder: nobody can override this ----
  const [auth] = await tx
    .select({ status: authorisedBidder.status, userStatus: user.status })
    .from(authorisedBidder)
    .innerJoin(user, eq(user.id, authorisedBidder.userId))
    .where(and(eq(authorisedBidder.accountId, a.accountId), eq(authorisedBidder.userId, a.bidderId)));
  if (!auth || auth.status !== "confirmed" || auth.userStatus !== "active") throw new AppError("bidderNotAuthorised");

  // ---- overdue payment on the account ----
  let overdueReason: string | null = null;
  if (await accountIsOverdue(tx, a.accountId)) {
    const reason = a.overdueOverrideReason?.trim() ?? "";
    if (!a.approver || !isOwner(a.approver) || reason.length < 5) throw new AppError("accountOverdue");
    overdueReason = reason;
  }

  // ---- title ----
  const title = await titleRuleFor(l.titleState ?? l.state, l.titleType, today(), tx);
  if (title.exportable === "no") throw new AppError("titleNotExportable");
  if (title.exportable === "ask" && !a.titleConfirmed) throw new AppError("titleNeedsConfirmation");

  // ---- a raise replaces the request it is linked to ----
  if (bid.parentId) {
    const [parent] = await tx.select().from(bidRequest).where(eq(bidRequest.id, bid.parentId)).for("update");
    if (parent && parent.lotId === bid.lotId && (parent.status === "approved" || parent.status === "placed")) {
      await tx.update(bidRequest).set({ status: "cancelled", updatedAt: new Date() }).where(eq(bidRequest.id, parent.id));
      await event(tx, parent, a.approver, parent.status, "cancelled", "replaced by a higher request", { replacedBy: bid.id });
    }
  }
  const [live] = await tx.select({ id: bidRequest.id }).from(bidRequest).where(and(eq(bidRequest.lotId, bid.lotId), inArray(bidRequest.status, LIVE), ne(bidRequest.id, bid.id))).limit(1);
  if (live) throw new AppError("lotHasLiveBid");

  // ---- limits, again ----
  const failures = await limitFailures(tx, bid, l, limits);
  let override: { limitOverrideReason: string; limitOverrideBy: string } | null = null;
  if (failures.length && !bid.limitOverrideReason) {
    const reason = a.limitOverrideReason?.trim() ?? "";
    if (!a.approver || reason.length < 5) throw new LimitError(failures);
    override = { limitOverrideReason: reason, limitOverrideBy: a.approver.userId };
  }

  await tx
    .update(bidRequest)
    .set({
      status: "approved",
      accountId: a.accountId,
      bidderId: a.bidderId,
      approvedBy: a.approver?.userId ?? null,
      approvedAt: new Date(),
      autoApproved: !a.approver,
      overdueOverrideReason: overdueReason,
      titleConfirmedBy: title.exportable === "ask" ? (a.approver?.userId ?? null) : null,
      staffNote: a.staffNote,
      ...(override ?? {}),
      updatedAt: new Date(),
    })
    .where(eq(bidRequest.id, id));
  await event(tx, bid, a.approver, "requested", "approved", a.approver ? null : "automatic", { accountId: a.accountId, bidderId: a.bidderId, ...(override ? { limitOverride: failures } : {}), ...(overdueReason ? { overdueOverride: true } : {}) });
  await logAction(tx, a.approver, {
    action: a.approver ? "bid.approved" : "bid.auto_approved",
    entityType: "bid_request",
    entityId: id,
    officeId: bid.officeId,
    newValues: { lot: l.lotNumber, maxAmount: bid.maxAmount, account: acc.label, bidderId: a.bidderId, limitOverride: override?.limitOverrideReason ?? null, overdueOverride: overdueReason, titleConfirmed: title.exportable === "ask" },
  });
  const { emitWebhook } = await import("./webhooks");
  await emitWebhook(tx, "bid.approved", { bidRequestId: id, lotId: l.id, lotNumber: l.lotNumber, auction: l.auction, maxAmount: bid.maxAmount, bidType: bid.bidType, automatic: a.approver ? 0 : 1 });
  const data = { lotNumber: l.lotNumber, amount: bid.maxAmount };
  await notify(tx, [
    { userId: bid.requesterId, type: "bidApproved", data, link: `/bids/${id}`, dedupeKey: `approved:${id}:r` },
    { userId: a.bidderId, type: "bidApproved", data, link: "/bids/todo", dedupeKey: `approved:${id}:b` },
  ]);
}

/** Postgres reports the partial unique index as error 23505. */
const isUniqueViolation = (e: unknown) => {
  const code = (e as { code?: string; cause?: { code?: string } })?.code ?? (e as { cause?: { code?: string } })?.cause?.code;
  return code === "23505";
};

const approveForm = z.object({
  accountId: uuid,
  bidderId: uuid,
  titleConfirmed: z.boolean().default(false),
  limitOverrideReason: z.preprocess(emptyToNull, z.string().max(500).nullable()).default(null),
  overdueOverrideReason: z.preprocess(emptyToNull, z.string().max(500).nullable()).default(null),
  staffNote: z.preprocess(emptyToNull, z.string().max(1000).nullable()).default(null),
});

export async function approveBid(actor: Actor, id: string, input: unknown) {
  const v = parse(approveForm, input);
  parse(uuid, id);
  try {
    await db.transaction((tx) => approveInTx(tx, id, { ...v, approver: actor }));
  } catch (e) {
    if (isUniqueViolation(e)) throw new AppError("lotHasLiveBid");
    throw e;
  }
}

/**
 * Automatic approval: only up to the person's auto-approve amount, with their default account and bidder,
 * a title the directory marks exportable, a complete full cost, and no overdue payment on the account.
 * Anything else: the request waits for a manager.
 */
export async function tryAutoApprove(id: string): Promise<boolean> {
  const [bid] = await db.select().from(bidRequest).where(eq(bidRequest.id, id));
  if (!bid || bid.status !== "requested" || bid.limitOverrideReason) return false;
  const [lim] = await db.select().from(userLimit).where(eq(userLimit.userId, bid.requesterId));
  if (!lim || !lim.defaultAccountId || !lim.defaultBidderId) return false;
  if (D(lim.autoApproveAmount).lte(0) || D(bid.maxAmount).gt(lim.autoApproveAmount)) return false;
  const [l] = await db.select().from(lot).where(eq(lot.id, bid.lotId));
  if (!l) return false;
  const title = await titleRuleFor(l.titleState ?? l.state, l.titleType, today());
  if (title.exportable !== "yes") return false;
  if (!(await fullCostIsComplete(bid, l))) return false;
  try {
    await db.transaction((tx) =>
      approveInTx(tx, id, { accountId: lim.defaultAccountId!, bidderId: lim.defaultBidderId!, approver: null, titleConfirmed: false, limitOverrideReason: null, overdueOverrideReason: null, staffNote: null }),
    );
    return true;
  } catch {
    return false; // any failed check: a manager decides
  }
}

async function fullCostIsComplete(bid: Bid, l: typeof lot.$inferSelect): Promise<boolean> {
  const { loadContext, costInput } = await import("./quotes");
  const { fullCost } = await import("../costs/engine");
  const { fuelFromText } = await import("../costs/customs");
  if (!bid.clientId) return false; // no client, no price list: the cost cannot be complete
  const system: Actor = { userId: bid.clientId, name: "system", email: "", locale: "en", timeZone: "UTC", twoFactorEnabled: true, roles: [{ role: "client", officeId: bid.officeId }] };
  try {
    const input = costInput.parse({
      lotId: l.id, bid: D(bid.maxAmount).toFixed(2), auction: l.auction, state: l.state ?? "", yardName: l.yardName ?? "", titleType: l.titleType ?? "", titleState: l.titleState ?? "",
      fuel: fuelFromText(l.fuel) ?? "", engineCc: l.engineCc ?? "", steering: l.steering ?? "", year: l.year ?? "", saleDate: l.saleAt ? dateInZone(l.saleAt, l.saleTimeZone ?? "UTC") : "", bidType: bid.bidType,
    });
    const loaded = await loadContext(system, input);
    return !fullCost(loaded.ctx, D(bid.maxAmount)).incomplete;
  } catch {
    return false;
  }
}

export async function rejectBid(actor: Actor, id: string, reason: unknown) {
  const why = parse(z.string().trim().min(3).max(500), reason);
  await db.transaction(async (tx) => {
    const [bid] = await tx.select().from(bidRequest).where(eq(bidRequest.id, parse(uuid, id))).for("update");
    if (!bid || !policy.viewBid(actor, bid)) throw new NotFoundError();
    if (!policy.approveBid(actor, bid)) throw new ForbiddenError();
    if (bid.status !== "requested") throw new AppError("wrongStatus");
    await tx.update(bidRequest).set({ status: "rejected", rejectReason: why, updatedAt: new Date() }).where(eq(bidRequest.id, id));
    await event(tx, bid, actor, "requested", "rejected", why);
    await logAction(tx, actor, { action: "bid.rejected", entityType: "bid_request", entityId: id, officeId: bid.officeId, newValues: { reason: why } });
    await notify(tx, [{ userId: bid.requesterId, type: "bidRejected", data: { reason: why, amount: bid.maxAmount }, link: `/bids/${id}`, dedupeKey: `rejected:${id}` }]);
  });
}

export async function cancelBid(actor: Actor, id: string) {
  await db.transaction(async (tx) => {
    const [bid] = await tx.select().from(bidRequest).where(eq(bidRequest.id, parse(uuid, id))).for("update");
    if (!bid || !policy.viewBid(actor, bid)) throw new NotFoundError();
    if (!policy.cancelBid(actor, bid)) throw new ForbiddenError();
    if (!["draft", "requested", "approved"].includes(bid.status)) throw new AppError("wrongStatus");
    await tx.update(bidRequest).set({ status: "cancelled", updatedAt: new Date() }).where(eq(bidRequest.id, id));
    await event(tx, bid, actor, bid.status, "cancelled");
    await logAction(tx, actor, { action: "bid.cancelled", entityType: "bid_request", entityId: id, officeId: bid.officeId, oldValues: { status: bid.status } });
  });
}

// ---------------------------------------------------------------------------
// at the auction: recorded by a person, placed by a person
// ---------------------------------------------------------------------------

const amount = z.string().regex(/^\d{1,9}(\.\d{1,2})?$/).refine((v) => Number(v) > 0);

async function alertOverLimit(tx: Tx, bid: Bid, lotNumber: string, actual: string, kind: "placed" | "final") {
  const to = await approvers(tx, bid.officeId);
  const items: NewNotification[] = to.map((userId) => ({ userId, type: "bidOverLimit", data: { lotNumber, max: bid.maxAmount, actual, kind }, link: `/bids/${bid.id}`, dedupeKey: `over:${bid.id}:${kind}:${userId}` }));
  await notify(tx, items);
}

/** approved -> placed. Only the assigned bidder, who placed it on the auction's own site with their own login. */
export async function recordPlaced(actor: Actor, id: string, placed: unknown) {
  const v = parse(amount, placed);
  await db.transaction(async (tx) => {
    const [bid] = await tx.select().from(bidRequest).where(eq(bidRequest.id, parse(uuid, id))).for("update");
    if (!bid || !policy.viewBid(actor, bid)) throw new NotFoundError();
    if (!policy.recordPlaced(actor, bid)) throw new ForbiddenError();
    if (bid.status !== "approved") throw new AppError("wrongStatus");
    const [auth] = await tx.select({ status: authorisedBidder.status }).from(authorisedBidder).where(and(eq(authorisedBidder.accountId, bid.accountId!), eq(authorisedBidder.userId, actor.userId)));
    if (!auth || auth.status !== "confirmed") throw new AppError("bidderNotAuthorised");
    const over = D(v).gt(bid.maxAmount);
    await tx.update(bidRequest).set({ status: "placed", placedAmount: v, placedAt: new Date(), overLimit: over, updatedAt: new Date() }).where(eq(bidRequest.id, id));
    await event(tx, bid, actor, "approved", "placed", null, { placedAmount: v, overLimit: over });
    await logAction(tx, actor, { action: "bid.placed", entityType: "bid_request", entityId: id, officeId: bid.officeId, newValues: { placedAmount: v, approvedMax: bid.maxAmount, overLimit: over } });
    if (over) {
      const [l] = await tx.select({ lotNumber: lot.lotNumber }).from(lot).where(eq(lot.id, bid.lotId));
      await alertOverLimit(tx, bid, l!.lotNumber, v, "placed");
    }
  });
}

async function loadForResult(tx: Tx, actor: Actor, id: string, from: BidStatus[]) {
  const [bid] = await tx.select().from(bidRequest).where(eq(bidRequest.id, parse(uuid, id))).for("update");
  if (!bid || !policy.viewBid(actor, bid)) throw new NotFoundError();
  if (!policy.recordResult(actor, bid)) throw new ForbiddenError();
  if (!from.includes(bid.status)) throw new AppError("wrongStatus");
  return bid;
}

export async function recordAwaitingSeller(actor: Actor, id: string) {
  await db.transaction(async (tx) => {
    const bid = await loadForResult(tx, actor, id, ["placed"]);
    await tx.update(bidRequest).set({ status: "awaiting_seller", updatedAt: new Date() }).where(eq(bidRequest.id, id));
    await event(tx, bid, actor, "placed", "awaiting_seller");
  });
}

export async function recordLost(actor: Actor, id: string) {
  await db.transaction(async (tx) => {
    const bid = await loadForResult(tx, actor, id, ["placed", "awaiting_seller"]);
    await tx.update(bidRequest).set({ status: "lost", updatedAt: new Date() }).where(eq(bidRequest.id, id));
    await event(tx, bid, actor, bid.status, "lost");
    await logAction(tx, actor, { action: "bid.lost", entityType: "bid_request", entityId: id, officeId: bid.officeId });
  });
}

/** placed or awaiting seller -> won. The final price is required. Creates the purchase with its payment deadline. */
export async function recordWon(actor: Actor, id: string, finalPrice: unknown): Promise<string> {
  const purchaseId = await recordWonTx(actor, id, finalPrice);
  // the estimate the purchase is later compared with; a missing price list must never undo the win
  const { attachEstimate } = await import("./purchases");
  await attachEstimate(purchaseId).catch((e) => console.error("estimate:", e instanceof Error ? e.message : e));
  // an automatic invoice, if the owner switched it on; a failure here must not undo the win
  const { autoInvoiceForPurchase } = await import("./invoices");
  await autoInvoiceForPurchase(purchaseId).catch((e) => console.error("auto-invoice:", e instanceof Error ? e.message : e));
  return purchaseId;
}

async function recordWonTx(actor: Actor, id: string, finalPrice: unknown): Promise<string> {
  const v = parse(amount, finalPrice);
  return db.transaction(async (tx) => {
    const bid = await loadForResult(tx, actor, id, ["placed", "awaiting_seller"]);
    const [l] = await tx.select().from(lot).where(eq(lot.id, bid.lotId));
    const [acc] = await tx.select().from(auctionAccount).where(eq(auctionAccount.id, bid.accountId!));
    if (!l || !acc || acc.paymentDeadlineDays === null) throw new AppError("accountDeadlineNotSet");
    const over = D(v).gt(bid.maxAmount);
    await tx.update(bidRequest).set({ status: "won", finalPrice: v, overLimit: bid.overLimit || over, updatedAt: new Date() }).where(eq(bidRequest.id, id));
    await event(tx, bid, actor, bid.status, "won", null, { finalPrice: v, overLimit: over });

    // 7.6: N business days after the sale date in the yard's time zone
    const [y] = l.yardId ? await tx.select({ timeZone: yard.timeZone }).from(yard).where(eq(yard.id, l.yardId)) : [];
    const zone = y?.timeZone ?? l.saleTimeZone ?? "America/New_York";
    const { saleDate, due } = paymentDeadline(l.saleAt ?? new Date(), zone, acc.paymentDeadlineDays);

    // auction fees at the final price, if the owner's tables cover it
    const fees = await applicableFeeTables({ auction: l.auction, feeTier: acc.feeTier ?? "", paymentMethod: "", bidType: bid.bidType, on: today() }, tx);
    const parts = fees.fees.map((t) => feeFor(t.steps, D(v)));
    const auctionFees = parts.length && parts.every((p) => p !== null) ? toDb(sum(parts)) : null;

    const [p] = await tx
      .insert(purchase)
      .values({ bidRequestId: id, lotId: bid.lotId, accountId: bid.accountId!, requesterId: bid.requesterId, clientId: bid.clientId, officeId: bid.officeId, amount: v, auctionFees, saleDate, paymentDeadline: due })
      .returning({ id: purchase.id });
    await logAction(tx, actor, { action: "bid.won", entityType: "bid_request", entityId: id, officeId: bid.officeId, newValues: { finalPrice: v, approvedMax: bid.maxAmount, overLimit: over, purchaseId: p!.id, paymentDeadline: due } });
    const data = { lotNumber: l.lotNumber, amount: v };
    await notify(tx, [...new Set([bid.requesterId, bid.clientId].filter((u): u is string => !!u))].map((userId) => ({ userId, type: "bidWon" as const, data, link: `/bids/${id}`, dedupeKey: `won:${id}:${userId}` })));
    if (over) await alertOverLimit(tx, bid, l.lotNumber, v, "final");
    const { emitWebhook } = await import("./webhooks");
    await emitWebhook(tx, "bid.won", { bidRequestId: id, purchaseId: p!.id, lotId: l.id, lotNumber: l.lotNumber, auction: l.auction, finalPrice: v, paymentDeadline: due });
    return p!.id;
  });
}

/**
 * System job. requested: expires when the sale time has passed.
 * approved: expires 24 hours after the sale, so a live bid can still be recorded.
 */
export async function expireBids(now = new Date()): Promise<number> {
  const due = await db
    .select({ id: bidRequest.id, status: bidRequest.status })
    .from(bidRequest)
    .innerJoin(lot, eq(lot.id, bidRequest.lotId))
    .where(or(and(eq(bidRequest.status, "requested"), lt(lot.saleAt, now)), and(eq(bidRequest.status, "approved"), lt(lot.saleAt, new Date(now.getTime() - 24 * 3600000)))));
  let n = 0;
  for (const d of due) {
    await db.transaction(async (tx) => {
      const [bid] = await tx.select().from(bidRequest).where(eq(bidRequest.id, d.id)).for("update");
      if (!bid || bid.status !== d.status) return;
      await tx.update(bidRequest).set({ status: "expired", updatedAt: new Date() }).where(eq(bidRequest.id, d.id));
      await event(tx, bid, null, bid.status, "expired");
      n++;
    });
  }
  return n;
}

// ---------------------------------------------------------------------------
// reading
// ---------------------------------------------------------------------------

const listColumns = {
  id: bidRequest.id,
  status: bidRequest.status,
  maxAmount: bidRequest.maxAmount,
  bidType: bidRequest.bidType,
  overLimit: bidRequest.overLimit,
  placedAmount: bidRequest.placedAmount,
  finalPrice: bidRequest.finalPrice,
  createdAt: bidRequest.createdAt,
  requesterId: bidRequest.requesterId,
  clientId: bidRequest.clientId,
  bidderId: bidRequest.bidderId,
  officeId: bidRequest.officeId,
  accountId: bidRequest.accountId,
  note: bidRequest.note,
  lotId: lot.id,
  lotNumber: lot.lotNumber,
  auction: lot.auction,
  year: lot.year,
  make: lot.make,
  model: lot.model,
  saleAt: lot.saleAt,
  link: lot.link,
  requesterName: user.name,
};

export type BidScope = "mine" | "office" | "approvals" | "todo";

export async function listBids(actor: Actor, scope: BidScope) {
  const offices = [...new Set(actor.roles.filter((r) => r.role !== "client" && r.officeId).map((r) => r.officeId as string))];
  let where;
  if (scope === "mine") where = or(eq(bidRequest.requesterId, actor.userId), eq(bidRequest.clientId, actor.userId));
  else if (scope === "todo") {
    if (!policy.seeBidderList(actor)) throw new ForbiddenError();
    where = and(eq(bidRequest.bidderId, actor.userId), inArray(bidRequest.status, LIVE));
  } else {
    if (scope === "approvals" && !policy.seeApprovals(actor)) throw new ForbiddenError();
    if (scope === "office" && !isStaff(actor)) throw new ForbiddenError();
    const inScope = isOwner(actor) ? undefined : offices.length ? inArray(bidRequest.officeId, offices) : sql`false`;
    where = scope === "approvals" ? and(eq(bidRequest.status, "requested"), inScope) : and(ne(bidRequest.status, "draft"), inScope);
  }
  const rows = await db
    .select(listColumns)
    .from(bidRequest)
    .innerJoin(lot, eq(lot.id, bidRequest.lotId))
    .innerJoin(user, eq(user.id, bidRequest.requesterId))
    .where(where)
    .orderBy(scope === "todo" || scope === "approvals" ? asc(sql`coalesce(${lot.saleAt}, 'infinity'::timestamptz)`) : desc(bidRequest.createdAt))
    .limit(200);
  const accounts = scope === "todo" && rows.length ? await db.select({ id: auctionAccount.id, label: auctionAccount.label }).from(auctionAccount).where(inArray(auctionAccount.id, rows.map((r) => r.accountId).filter((x): x is string => !!x))) : [];
  const staff = policy.seeBidStaffFields(actor);
  return rows.map(({ accountId, bidderId, ...r }) => ({ ...r, ...(staff ? { accountLabel: accounts.find((a) => a.id === accountId)?.label ?? null, bidderId } : {}) }));
}

export async function getBid(actor: Actor, id: string) {
  if (!uuid.safeParse(id).success) throw new NotFoundError();
  const [bid] = await db.select().from(bidRequest).where(eq(bidRequest.id, id));
  if (!bid || !policy.viewBid(actor, bid)) throw new NotFoundError();
  const [l] = await db.select().from(lot).where(eq(lot.id, bid.lotId));
  const [requester] = await db.select({ name: user.name }).from(user).where(eq(user.id, bid.requesterId));
  const events = await db.select().from(bidEvent).where(eq(bidEvent.bidRequestId, id)).orderBy(asc(bidEvent.at));
  const staff = policy.seeBidStaffFields(actor);
  // what everybody who may open the request sees
  const view = {
    id: bid.id, status: bid.status, maxAmount: bid.maxAmount, currency: bid.currency, bidType: bid.bidType, note: bid.note, parentId: bid.parentId,
    placedAmount: bid.placedAmount, finalPrice: bid.finalPrice, overLimit: bid.overLimit, rejectReason: bid.rejectReason, createdAt: bid.createdAt,
    requesterId: bid.requesterId, requesterName: staff || bid.requesterId === actor.userId ? (requester?.name ?? "") : "", clientId: bid.clientId, officeId: bid.officeId, autoApproved: bid.autoApproved,
    lot: { id: l!.id, lotNumber: l!.lotNumber, auction: l!.auction, year: l!.year, make: l!.make, model: l!.model, saleAt: l!.saleAt, state: l!.state, titleType: l!.titleType, titleState: l!.titleState, link: l!.link },
    events: events.map((e) => ({ at: e.at, actorName: staff ? e.actorName : null, fromStatus: e.fromStatus, toStatus: e.toStatus, note: staff || e.toStatus === "rejected" ? e.note : null })),
  };
  if (!staff) return { staff: false as const, bid: view };
  const [acc] = bid.accountId ? await db.select({ id: auctionAccount.id, label: auctionAccount.label }).from(auctionAccount).where(eq(auctionAccount.id, bid.accountId)) : [];
  const [bidder] = bid.bidderId ? await db.select({ name: user.name }).from(user).where(eq(user.id, bid.bidderId)) : [];
  const [client] = bid.clientId ? await db.select({ name: user.name }).from(user).where(eq(user.id, bid.clientId)) : [];
  const [p] = await db.select({ id: purchase.id }).from(purchase).where(eq(purchase.bidRequestId, id));
  return {
    staff: true as const,
    bid: { ...view, bidderId: bid.bidderId, account: acc ?? null, bidderName: bidder?.name ?? null, clientName: client?.name ?? null, staffNote: bid.staffNote, limitOverrideReason: bid.limitOverrideReason, overdueOverrideReason: bid.overdueOverrideReason, titleConfirmed: !!bid.titleConfirmedBy, purchaseId: p?.id ?? null },
  };
}

/** What a manager needs to decide: limits now, title rule, usable accounts with their authorised bidders, the queue for the lot. */
export async function approvalContext(actor: Actor, id: string) {
  const [bid] = await db.select().from(bidRequest).where(eq(bidRequest.id, id));
  if (!bid || !policy.viewBid(actor, bid) || !policy.approveBid(actor, bid)) throw new NotFoundError();
  const [l] = await db.select().from(lot).where(eq(lot.id, bid.lotId));
  const failures = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(userLimit).where(eq(userLimit.userId, bid.requesterId));
    const limits: LimitValues | null = row ? { ...EMPTY_LIMITS, ...row, allowedAuctions: row.allowedAuctions as LimitValues["allowedAuctions"], bidTypes: row.bidTypes as LimitValues["bidTypes"] } : null;
    const usage = await usageOf(tx, bid.requesterId, bid.id);
    return { usage, failures: checkLimits(limits, { amount: bid.maxAmount, auction: l!.auction, state: l!.state, bidType: bid.bidType, ...usage, today: today() }, { isOwner: await requesterIsOwner(tx, bid.requesterId) }) };
  });
  const title = await titleRuleFor(l!.titleState ?? l!.state, l!.titleType, today());
  const accounts = (await db.select().from(auctionAccount).where(and(sql`${auctionAccount.auction} = ${l!.auction}`, eq(auctionAccount.active, true))).orderBy(asc(auctionAccount.label))).filter((a) => isOwner(actor) || policy.viewAccount(actor, a));
  const bidders = accounts.length
    ? await db
        .select({ accountId: authorisedBidder.accountId, userId: authorisedBidder.userId, name: user.name })
        .from(authorisedBidder)
        .innerJoin(user, eq(user.id, authorisedBidder.userId))
        .where(and(inArray(authorisedBidder.accountId, accounts.map((a) => a.id)), eq(authorisedBidder.status, "confirmed"), eq(user.status, "active")))
    : [];
  const options = [];
  for (const a of accounts) {
    options.push({ id: a.id, label: a.label, overdue: await accountIsOverdue(db, a.id), deadlineNotSet: a.paymentDeadlineDays === null, bidders: bidders.filter((b) => b.accountId === a.id).map((b) => ({ userId: b.userId, name: b.name })) });
  }
  return { ...failures, title, accounts: options, overridden: !!bid.limitOverrideReason, selfApprovalBlocked: actor.userId === bid.requesterId && !(await getSettings()).allowSelfApproval };
}

/** The live bid on a lot (if any) and the requests waiting behind it, oldest first. */
export async function lotBidQueue(actor: Actor, lotId: string) {
  const rows = await db
    .select({ id: bidRequest.id, status: bidRequest.status, maxAmount: bidRequest.maxAmount, createdAt: bidRequest.createdAt, requesterId: bidRequest.requesterId, clientId: bidRequest.clientId, bidderId: bidRequest.bidderId, officeId: bidRequest.officeId, requesterName: user.name })
    .from(bidRequest)
    .innerJoin(user, eq(user.id, bidRequest.requesterId))
    .where(and(eq(bidRequest.lotId, lotId), inArray(bidRequest.status, ["requested", ...LIVE])))
    .orderBy(asc(bidRequest.createdAt));
  const live = rows.some((r) => LIVE.includes(r.status));
  // a person sees their own requests in full, and for others only that a place in the queue is taken
  const staffView = policy.seeBidStaffFields(actor);
  const visible = rows.map((r, i) => (policy.viewBid(actor, r) ? { id: r.id, status: r.status, maxAmount: r.maxAmount, requesterName: staffView || r.requesterId === actor.userId ? r.requesterName : "", position: i + 1, own: true as const } : { id: null, status: r.status, maxAmount: null, requesterName: null, position: i + 1, own: false as const }));
  return { live, queue: visible };
}
