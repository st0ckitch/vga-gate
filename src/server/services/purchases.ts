import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { D } from "@/lib/money";
import { logAction } from "../audit/log";
import { db } from "../db/client";
import { auctionAccount, lot, purchase, purchaseCost, purchaseEvent, PURCHASE_STAGES, quote, roleAssignment, user } from "../db/schema";
import { type Actor, isOwner, isStaff, policy } from "../policy";
import { emptyToNull, parse, uuid } from "./common";
import { documentsFor, storeUpload } from "./documents";
import { today } from "./cost-tables";
import { type NewNotification, notify } from "./notifications";

const listColumns = {
  id: purchase.id,
  amount: purchase.amount,
  auctionFees: purchase.auctionFees,
  currency: purchase.currency,
  saleDate: purchase.saleDate,
  paymentDeadline: purchase.paymentDeadline,
  paidAt: purchase.paidAt,
  stage: purchase.stage,
  clientId: purchase.clientId,
  requesterId: purchase.requesterId,
  officeId: purchase.officeId,
  accountId: purchase.accountId,
  lotId: lot.id,
  lotNumber: lot.lotNumber,
  auction: lot.auction,
  year: lot.year,
  make: lot.make,
  model: lot.model,
  vin: lot.vin,
};

export type PayState = "paid" | "overdue" | "dueToday" | "due";
export const payState = (p: { paidAt: Date | null; paymentDeadline: string }, on = today()): PayState => (p.paidAt ? "paid" : p.paymentDeadline < on ? "overdue" : p.paymentDeadline === on ? "dueToday" : "due");

/** Staff: purchases of their offices. A client: their own. Account and buyer details are for staff only. */
export async function listPurchases(actor: Actor) {
  if (!policy.seePurchases(actor)) throw new ForbiddenError();
  const offices = [...new Set(actor.roles.filter((r) => r.role !== "client" && r.officeId).map((r) => r.officeId as string))];
  const own = or(eq(purchase.clientId, actor.userId), eq(purchase.requesterId, actor.userId));
  const where = isOwner(actor) ? undefined : offices.length ? or(inArray(purchase.officeId, offices), own) : own;
  const rows = await db.select(listColumns).from(purchase).innerJoin(lot, eq(lot.id, purchase.lotId)).where(where).orderBy(asc(sql`${purchase.paidAt} is not null`), asc(purchase.paymentDeadline), desc(purchase.createdAt)).limit(300);
  const staff = isStaff(actor);
  const accounts = staff && rows.length ? await db.select({ id: auctionAccount.id, label: auctionAccount.label }).from(auctionAccount).where(inArray(auctionAccount.id, rows.map((r) => r.accountId))) : [];
  // account and auction fees are staff fields: for a client the keys are not there at all
  return rows.map(({ accountId, auctionFees, ...r }) => ({ ...r, state: payState(r), canManage: policy.managePurchase(actor, r), ...(staff ? { auctionFees, accountLabel: accounts.find((a) => a.id === accountId)?.label ?? null } : {}) }));
}

/** won -> paid to auction. Lifts the exposure and the overdue block. */
export async function markPaid(actor: Actor, id: string, paid: boolean) {
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(purchase).where(eq(purchase.id, parse(uuid, id))).for("update");
    if (!p || !policy.viewPurchase(actor, p)) throw new NotFoundError();
    if (!policy.managePurchase(actor, p)) throw new ForbiddenError();
    if (!!p.paidAt === paid) return;
    await tx
      .update(purchase)
      .set({ paidAt: paid ? new Date() : null, paidBy: paid ? actor.userId : null, stage: paid && p.stage === "won" ? "paid_to_auction" : !paid && p.stage === "paid_to_auction" ? "won" : p.stage, updatedAt: new Date() })
      .where(eq(purchase.id, id));
    await logAction(tx, actor, { action: paid ? "purchase.paid" : "purchase.unpaid", entityType: "purchase", entityId: id, officeId: p.officeId, oldValues: { paidAt: p.paidAt?.toISOString() ?? null }, newValues: { amount: p.amount } });
  });
}

/** For the health panel of an account. */
export async function accountPayments(accountId: string, on = today()) {
  const rows = await db.select({ paymentDeadline: purchase.paymentDeadline, amount: purchase.amount }).from(purchase).where(and(eq(purchase.accountId, accountId), isNull(purchase.paidAt)));
  return { due: rows.filter((r) => r.paymentDeadline >= on).length, overdue: rows.filter((r) => r.paymentDeadline < on).length };
}

/**
 * Payment alerts (5.7): two days before the deadline, on the day, and every day while overdue.
 * They go to the accountants and managers of the office and to the owners. One alert per person, purchase and day.
 */
export async function sendPaymentAlerts(on = today()): Promise<number> {
  const inTwoDays = new Date(Date.parse(on + "T00:00:00Z") + 2 * 86400000).toISOString().slice(0, 10);
  const rows = await db
    .select({ id: purchase.id, officeId: purchase.officeId, paymentDeadline: purchase.paymentDeadline, amount: purchase.amount, lotNumber: lot.lotNumber })
    .from(purchase)
    .innerJoin(lot, eq(lot.id, purchase.lotId))
    .where(and(isNull(purchase.paidAt), lte(purchase.paymentDeadline, inTwoDays)));
  const items: NewNotification[] = [];
  for (const p of rows) {
    const kind = p.paymentDeadline < on ? "paymentOverdue" : p.paymentDeadline === on || p.paymentDeadline === inTwoDays ? "paymentDue" : null;
    if (!kind) continue; // tomorrow: no alert, as specified
    const people = await db
      .selectDistinct({ userId: roleAssignment.userId })
      .from(roleAssignment)
      .innerJoin(user, eq(user.id, roleAssignment.userId))
      .where(and(eq(user.status, "active"), or(eq(roleAssignment.role, "owner"), p.officeId ? and(inArray(roleAssignment.role, ["accountant", "manager"]), eq(roleAssignment.officeId, p.officeId)) : sql`false`)));
    for (const person of people) {
      items.push({ userId: person.userId, type: kind, data: { lotNumber: p.lotNumber, amount: p.amount, dueAt: p.paymentDeadline + "T12:00:00Z", due: p.paymentDeadline }, link: "/purchases", dedupeKey: `${kind}:${p.id}:${person.userId}:${on}` });
    }
  }
  await notify(db, items);
  return items.length;
}

// ---------------------------------------------------------------------------
// delivery (5.7)
// ---------------------------------------------------------------------------

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const text = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max).nullable());

/**
 * One purchase with its stages, files, shipping details and (for staff) the real cost next to the estimate.
 * A client gets their own purchase without the account, without cost prices and without staff notes.
 */
export async function getPurchase(actor: Actor, id: string) {
  if (!uuid.safeParse(id).success) throw new NotFoundError();
  const [p] = await db.select().from(purchase).where(eq(purchase.id, id));
  if (!p || !policy.viewPurchase(actor, p)) throw new NotFoundError();
  const staff = isStaff(actor);
  const [l] = await db.select().from(lot).where(eq(lot.id, p.lotId));
  const events = await db.select().from(purchaseEvent).where(eq(purchaseEvent.purchaseId, id)).orderBy(asc(purchaseEvent.createdAt));
  // a client gets only the files staff marked for them: an auction invoice can show the buyer number
  const files = await documentsFor("purchase_event", events.map((e) => e.id));
  const base = {
    id: p.id, lotId: p.lotId, bidRequestId: p.bidRequestId, lotNumber: l!.lotNumber, auction: l!.auction, car: [l!.year, l!.make, l!.model].filter(Boolean).join(" "), vin: l!.vin,
    amount: p.amount, currency: p.currency, saleDate: p.saleDate, paymentDeadline: p.paymentDeadline, paidAt: p.paidAt, state: payState(p), stage: p.stage,
    containerNumber: p.containerNumber, shippingLine: p.shippingLine, trackingLink: p.trackingLink, titleReceivedAt: p.titleReceivedAt, clientId: p.clientId, officeId: p.officeId,
    events: events.map((e) => ({ id: e.id, stage: e.stage, happenedOn: e.happenedOn, note: staff ? e.note : null, actorName: staff ? e.actorName : null, files: files.filter((f) => f.ownerId === e.id && (staff || f.clientVisible)) })),
    canManage: policy.managePurchase(actor, p),
  };
  if (!staff) return { staff: false as const, purchase: base };
  const [acc] = await db.select({ label: auctionAccount.label }).from(auctionAccount).where(eq(auctionAccount.id, p.accountId));
  const [q] = p.quoteId ? await db.select().from(quote).where(eq(quote.id, p.quoteId)) : [];
  const real = await db.select().from(purchaseCost).where(eq(purchaseCost.purchaseId, id)).orderBy(asc(purchaseCost.createdAt));
  // estimate and real cost, line by line, matched on the line key
  const estimate = (q?.lines ?? []).map((line) => ({ key: line.key, label: line.label, currency: line.currency, estimate: line.cost ?? line.amount, real: real.find((r) => r.key === line.key)?.amount ?? null }));
  const extra = real.filter((r) => !estimate.some((e) => e.key === r.key)).map((r) => ({ key: r.key, label: r.label, currency: r.currency, estimate: null as string | null, real: r.amount }));
  return { staff: true as const, purchase: { ...base, accountLabel: acc?.label ?? null, auctionFees: p.auctionFees, quoteId: p.quoteId, costs: [...estimate, ...extra] } };
}

const stageInput = z.object({ stage: z.enum(PURCHASE_STAGES), happenedOn: day, note: text(1000), filesForClient: z.boolean().default(false) });

/** Each change stores date, person, note and files. Moving to "paid to auction" also marks the purchase as paid. */
export async function setPurchaseStage(actor: Actor, id: string, input: unknown, files: File[] = []) {
  const v = parse(stageInput, input);
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(purchase).where(eq(purchase.id, parse(uuid, id))).for("update");
    if (!p || !policy.viewPurchase(actor, p)) throw new NotFoundError();
    if (!policy.managePurchase(actor, p)) throw new ForbiddenError();
    const paidNow = v.stage !== "won" && !p.paidAt;
    await tx.update(purchase).set({ stage: v.stage, ...(paidNow ? { paidAt: new Date(), paidBy: actor.userId } : {}), updatedAt: new Date() }).where(eq(purchase.id, id));
    const [ev] = await tx.insert(purchaseEvent).values({ purchaseId: id, stage: v.stage, happenedOn: v.happenedOn, note: v.note, actorId: actor.userId, actorName: actor.name }).returning({ id: purchaseEvent.id });
    for (const f of files) await storeUpload(tx, actor, { type: "purchase_event", id: ev!.id }, f, "any", v.filesForClient);
    await logAction(tx, actor, { action: "purchase.stage_changed", entityType: "purchase", entityId: id, officeId: p.officeId, oldValues: { stage: p.stage }, newValues: { stage: v.stage, happenedOn: v.happenedOn, files: files.length, filesForClient: v.filesForClient } });
    const { emitWebhook } = await import("./webhooks");
    await emitWebhook(tx, "purchase.stage_changed", { purchaseId: id, lotId: p.lotId, stage: v.stage, previousStage: p.stage, happenedOn: v.happenedOn });
    if (p.clientId && p.stage !== v.stage) {
      await notify(tx, [{ userId: p.clientId, type: "purchaseStage", data: { stage: v.stage }, link: `/purchases/${id}`, dedupeKey: `stage:${id}:${ev!.id}` }]);
    }
  });
}

const shippingInput = z.object({
  containerNumber: text(40),
  shippingLine: text(80),
  trackingLink: z.preprocess(emptyToNull, z.string().url().startsWith("https://").max(500).nullable()),
  titleReceived: z.boolean(),
});

export async function setShipping(actor: Actor, id: string, input: unknown) {
  const v = parse(shippingInput, input);
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(purchase).where(eq(purchase.id, parse(uuid, id))).for("update");
    if (!p || !policy.viewPurchase(actor, p)) throw new NotFoundError();
    if (!policy.managePurchase(actor, p)) throw new ForbiddenError();
    const titleReceivedAt = v.titleReceived ? (p.titleReceivedAt ?? new Date()) : null;
    await tx.update(purchase).set({ containerNumber: v.containerNumber, shippingLine: v.shippingLine, trackingLink: v.trackingLink, titleReceivedAt, updatedAt: new Date() }).where(eq(purchase.id, id));
    await logAction(tx, actor, { action: "purchase.shipping_changed", entityType: "purchase", entityId: id, officeId: p.officeId, newValues: { ...v } });
  });
}

const costInput = z.object({ key: z.string().min(1).max(80), label: z.string().trim().min(1).max(120), amount: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/), currency: z.enum(["USD", "GEL"]), note: text(300) });

/** The real cost of one line. Saving the same line again replaces the amount. */
export async function setRealCost(actor: Actor, id: string, input: unknown) {
  const v = parse(costInput, input);
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(purchase).where(eq(purchase.id, parse(uuid, id)));
    if (!p || !policy.viewPurchase(actor, p)) throw new NotFoundError();
    if (!policy.managePurchase(actor, p)) throw new ForbiddenError();
    await tx
      .insert(purchaseCost)
      .values({ purchaseId: id, ...v, enteredBy: actor.userId })
      .onConflictDoUpdate({ target: [purchaseCost.purchaseId, purchaseCost.key], set: { amount: v.amount, currency: v.currency, label: v.label, note: v.note, enteredBy: actor.userId } });
    await logAction(tx, actor, { action: "purchase.real_cost", entityType: "purchase", entityId: id, officeId: p.officeId, newValues: v });
  });
}

/**
 * Freezes the estimate for a purchase right after the win: the full cost at the final price, from the
 * client's price list. It is what the real cost is later compared with, and where the invoice lines come from.
 */
export async function attachEstimate(purchaseId: string): Promise<string | null> {
  const [p] = await db.select().from(purchase).where(eq(purchase.id, purchaseId));
  if (!p || p.quoteId) return p?.quoteId ?? null;
  const { inputFromLot, saveQuote } = await import("./quotes");
  const fromLot = await inputFromLot(p.lotId);
  if (!fromLot) return null;
  let quoteId: string | null = null;
  try {
    if (p.clientId) {
      const client: Actor = { userId: p.clientId, name: "", email: "", locale: "en", timeZone: "UTC", twoFactorEnabled: true, roles: [{ role: "client", officeId: p.officeId }] };
      quoteId = await saveQuote(client, { ...fromLot, bid: D(p.amount).toFixed(2) });
    }
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
  }
  if (!quoteId) {
    // no client: use the newest quote somebody saved for this lot, if there is one
    const [q] = await db.select({ id: quote.id }).from(quote).where(eq(quote.lotId, p.lotId)).orderBy(desc(quote.createdAt)).limit(1);
    quoteId = q?.id ?? null;
  }
  if (quoteId) await db.update(purchase).set({ quoteId }).where(eq(purchase.id, purchaseId));
  return quoteId;
}
