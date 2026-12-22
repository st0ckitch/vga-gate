import { and, asc, desc, eq, inArray, lt, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { D, roundMoney, sum } from "@/lib/money";
import { logAction } from "../audit/log";
import { db, type Tx } from "../db/client";
import { clientProfile, type CompanyDetails, invoice, invoiceCounter, invoiceLine, lot, payment, purchase, quote, user } from "../db/schema";
import { type Actor, isOwner, isStaff, officesWith, policy } from "../policy";
import { emptyToNull, parse, uuid } from "./common";
import { rateOn, today } from "./cost-tables";
import { documentsFor, storeUpload } from "./documents";
import { notify } from "./notifications";
import { getSettings } from "./settings";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const text = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max).nullable());

/**
 * The next number of a year, for example 2027-0001. The year's counter row is locked until the
 * surrounding transaction ends: if the save fails, the counter rolls back with it and no number is lost.
 */
export async function nextInvoiceNumber(tx: Tx, year: number): Promise<{ number: string; seq: number }> {
  await tx.insert(invoiceCounter).values({ year, last: 0 }).onConflictDoNothing();
  const [c] = await tx.select().from(invoiceCounter).where(eq(invoiceCounter.year, year)).for("update");
  const seq = c!.last + 1;
  await tx.update(invoiceCounter).set({ last: seq }).where(eq(invoiceCounter.year, year));
  return { number: `${year}-${String(seq).padStart(4, "0")}`, seq };
}

const lineInput = z.object({
  description: z.string().trim().min(1).max(300),
  quantity: z.string().regex(/^\d{1,6}(\.\d{1,3})?$/).refine((v) => Number(v) > 0),
  unitPrice: z.string().regex(/^-?\d{1,9}(\.\d{1,4})?$/),
});
export type LineInput = z.infer<typeof lineInput>;

/** quantity x unit price, rounded half up to two decimals (7.7). */
export const lineAmount = (l: { quantity: string; unitPrice: string }) => roundMoney(D(l.quantity).times(l.unitPrice));

async function writeLines(tx: Tx, invoiceId: string, lines: LineInput[]) {
  await tx.delete(invoiceLine).where(eq(invoiceLine.invoiceId, invoiceId));
  const rows = lines.map((l, i) => ({ invoiceId, position: i + 1, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, amount: lineAmount(l) }));
  if (rows.length) await tx.insert(invoiceLine).values(rows);
  const total = sum(rows.map((r) => D(r.amount))).toFixed(2);
  await tx.update(invoice).set({ total }).where(eq(invoice.id, invoiceId));
  return total;
}

/** The lines a purchase gives: the frozen estimate at the final price, in client prices. Customs is not invoiced by us. */
async function linesFromPurchase(purchaseId: string): Promise<LineInput[]> {
  const [p] = await db.select().from(purchase).where(eq(purchase.id, purchaseId));
  if (!p) return [];
  const [l] = await db.select().from(lot).where(eq(lot.id, p.lotId));
  const car = [l?.year, l?.make, l?.model].filter(Boolean).join(" ");
  const first: LineInput = { description: `${car || "Vehicle"}, lot ${l?.lotNumber ?? ""}${l?.vin ? `, VIN ${l.vin}` : ""}`.trim(), quantity: "1", unitPrice: D(p.amount).toFixed(2) };
  const [q] = p.quoteId ? await db.select().from(quote).where(eq(quote.id, p.quoteId)) : [];
  const out = [first];
  for (const line of q?.lines ?? []) {
    if (line.key === "bid" || line.amount === null || line.currency !== p.currency) continue;
    if (D(line.amount).isZero()) continue;
    out.push({ description: line.label + (line.detail ? ` (${line.detail})` : ""), quantity: "1", unitPrice: D(line.amount).toFixed(2) });
  }
  // no estimate: at least the auction fees we know
  if (!q && p.auctionFees) out.push({ description: "Auction fees", quantity: "1", unitPrice: D(p.auctionFees).toFixed(2) });
  return out;
}

const createInput = z.object({ purchaseId: z.preprocess(emptyToNull, uuid.nullable()).default(null), clientId: z.preprocess(emptyToNull, uuid.nullable()).default(null), language: z.enum(["en", "ka"]).default("en") });

/** A draft with its number, built from the purchase without retyping. */
export async function createInvoice(actor: Actor | null, input: unknown, opts: { failAfterNumber?: boolean } = {}): Promise<string> {
  const v = parse(createInput, input);
  const [p] = v.purchaseId ? await db.select().from(purchase).where(eq(purchase.id, v.purchaseId)) : [];
  if (v.purchaseId && (!p || (actor && !policy.viewPurchase(actor, p)))) throw new NotFoundError();
  const clientId = p?.clientId ?? v.clientId;
  if (!clientId) throw new AppError("invoiceNeedsClient");
  const [c] = await db.select({ userId: clientProfile.userId, officeId: clientProfile.officeId, company: clientProfile.company, name: user.name, email: user.email }).from(clientProfile).innerJoin(user, eq(user.id, clientProfile.userId)).where(eq(clientProfile.userId, clientId));
  if (!c) throw new NotFoundError();
  if (actor && !policy.manageInvoices(actor, c)) throw new ForbiddenError();
  const lines = p ? await linesFromPurchase(p.id) : [];
  const settings = await getSettings();
  const issueDate = today();
  const rate = await rateOn(issueDate);
  const dueDate = settings.invoiceDueDays > 0 ? new Date(Date.parse(issueDate + "T00:00:00Z") + settings.invoiceDueDays * 86400000).toISOString().slice(0, 10) : null;
  return db.transaction(async (tx) => {
    const year = Number(issueDate.slice(0, 4));
    const { number, seq } = await nextInvoiceNumber(tx, year);
    if (opts.failAfterNumber) throw new Error("save failed (test)");
    const [inv] = await tx
      .insert(invoice)
      .values({ number, year, seq, clientId, officeId: c.officeId, purchaseId: p?.id ?? null, language: v.language, issueDate, dueDate, exchangeRate: rate?.rate ?? null, exchangeRateDay: rate?.day ?? null, buyer: { name: c.name, company: c.company, email: c.email }, createdBy: actor?.userId ?? null })
      .returning({ id: invoice.id });
    await writeLines(tx, inv!.id, lines);
    await logAction(tx, actor, { action: actor ? "invoice.created" : "invoice.auto_created", entityType: "invoice", entityId: inv!.id, officeId: c.officeId, newValues: { number, clientId, purchaseId: p?.id ?? null, lines: lines.length, automatic: actor ? 0 : 1 } });
    return inv!.id;
  });
}

async function locked(tx: Tx, actor: Actor | null, id: string) {
  const [inv] = await tx.select().from(invoice).where(eq(invoice.id, parse(uuid, id))).for("update");
  if (!inv || (actor && !policy.viewInvoice(actor, inv))) throw new NotFoundError();
  if (actor && !policy.manageInvoices(actor, inv)) throw new ForbiddenError();
  return inv;
}

const editInput = z.object({ language: z.enum(["en", "ka"]), issueDate: day, dueDate: z.preprocess(emptyToNull, day.nullable()), notes: text(2000), lines: z.array(lineInput).min(1).max(100) });

/** Lines can be edited until the invoice is sent. After that it can only be voided. */
export async function updateInvoice(actor: Actor, id: string, input: unknown) {
  const v = parse(editInput, input);
  await db.transaction(async (tx) => {
    const inv = await locked(tx, actor, id);
    if (inv.status !== "draft") throw new AppError("invoiceNotDraft");
    // the number belongs to its year: the issue date cannot leave it
    if (Number(v.issueDate.slice(0, 4)) !== inv.year) throw new AppError("invoiceYear");
    const rate = await rateOn(v.issueDate, "USD", "GEL", tx);
    await tx.update(invoice).set({ language: v.language, issueDate: v.issueDate, dueDate: v.dueDate, notes: v.notes, exchangeRate: rate?.rate ?? null, exchangeRateDay: rate?.day ?? null }).where(eq(invoice.id, id));
    const total = await writeLines(tx, id, v.lines);
    await logAction(tx, actor, { action: "invoice.changed", entityType: "invoice", entityId: id, officeId: inv.officeId, oldValues: { total: inv.total }, newValues: { total, lines: v.lines.length } });
  });
}

export async function sendInvoice(actor: Actor | null, id: string) {
  const s = await getSettings();
  const seller: CompanyDetails = { legalName: s.companyLegalName, idNumber: s.companyIdNumber, address: s.companyAddress, bankDetails: s.companyBankDetails, vatStatus: s.companyVatStatus };
  await db.transaction(async (tx) => {
    const inv = await locked(tx, actor, id);
    if (inv.status !== "draft") throw new AppError("invoiceNotDraft");
    const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(invoiceLine).where(eq(invoiceLine.invoiceId, id));
    if (!n || n.n === 0) throw new AppError("invoiceEmpty");
    await tx.update(invoice).set({ status: "sent", sentAt: new Date(), seller }).where(eq(invoice.id, id));
    await logAction(tx, actor, { action: actor ? "invoice.sent" : "invoice.auto_sent", entityType: "invoice", entityId: id, officeId: inv.officeId, newValues: { number: inv.number, total: inv.total, automatic: actor ? 0 : 1 } });
    await notify(tx, [{ userId: inv.clientId, type: "invoiceSent", data: { number: inv.number, amount: inv.total }, link: `/invoices/${id}`, dedupeKey: `invoice:${id}` }]);
  });
}

export async function voidInvoice(actor: Actor, id: string, reason: unknown) {
  const why = parse(z.string().trim().min(3).max(500), reason);
  await db.transaction(async (tx) => {
    const inv = await locked(tx, actor, id);
    if (inv.status === "void") return;
    await tx.update(invoice).set({ status: "void", voidedAt: new Date(), voidedBy: actor.userId, voidReason: why }).where(eq(invoice.id, id));
    await logAction(tx, actor, { action: "invoice.voided", entityType: "invoice", entityId: id, officeId: inv.officeId, oldValues: { status: inv.status }, newValues: { number: inv.number, reason: why } });
  });
}

const paymentInput = z.object({ amount: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/).refine((v) => Number(v) > 0), paidOn: day, method: text(60), note: text(300) });

/** A part payment or the full amount, with an optional proof file. */
export async function recordPayment(actor: Actor, id: string, input: unknown, proof: File | null = null) {
  const v = parse(paymentInput, input);
  let paidInFull = false;
  await db.transaction(async (tx) => {
    const inv = await locked(tx, actor, id);
    if (inv.status !== "sent") throw new AppError("invoiceNotSent");
    const [before] = await tx.select({ paid: sql<string>`coalesce(sum(${payment.amount}), 0)::text` }).from(payment).where(eq(payment.invoiceId, id));
    const after = D(before!.paid).plus(v.amount);
    if (after.gt(inv.total)) throw new AppError("paymentTooMuch", { left: D(inv.total).minus(before!.paid).toFixed(2) });
    const [pay] = await tx.insert(payment).values({ invoiceId: id, ...v, recordedBy: actor.userId }).returning({ id: payment.id });
    if (proof) await storeUpload(tx, actor, { type: "payment", id: pay!.id }, proof);
    paidInFull = after.eq(inv.total);
    await logAction(tx, actor, { action: "payment.recorded", entityType: "invoice", entityId: id, officeId: inv.officeId, newValues: { amount: v.amount, paidOn: v.paidOn, proof: !!proof, paidInFull } });
    if (paidInFull) {
      const { emitWebhook } = await import("./webhooks");
      await emitWebhook(tx, "invoice.paid", { invoiceId: id, number: inv.number, total: inv.total, currency: inv.currency, purchaseId: inv.purchaseId });
    }
    if (paidInFull) await notify(tx, [{ userId: inv.clientId, type: "invoicePaid", data: { number: inv.number, amount: inv.total }, link: `/invoices/${id}`, dedupeKey: `invoice-paid:${id}` }]);
  });
  return { paidInFull };
}

export type InvoiceState = "draft" | "void" | "paid" | "partly" | "overdue" | "open";
export function invoiceState(i: { status: string; total: string; dueDate: string | null }, paid: string, on = today()): InvoiceState {
  if (i.status === "draft" || i.status === "void") return i.status;
  if (D(paid).gte(i.total)) return "paid";
  if (i.dueDate && i.dueDate < on) return "overdue";
  return D(paid).gt(0) ? "partly" : "open";
}

export async function getInvoice(actor: Actor, id: string) {
  if (!uuid.safeParse(id).success) throw new NotFoundError();
  const [inv] = await db.select().from(invoice).where(eq(invoice.id, id));
  if (!inv || !policy.viewInvoice(actor, inv)) throw new NotFoundError();
  const lines = await db.select().from(invoiceLine).where(eq(invoiceLine.invoiceId, id)).orderBy(asc(invoiceLine.position));
  const payments = await db.select().from(payment).where(eq(payment.invoiceId, id)).orderBy(asc(payment.paidOn), asc(payment.createdAt));
  const proofs = await documentsFor("payment", payments.map((p) => p.id));
  const paid = sum(payments.map((p) => D(p.amount))).toFixed(2);
  const staff = isStaff(actor);
  // what the client it is addressed to may see, field by field
  const shared = {
    id: inv.id, number: inv.number, year: inv.year, seq: inv.seq, clientId: inv.clientId, officeId: inv.officeId, purchaseId: inv.purchaseId, status: inv.status, language: inv.language, currency: inv.currency,
    issueDate: inv.issueDate, dueDate: inv.dueDate, exchangeRate: inv.exchangeRate, exchangeRateDay: inv.exchangeRateDay, seller: inv.seller, buyer: inv.buyer, notes: inv.notes, total: inv.total,
  };
  return {
    ...shared,
    voidReason: staff ? inv.voidReason : null,
    sentAt: staff ? inv.sentAt : null,
    voidedAt: staff ? inv.voidedAt : null,
    createdBy: staff ? inv.createdBy : null,
    voidedBy: staff ? inv.voidedBy : null,
    lines,
    payments: payments.map((p) => ({ id: p.id, amount: p.amount, paidOn: p.paidOn, method: p.method, note: staff ? p.note : null, proofs: staff ? proofs.filter((d) => d.ownerId === p.id) : [] })),
    paid,
    balance: D(inv.total).minus(paid).toFixed(2),
    state: invoiceState(inv, paid),
    canManage: policy.manageInvoices(actor, inv),
  };
}

const scopeWhere = (actor: Actor) => {
  if (isOwner(actor)) return undefined;
  const offices = [...new Set(actor.roles.filter((r) => r.role !== "client" && r.officeId).map((r) => r.officeId as string))];
  const own = and(eq(invoice.clientId, actor.userId), sql`${invoice.status} <> 'draft'`);
  return offices.length ? or(inArray(invoice.officeId, offices), own) : own;
};

export async function listInvoices(actor: Actor, filter: "all" | "overdue" = "all") {
  if (!policy.seeInvoices(actor)) throw new ForbiddenError();
  const rows = await db
    .select({
      id: invoice.id, number: invoice.number, status: invoice.status, total: invoice.total, currency: invoice.currency, issueDate: invoice.issueDate, dueDate: invoice.dueDate, clientId: invoice.clientId, officeId: invoice.officeId, buyer: invoice.buyer,
      paid: sql<string>`coalesce((select sum(p.amount) from payment p where p.invoice_id = "invoice"."id"), 0)::text`,
    })
    .from(invoice)
    .where(and(scopeWhere(actor), filter === "overdue" ? and(eq(invoice.status, "sent"), lt(invoice.dueDate, today())) : undefined))
    .orderBy(desc(invoice.year), desc(invoice.seq))
    .limit(500);
  return rows.map((r) => ({ ...r, state: invoiceState(r, r.paid), balance: D(r.total).minus(r.paid).toFixed(2) })).filter((r) => filter === "all" || r.state === "overdue");
}

/** What each client still owes: sent invoices minus payments. */
export async function clientBalances(actor: Actor) {
  if (!policy.seeReports(actor) && !policy.canInvoice(actor)) throw new ForbiddenError();
  const offices = isOwner(actor) ? null : [...new Set([...officesWith(actor, "accountant"), ...officesWith(actor, "manager")])];
  if (offices !== null && offices.length === 0) return [];
  const rows = await db
    .select({
      clientId: invoice.clientId,
      name: user.name,
      invoiced: sql<string>`sum(${invoice.total})::text`,
      paid: sql<string>`coalesce(sum((select sum(p.amount) from payment p where p.invoice_id = "invoice"."id")), 0)::text`,
      invoices: sql<number>`count(*)::int`,
    })
    .from(invoice)
    .innerJoin(user, eq(user.id, invoice.clientId))
    .where(and(eq(invoice.status, "sent"), offices ? inArray(invoice.officeId, offices) : undefined))
    .groupBy(invoice.clientId, user.name)
    .orderBy(asc(user.name));
  return rows.map((r) => ({ ...r, balance: D(r.invoiced).minus(r.paid).toFixed(2) }));
}

/**
 * Called once when a car is won. When the owner has switched it on and the purchase has a client,
 * drafts an invoice from the frozen estimate, and sends it too when that is switched on and it has lines.
 * It never makes a second invoice for the same purchase, and a failure here must never undo the win.
 */
export async function autoInvoiceForPurchase(purchaseId: string): Promise<string | null> {
  const s = await getSettings();
  if (!s.autoInvoiceOnWin) return null;
  const [p] = await db.select().from(purchase).where(eq(purchase.id, purchaseId));
  if (!p || !p.clientId) return null; // no client, no invoice
  const [existing] = await db.select({ id: invoice.id }).from(invoice).where(and(eq(invoice.purchaseId, purchaseId), ne(invoice.status, "void"))).limit(1);
  if (existing) return existing.id; // already invoiced
  const id = await createInvoice(null, { purchaseId, language: s.autoInvoiceInGeorgian ? "ka" : "en" });
  if (s.autoInvoiceSend) {
    const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(invoiceLine).where(eq(invoiceLine.invoiceId, id));
    // a car whose price list is missing has no lines: leave it a draft for the accountant to finish
    if (n!.n > 0) await sendInvoice(null, id).catch((e) => { if (!(e instanceof AppError)) throw e; });
  }
  return id;
}
