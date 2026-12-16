import Decimal from "decimal.js";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { diff, logAction } from "../audit/log";
import { db } from "../db/client";
import { AUCTIONS, BID_TYPES, user, userLimit } from "../db/schema";
import { type Actor, policy } from "../policy";
import { emptyToNull, loadTarget, parse, uuid } from "./common";

const money = z.preprocess(
  emptyToNull,
  z
    .string()
    .regex(/^\d{1,12}(\.\d{1,4})?$/)
    .nullable(),
);
const count = z.preprocess((v) => (v === "" || v === undefined || v === null ? null : Number(v)), z.number().int().min(0).max(100000).nullable());
const list = <T extends z.ZodType>(item: T) => z.preprocess((v) => (Array.isArray(v) && v.length === 0 ? null : (v ?? null)), z.array(item).nullable());

export const limitInput = z.object({
  maxBidPerLot: money,
  maxActiveBids: count,
  maxUnpaidPurchases: count,
  maxExposure: money,
  allowedAuctions: list(z.enum(AUCTIONS)),
  allowedStates: list(z.string().regex(/^[A-Z]{2}$/)),
  bidTypes: list(z.enum(BID_TYPES)),
  autoApproveAmount: z.preprocess((v) => (v === "" || v == null ? "0" : v), z.string().regex(/^\d{1,12}(\.\d{1,4})?$/)),
  validUntil: z.preprocess(emptyToNull, z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable()),
  defaultAccountId: z.preprocess(emptyToNull, z.string().uuid().nullable()).default(null),
  defaultBidderId: z.preprocess(emptyToNull, z.string().uuid().nullable()).default(null),
});
export type LimitValues = z.infer<typeof limitInput>;

export const EMPTY_LIMITS: LimitValues = {
  maxBidPerLot: null,
  maxActiveBids: null,
  maxUnpaidPurchases: null,
  maxExposure: null,
  allowedAuctions: null,
  allowedStates: null,
  bidTypes: null,
  autoApproveAmount: "0",
  validUntil: null,
  defaultAccountId: null,
  defaultBidderId: null,
};

const norm = (v: string | null) => (v === null ? null : new Decimal(v).toFixed(4));

function fromRow(r: typeof userLimit.$inferSelect | undefined): LimitValues {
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

export async function getLimits(actor: Actor, userId: string): Promise<LimitValues> {
  if (!uuid.safeParse(userId).success) throw new NotFoundError();
  const target = await loadTarget(userId);
  if (!policy.viewLimits(actor, target)) throw new NotFoundError();
  const [row] = await db.select().from(userLimit).where(eq(userLimit.userId, userId));
  return fromRow(row);
}

export async function setLimits(actor: Actor, userId: string, input: unknown) {
  if (!policy.editLimits(actor)) throw new ForbiddenError();
  const v = parse(limitInput, input);
  const next: LimitValues = {
    ...v,
    maxBidPerLot: norm(v.maxBidPerLot),
    maxExposure: norm(v.maxExposure),
    autoApproveAmount: norm(v.autoApproveAmount)!,
    allowedStates: v.allowedStates ? [...new Set(v.allowedStates)].sort() : null,
  };
  const target = await loadTarget(parse(uuid, userId));
  await db.transaction(async (tx) => {
    const [exists] = await tx.select({ id: user.id }).from(user).where(eq(user.id, userId));
    if (!exists) throw new NotFoundError();
    const [row] = await tx.select().from(userLimit).where(eq(userLimit.userId, userId)).for("update");
    const before = fromRow(row);
    const d = diff(before, next);
    if (!d.changed && row) return;
    await tx
      .insert(userLimit)
      .values({ userId, ...next, updatedAt: new Date() })
      .onConflictDoUpdate({ target: userLimit.userId, set: { ...next, updatedAt: new Date() } });
    await logAction(tx, actor, {
      action: "limit.changed",
      entityType: "user_limit",
      entityId: userId,
      officeId: target.roles.find((r) => r.officeId)?.officeId ?? null,
      oldValues: d.oldValues,
      newValues: d.newValues,
    });
  });
}

// ---------------------------------------------------------------------------
// Pure limit check. Used from Phase 4 on (request and approval). Kept here so the
// rule "a missing limit blocks" is written and tested once.
// ---------------------------------------------------------------------------

export type LimitRequest = {
  amount: string;
  auction: string;
  state: string | null;
  bidType: string;
  /** current usage, not counting this request */
  activeBids: number;
  unpaidPurchases: number;
  exposure: string;
  today: string; // YYYY-MM-DD
};

export type LimitFailure = {
  limit: "maxBidPerLot" | "maxActiveBids" | "maxUnpaidPurchases" | "maxExposure" | "allowedAuctions" | "allowedStates" | "bidTypes" | "validUntil";
  reason: "notSet" | "exceeded" | "notAllowed" | "expired";
  /** how far over, for "exceeded" */
  by?: string;
  limitValue?: string;
};

export function checkLimits(limits: LimitValues | null, req: LimitRequest, opts: { isOwner: boolean }): LimitFailure[] {
  if (opts.isOwner) return [];
  const l = limits ?? EMPTY_LIMITS;
  const out: LimitFailure[] = [];
  const amount = new Decimal(req.amount);

  const over = (limit: LimitFailure["limit"], value: Decimal, max: string | number | null) => {
    if (max === null) return out.push({ limit, reason: "notSet" });
    const m = new Decimal(max);
    if (value.gt(m)) out.push({ limit, reason: "exceeded", by: value.minus(m).toString(), limitValue: m.toString() });
  };
  over("maxBidPerLot", amount, l.maxBidPerLot);
  over("maxActiveBids", new Decimal(req.activeBids + 1), l.maxActiveBids);
  // a new bid can become one more unpaid purchase
  over("maxUnpaidPurchases", new Decimal(req.unpaidPurchases + 1), l.maxUnpaidPurchases);
  over("maxExposure", new Decimal(req.exposure).plus(amount), l.maxExposure);

  const inList = (limit: LimitFailure["limit"], value: string | null, allowed: readonly string[] | null) => {
    if (allowed === null) return out.push({ limit, reason: "notSet" });
    if (value === null || !allowed.includes(value)) out.push({ limit, reason: "notAllowed" });
  };
  inList("allowedAuctions", req.auction, l.allowedAuctions);
  inList("allowedStates", req.state, l.allowedStates);
  inList("bidTypes", req.bidType, l.bidTypes);

  if (l.validUntil === null) out.push({ limit: "validUntil", reason: "notSet" });
  else if (req.today > l.validUntil) out.push({ limit: "validUntil", reason: "expired", limitValue: l.validUntil });
  return out;
}
