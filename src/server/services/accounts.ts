import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { decryptSecret, encryptSecret, hintOf, maskWithHint } from "@/lib/crypto";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { diff, logAction } from "../audit/log";
import { db } from "../db/client";
import { AUCTIONS, auctionAccount, authorisedBidder, BIDDER_STATUSES, office, roleAssignment, user } from "../db/schema";
import { type Actor, officeScope, policy } from "../policy";
import { emptyToNull, parse, uuid } from "./common";

const intOrNull = z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().int().min(0).max(365).nullable());
const dateOrNull = z.preprocess(emptyToNull, z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable());
const textOrNull = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max).nullable());

const accountInput = z.object({
  auction: z.enum(AUCTIONS),
  label: z.string().trim().min(1).max(100),
  officeId: uuid,
  /** empty on edit = keep the stored number */
  buyerNumber: z.preprocess(emptyToNull, z.string().trim().min(1).max(40).nullable()),
  feeTier: textOrNull(60),
  allowedStates: z.preprocess((v) => (Array.isArray(v) && v.length === 0 ? null : (v ?? null)), z.array(z.string().regex(/^[A-Z]{2}$/)).nullable()),
  licenceExpiry: dateOrNull,
  paymentDeadlineDays: intOrNull,
  freeStorageDays: intOrNull,
  notes: textOrNull(2000),
  active: z.boolean().default(true),
});

export type AccountHealth = {
  /** null = no expiry date entered */
  licence: { level: "ok" | "60" | "30" | "7" | "expired" | "notSet"; daysLeft: number | null };
  biddersPending: number;
  biddersConfirmed: number;
  /** Copart allows three bidders without extra approval */
  tooManyBidders: boolean;
  deadlineNotSet: boolean;
  storageNotSet: boolean;
  /** unpaid purchases on the account: filled in by the callers that load them */
  paymentsDue: number;
  paymentsOverdue: number;
};

export function licenceLevel(expiry: string | null, today: string): AccountHealth["licence"] {
  if (!expiry) return { level: "notSet", daysLeft: null };
  const days = Math.round((Date.parse(expiry + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / 86400000);
  const level = days < 0 ? "expired" : days <= 7 ? "7" : days <= 30 ? "30" : days <= 60 ? "60" : "ok";
  return { level, daysLeft: days };
}

export const COPART_BIDDERS_WITHOUT_APPROVAL = 3;

export function accountHealth(
  acc: { auction: string; licenceExpiry: string | null; paymentDeadlineDays: number | null; freeStorageDays: number | null },
  bidders: { status: string }[],
  today: string,
): AccountHealth {
  const live = bidders.filter((b) => b.status !== "revoked");
  return {
    licence: licenceLevel(acc.licenceExpiry, today),
    biddersPending: live.filter((b) => b.status === "pending").length,
    biddersConfirmed: live.filter((b) => b.status === "confirmed").length,
    tooManyBidders: acc.auction === "copart_us" && live.length > COPART_BIDDERS_WITHOUT_APPROVAL,
    deadlineNotSet: acc.paymentDeadlineDays === null,
    storageNotSet: acc.freeStorageDays === null,
    paymentsDue: 0,
    paymentsOverdue: 0,
  };
}

type Row = typeof auctionAccount.$inferSelect;

/** What leaves the server. The encrypted number never does. */
function present(r: Row) {
  const { buyerNumberEnc, buyerNumberHint, ...rest } = r;
  return { ...rest, buyerNumberMasked: buyerNumberEnc ? maskWithHint(buyerNumberHint) : null };
}

const today = () => new Date().toISOString().slice(0, 10);

export async function listAccounts(actor: Actor) {
  if (!policy.seeAccounts(actor)) throw new ForbiddenError();
  const scope = officeScope(actor, "manager");
  if (scope !== null && scope.length === 0) return [];
  const rows = await db
    .select()
    .from(auctionAccount)
    .where(scope ? inArray(auctionAccount.officeId, scope) : undefined)
    .orderBy(asc(auctionAccount.label));
  const bidders = rows.length
    ? await db.select().from(authorisedBidder).where(inArray(authorisedBidder.accountId, rows.map((r) => r.id)))
    : [];
  const { accountPayments } = await import("./purchases");
  const out = [];
  for (const r of rows) {
    const pay = await accountPayments(r.id);
    out.push({ ...present(r), health: { ...accountHealth(r, bidders.filter((b) => b.accountId === r.id), today()), paymentsDue: pay.due, paymentsOverdue: pay.overdue } });
  }
  return out;
}

async function loadAccount(actor: Actor, id: string) {
  if (!uuid.safeParse(id).success) throw new NotFoundError();
  const [row] = await db.select().from(auctionAccount).where(eq(auctionAccount.id, id));
  if (!row || !policy.viewAccount(actor, row)) throw new NotFoundError();
  return row;
}

export async function getAccount(actor: Actor, id: string) {
  const row = await loadAccount(actor, id);
  const bidders = await db
    .select({
      id: authorisedBidder.id,
      userId: authorisedBidder.userId,
      name: user.name,
      email: user.email,
      approvedOn: authorisedBidder.approvedOn,
      status: authorisedBidder.status,
    })
    .from(authorisedBidder)
    .innerJoin(user, eq(user.id, authorisedBidder.userId))
    .where(eq(authorisedBidder.accountId, id))
    .orderBy(asc(user.name));
  const { accountPayments } = await import("./purchases");
  const pay = await accountPayments(id);
  return { ...present(row), bidders, health: { ...accountHealth(row, bidders, today()), paymentsDue: pay.due, paymentsOverdue: pay.overdue } };
}

/** Owner only. The reveal itself is written to the action log (without the number). */
export async function revealBuyerNumber(actor: Actor, id: string): Promise<string | null> {
  const row = await loadAccount(actor, id);
  if (!policy.revealBuyerNumber(actor)) throw new ForbiddenError();
  if (!row.buyerNumberEnc) return null;
  await logAction(db, actor, { action: "account.buyer_number_viewed", entityType: "auction_account", entityId: id, officeId: row.officeId });
  return decryptSecret(row.buyerNumberEnc);
}

const loggable = (r: Omit<Row, "buyerNumberEnc" | "buyerNumberHint" | "createdAt" | "updatedAt" | "id">) => ({
  auction: r.auction,
  label: r.label,
  officeId: r.officeId,
  feeTier: r.feeTier,
  allowedStates: r.allowedStates,
  licenceExpiry: r.licenceExpiry,
  paymentDeadlineDays: r.paymentDeadlineDays,
  freeStorageDays: r.freeStorageDays,
  notes: r.notes,
  active: r.active,
});

export async function saveAccount(actor: Actor, id: string | null, input: unknown) {
  if (!policy.manageAccounts(actor)) throw new ForbiddenError();
  const { buyerNumber, ...v } = parse(accountInput, input);
  const [off] = await db.select({ id: office.id }).from(office).where(eq(office.id, v.officeId));
  if (!off) throw new AppError("invalid", { field: "officeId" });
  const secret = buyerNumber ? { buyerNumberEnc: encryptSecret(buyerNumber), buyerNumberHint: hintOf(buyerNumber) } : {};

  return db.transaction(async (tx) => {
    if (id === null) {
      const [row] = await tx.insert(auctionAccount).values({ ...v, ...secret }).returning();
      await logAction(tx, actor, {
        action: "account.created",
        entityType: "auction_account",
        entityId: row!.id,
        officeId: row!.officeId,
        newValues: { ...loggable(row!), buyerNumberSet: !!buyerNumber },
      });
      return row!.id;
    }
    const [before] = await tx.select().from(auctionAccount).where(eq(auctionAccount.id, parse(uuid, id))).for("update");
    if (!before) throw new NotFoundError();
    const [after] = await tx
      .update(auctionAccount)
      .set({ ...v, ...secret, updatedAt: new Date() })
      .where(eq(auctionAccount.id, id))
      .returning();
    const d = diff(loggable(before), loggable(after!));
    if (buyerNumber) d.newValues.buyerNumberChanged = true;
    if (d.changed || buyerNumber) {
      await logAction(tx, actor, {
        action: "account.changed",
        entityType: "auction_account",
        entityId: id,
        officeId: after!.officeId,
        oldValues: d.oldValues,
        newValues: d.newValues,
      });
    }
    return id;
  });
}

const bidderInput = z.object({
  userId: uuid,
  approvedOn: dateOrNull,
  status: z.enum(BIDDER_STATUSES),
});

/** Adds or updates a person on the account's list. The person must hold the bidder role. */
export async function saveBidder(actor: Actor, accountId: string, input: unknown) {
  if (!policy.manageAccounts(actor)) throw new ForbiddenError();
  const v = parse(bidderInput, input);
  // "confirmed" means the auction has approved the person, so the date is required
  if (v.status === "confirmed" && !v.approvedOn) throw new AppError("approvedOnRequired");
  await db.transaction(async (tx) => {
    const [acc] = await tx.select().from(auctionAccount).where(eq(auctionAccount.id, parse(uuid, accountId)));
    if (!acc) throw new NotFoundError();
    const [person] = await tx.select({ id: user.id, name: user.name, status: user.status }).from(user).where(eq(user.id, v.userId));
    if (!person || person.status !== "active") throw new AppError("invalid", { field: "userId" });
    const [role] = await tx
      .select({ id: roleAssignment.id })
      .from(roleAssignment)
      .where(and(eq(roleAssignment.userId, v.userId), eq(roleAssignment.role, "bidder")));
    if (!role) throw new AppError("notABidder");
    const [before] = await tx
      .select()
      .from(authorisedBidder)
      .where(and(eq(authorisedBidder.accountId, accountId), eq(authorisedBidder.userId, v.userId)))
      .for("update");
    await tx
      .insert(authorisedBidder)
      .values({ accountId, ...v })
      .onConflictDoUpdate({ target: [authorisedBidder.accountId, authorisedBidder.userId], set: { approvedOn: v.approvedOn, status: v.status } });
    await logAction(tx, actor, {
      action: before ? "bidder.changed" : "bidder.added",
      entityType: "authorised_bidder",
      entityId: `${accountId}:${v.userId}`,
      officeId: acc.officeId,
      oldValues: before ? { approvedOn: before.approvedOn, status: before.status } : null,
      newValues: { person: person.name, account: acc.label, approvedOn: v.approvedOn, status: v.status },
    });
  });
}

/** People who can be put on an account's list: active users with the bidder role. */
export async function listBidderCandidates(actor: Actor) {
  if (!policy.manageAccounts(actor)) throw new ForbiddenError();
  return db
    .selectDistinct({ id: user.id, name: user.name, email: user.email })
    .from(user)
    .innerJoin(roleAssignment, eq(roleAssignment.userId, user.id))
    .where(and(eq(roleAssignment.role, "bidder"), eq(user.status, "active")))
    .orderBy(asc(user.name));
}

/** Licence expiring in 60, 30 or 7 days: one alert to every owner on each of those days. */
export async function sendLicenceAlerts(on = today()): Promise<number> {
  const { notify } = await import("./notifications");
  const accounts = await db.select().from(auctionAccount).where(eq(auctionAccount.active, true));
  const owners = await db.selectDistinct({ userId: roleAssignment.userId }).from(roleAssignment).where(eq(roleAssignment.role, "owner"));
  let n = 0;
  for (const a of accounts) {
    const { daysLeft } = licenceLevel(a.licenceExpiry, on);
    if (daysLeft === null || ![60, 30, 7].includes(daysLeft)) continue;
    await notify(db, owners.map((o) => ({ userId: o.userId, type: "licenceExpiring" as const, data: { account: a.label, days: daysLeft }, link: `/accounts/${a.id}`, dedupeKey: `licence:${a.id}:${daysLeft}:${o.userId}` })));
    n++;
  }
  return n;
}
