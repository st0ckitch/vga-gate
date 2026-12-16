import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { logAction } from "../audit/log";
import { db } from "../db/client";
import { auctionAccount, lot, purchase, roleAssignment, user } from "../db/schema";
import { type Actor, isOwner, isStaff, policy } from "../policy";
import { parse, uuid } from "./common";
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
  return rows.map(({ accountId, ...r }) => ({ ...r, state: payState(r), canManage: policy.managePurchase(actor, r), ...(staff ? { accountLabel: accounts.find((a) => a.id === accountId)?.label ?? null } : {}) }));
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
