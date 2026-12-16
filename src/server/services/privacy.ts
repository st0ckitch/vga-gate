import { eq, or } from "drizzle-orm";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { logAction } from "../audit/log";
import { db } from "../db/client";
import { account, apiKey, bidRequest, clientProfile, invoice, invoiceLine, notification, notificationSetting, payment, purchase, quote, savedSearch, session, telegramLink, twoFactor, user, userLimit, watch } from "../db/schema";
import { type Actor, isOwner, policy } from "../policy";
import { uuid } from "./common";

/**
 * Export and deletion on request (TASK.md section 10).
 * Purchases, invoices, payments and the action log are records the law requires us to keep:
 * they stay, and what is removed is everything that identifies the person outside those records.
 */
async function load(actor: Actor, clientId: string) {
  if (!uuid.safeParse(clientId).success) throw new NotFoundError();
  const [c] = await db.select().from(clientProfile).where(eq(clientProfile.userId, clientId));
  if (!c || !policy.viewClient(actor, c)) throw new NotFoundError();
  // staff of the client's office may export; only the owner may erase
  if (!policy.seeClientStaffFields(actor, c)) throw new ForbiddenError();
  return c;
}

/** Everything held about one client, as one JSON document. Staff-only fields (our cost prices, staff notes) are not personal data of the client and are left out. */
export async function exportClientData(actor: Actor, clientId: string) {
  const c = await load(actor, clientId);
  const [u] = await db.select({ id: user.id, name: user.name, email: user.email, locale: user.locale, timeZone: user.timeZone, status: user.status, createdAt: user.createdAt }).from(user).where(eq(user.id, clientId));
  const [limits] = await db.select().from(userLimit).where(eq(userLimit.userId, clientId));
  const bids = await db.select({ id: bidRequest.id, lotId: bidRequest.lotId, status: bidRequest.status, maxAmount: bidRequest.maxAmount, bidType: bidRequest.bidType, note: bidRequest.note, placedAmount: bidRequest.placedAmount, finalPrice: bidRequest.finalPrice, createdAt: bidRequest.createdAt }).from(bidRequest).where(or(eq(bidRequest.clientId, clientId), eq(bidRequest.requesterId, clientId)));
  const purchases = await db.select({ id: purchase.id, lotId: purchase.lotId, amount: purchase.amount, saleDate: purchase.saleDate, stage: purchase.stage, containerNumber: purchase.containerNumber, shippingLine: purchase.shippingLine, createdAt: purchase.createdAt }).from(purchase).where(eq(purchase.clientId, clientId));
  const invoices = await db.select().from(invoice).where(eq(invoice.clientId, clientId));
  const lines = [];
  const payments = [];
  for (const i of invoices.filter((x) => x.status !== "draft")) {
    lines.push(...(await db.select().from(invoiceLine).where(eq(invoiceLine.invoiceId, i.id))));
    payments.push(...(await db.select({ invoiceId: payment.invoiceId, amount: payment.amount, paidOn: payment.paidOn, method: payment.method }).from(payment).where(eq(payment.invoiceId, i.id))));
  }
  const quotes = await db.select({ id: quote.id, lotId: quote.lotId, bid: quote.bid, total: quote.total, createdAt: quote.createdAt, lines: quote.lines }).from(quote).where(eq(quote.clientId, clientId));
  return {
    exportedAt: new Date().toISOString(),
    person: u,
    profile: { company: c.company, phone: c.phone },
    limits: limits ? { maxBidPerLot: limits.maxBidPerLot, maxActiveBids: limits.maxActiveBids, maxUnpaidPurchases: limits.maxUnpaidPurchases, maxExposure: limits.maxExposure, allowedAuctions: limits.allowedAuctions, allowedStates: limits.allowedStates, bidTypes: limits.bidTypes, validUntil: limits.validUntil } : null,
    bidRequests: bids,
    purchases,
    invoices: invoices.filter((x) => x.status !== "draft").map((i) => ({ number: i.number, status: i.status, issueDate: i.issueDate, dueDate: i.dueDate, total: i.total, currency: i.currency, buyer: i.buyer })),
    invoiceLines: lines,
    payments,
    // prices quoted to the client, without our cost
    quotes: quotes.map((q) => ({ ...q, lines: q.lines.map(({ cost: _cost, ...line }) => line) })),
    watchlist: await db.select({ lotId: watch.lotId, createdAt: watch.createdAt }).from(watch).where(eq(watch.userId, clientId)),
    savedSearches: await db.select({ name: savedSearch.name, filters: savedSearch.filters }).from(savedSearch).where(eq(savedSearch.userId, clientId)),
  };
}

/**
 * Removes what identifies the person and ends their access. Owner only, and the email must be typed to confirm.
 * Kept, as the law requires: purchases, invoices with the buyer details printed on them, payments, the action log.
 */
export async function eraseClient(actor: Actor, clientId: string, confirmEmail: string) {
  const c = await load(actor, clientId);
  if (!isOwner(actor)) throw new ForbiddenError();
  await db.transaction(async (tx) => {
    const [u] = await tx.select().from(user).where(eq(user.id, clientId)).for("update");
    if (!u) throw new NotFoundError();
    if (u.email.toLowerCase() !== confirmEmail.trim().toLowerCase()) throw new AppError("confirmMismatch");
    for (const t of [session, account, twoFactor, watch, savedSearch, notification, notificationSetting, telegramLink]) await tx.delete(t).where(eq(t.userId, clientId));
    await tx.update(apiKey).set({ revokedAt: new Date() }).where(eq(apiKey.actsAs, clientId));
    await tx.update(user).set({ name: "Erased client", email: `erased-${clientId}@invalid.example`, image: null, telegramChatId: null, status: "disabled", twoFactorEnabled: false, updatedAt: new Date() }).where(eq(user.id, clientId));
    await tx.update(clientProfile).set({ company: null, phone: null, staffNotes: null }).where(eq(clientProfile.userId, clientId));
    await tx.update(bidRequest).set({ note: null }).where(eq(bidRequest.requesterId, clientId));
    // the log keeps that it happened and who did it, not the erased details
    await logAction(tx, actor, { action: "client.erased", entityType: "client", entityId: clientId, officeId: c.officeId, note: "personal data erased on request" });
  });
}
