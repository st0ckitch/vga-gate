import { and, asc, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { randomToken, sha256Hex } from "@/lib/crypto";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { D } from "@/lib/money";
import { diff, logAction } from "../audit/log";
import { db } from "../db/client";
import { bidRequest, clientProfile, invitation, lot, office, partner, partnerUser, purchase, roleAssignment, user, userLimit } from "../db/schema";
import { sendMail } from "../mail";
import { type Actor, isStaff, policy } from "../policy";
import { emptyToNull, parse, uuid } from "./common";
import { INVITATION_HOURS } from "./invitations";
import { limitInput } from "./limits";
import { getSettings } from "./settings";

const money = z.preprocess(emptyToNull, z.string().regex(/^\d{1,12}(\.\d{1,2})?$/).nullable());
const partnerInput = z.object({
  name: z.string().trim().min(1).max(100),
  officeId: uuid,
  maxClients: z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().int().min(0).max(10000).nullable()),
  maxBidPerLotCap: money,
  maxExposureCap: money,
  active: z.boolean().default(true),
});

async function enabled() {
  if (!(await getSettings()).partnersEnabled) throw new NotFoundError();
}

// ---------------------------------------------------------------------------
// owner side
// ---------------------------------------------------------------------------

export async function savePartner(actor: Actor, id: string | null, input: unknown) {
  await enabled();
  if (!policy.managePartners(actor)) throw new ForbiddenError();
  const v = parse(partnerInput, input);
  const [o] = await db.select({ id: office.id }).from(office).where(eq(office.id, v.officeId));
  if (!o) throw new AppError("invalid", { field: "officeId" });
  return db.transaction(async (tx) => {
    if (id === null) {
      const [dupe] = await tx.select({ id: partner.id }).from(partner).where(eq(partner.name, v.name));
      if (dupe) throw new AppError("duplicate");
      const [p] = await tx.insert(partner).values(v).returning({ id: partner.id });
      await logAction(tx, actor, { action: "partner.created", entityType: "partner", entityId: p!.id, officeId: v.officeId, newValues: v });
      return p!.id;
    }
    const [before] = await tx.select().from(partner).where(eq(partner.id, parse(uuid, id))).for("update");
    if (!before) throw new NotFoundError();
    await tx.update(partner).set(v).where(eq(partner.id, id));
    const d = diff({ name: before.name, officeId: before.officeId, maxClients: before.maxClients, maxBidPerLotCap: before.maxBidPerLotCap && String(Number(before.maxBidPerLotCap)), maxExposureCap: before.maxExposureCap && String(Number(before.maxExposureCap)), active: before.active }, { ...v, maxBidPerLotCap: v.maxBidPerLotCap && String(Number(v.maxBidPerLotCap)), maxExposureCap: v.maxExposureCap && String(Number(v.maxExposureCap)) });
    if (d.changed) await logAction(tx, actor, { action: "partner.changed", entityType: "partner", entityId: id, officeId: v.officeId, oldValues: d.oldValues, newValues: d.newValues });
    return id;
  });
}

export async function listPartners(actor: Actor) {
  await enabled();
  if (!policy.managePartners(actor)) throw new ForbiddenError();
  const rows = await db.select().from(partner).orderBy(asc(partner.name));
  const people = await db.select({ partnerId: partnerUser.partnerId, userId: user.id, name: user.name, email: user.email }).from(partnerUser).innerJoin(user, eq(user.id, partnerUser.userId));
  const counts = await db.select({ partnerId: clientProfile.partnerId, n: sql<number>`count(*)::int` }).from(clientProfile).where(sql`${clientProfile.partnerId} is not null`).groupBy(clientProfile.partnerId);
  return rows.map((p) => ({ ...p, people: people.filter((x) => x.partnerId === p.id), clients: counts.find((c) => c.partnerId === p.id)?.n ?? 0 }));
}

/** Makes an existing person act for a partner. Staff cannot: a partner sees only its own clients. */
export async function assignPartnerUser(actor: Actor, partnerId: string, email: unknown) {
  await enabled();
  if (!policy.managePartners(actor)) throw new ForbiddenError();
  const mail = parse(z.string().trim().toLowerCase().email(), email);
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(partner).where(eq(partner.id, parse(uuid, partnerId)));
    if (!p) throw new NotFoundError();
    const [u] = await tx.select({ id: user.id, name: user.name }).from(user).where(eq(user.email, mail));
    if (!u) throw new AppError("userNotFound");
    const roles = await tx.select().from(roleAssignment).where(eq(roleAssignment.userId, u.id));
    if (roles.some((r) => ["owner", "manager", "bidder", "accountant"].includes(r.role))) throw new AppError("partnerNotStaff");
    const [other] = await tx.select().from(partnerUser).where(eq(partnerUser.userId, u.id));
    if (other && other.partnerId !== partnerId) throw new AppError("partnerAlready");
    if (!roles.some((r) => r.role === "partner")) await tx.insert(roleAssignment).values({ userId: u.id, role: "partner", officeId: p.officeId });
    await tx.insert(partnerUser).values({ userId: u.id, partnerId }).onConflictDoNothing();
    await logAction(tx, actor, { action: "partner.user_added", entityType: "partner", entityId: partnerId, officeId: p.officeId, newValues: { user: u.name, email: mail } });
  });
}

// ---------------------------------------------------------------------------
// partner side: everything is filtered by the actor's own partner id
// ---------------------------------------------------------------------------

async function mine(actor: Actor) {
  await enabled();
  if (!actor.partnerId || isStaff(actor)) throw new NotFoundError();
  const [p] = await db.select().from(partner).where(eq(partner.id, actor.partnerId));
  if (!p || !p.active) throw new NotFoundError();
  return p;
}

async function myClient(actor: Actor, clientId: string) {
  const p = await mine(actor);
  if (!uuid.safeParse(clientId).success) throw new NotFoundError();
  const [c] = await db.select().from(clientProfile).where(and(eq(clientProfile.userId, clientId), eq(clientProfile.partnerId, p.id)));
  // a client of another partner, or of nobody, looks exactly like one that does not exist
  if (!c) throw new NotFoundError();
  return { p, c };
}

export async function partnerHome(actor: Actor) {
  const p = await mine(actor);
  const clients = await db
    .select({ userId: clientProfile.userId, name: user.name, email: user.email, status: user.status, maxBidPerLot: userLimit.maxBidPerLot, maxExposure: userLimit.maxExposure })
    .from(clientProfile)
    .innerJoin(user, eq(user.id, clientProfile.userId))
    .leftJoin(userLimit, eq(userLimit.userId, clientProfile.userId))
    .where(eq(clientProfile.partnerId, p.id))
    .orderBy(asc(user.name));
  const ids = clients.map((c) => c.userId);
  const pending = await db.select({ id: invitation.id, email: invitation.email, expiresAt: invitation.expiresAt }).from(invitation).where(and(eq(invitation.partnerId, p.id), isNull(invitation.acceptedAt), isNull(invitation.revokedAt), gt(invitation.expiresAt, new Date())));
  // what a client sees about their own requests and purchases, and nothing more
  const bids = ids.length
    ? await db.select({ id: bidRequest.id, clientId: bidRequest.clientId, status: bidRequest.status, maxAmount: bidRequest.maxAmount, lotNumber: lot.lotNumber, createdAt: bidRequest.createdAt }).from(bidRequest).innerJoin(lot, eq(lot.id, bidRequest.lotId)).where(inArray(bidRequest.clientId, ids)).orderBy(desc(bidRequest.createdAt)).limit(200)
    : [];
  const purchases = ids.length
    ? await db.select({ id: purchase.id, clientId: purchase.clientId, amount: purchase.amount, stage: purchase.stage, lotNumber: lot.lotNumber }).from(purchase).innerJoin(lot, eq(lot.id, purchase.lotId)).where(inArray(purchase.clientId, ids)).orderBy(desc(purchase.createdAt)).limit(200)
    : [];
  return { partner: { name: p.name, maxClients: p.maxClients, maxBidPerLotCap: p.maxBidPerLotCap, maxExposureCap: p.maxExposureCap }, clients, pending, bids, purchases };
}

const inviteInput = z.object({ email: z.string().trim().toLowerCase().email().max(200), name: z.string().trim().min(1).max(120) });

/** A partner invites its own client, up to the number the owner allows. A cap that is not set blocks. */
export async function partnerInviteClient(actor: Actor, input: unknown) {
  const p = await mine(actor);
  const v = parse(inviteInput, input);
  const token = randomToken();
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.select({ id: partner.id }).from(partner).where(eq(partner.id, p.id)).for("update"); // one invitation at a time per partner
    if (p.maxClients === null) throw new AppError("partnerCapNotSet");
    const [have] = await tx.select({ n: sql<number>`count(*)::int` }).from(clientProfile).where(eq(clientProfile.partnerId, p.id));
    const [open] = await tx.select({ n: sql<number>`count(*)::int` }).from(invitation).where(and(eq(invitation.partnerId, p.id), isNull(invitation.acceptedAt), isNull(invitation.revokedAt), gt(invitation.expiresAt, now)));
    if (have!.n + open!.n >= p.maxClients) throw new AppError("partnerClientLimit", { max: p.maxClients });
    const [exists] = await tx.select({ id: user.id }).from(user).where(eq(user.email, v.email));
    if (exists) throw new AppError("emailInUse");
    // a partner may replace only its own earlier invitation, never somebody else's
    const earlier = await tx.select().from(invitation).where(and(eq(invitation.email, v.email), isNull(invitation.acceptedAt), isNull(invitation.revokedAt)));
    for (const e of earlier) {
      if (e.expiresAt.getTime() > now.getTime() && e.partnerId !== p.id) throw new AppError("emailInUse");
      await tx.update(invitation).set({ revokedAt: now }).where(eq(invitation.id, e.id));
    }
    const [row] = await tx
      .insert(invitation)
      .values({ email: v.email, name: v.name, roles: [{ role: "client", officeId: p.officeId }], partnerId: p.id, tokenHash: sha256Hex(token), expiresAt: new Date(now.getTime() + INVITATION_HOURS * 3600000), invitedBy: actor.userId })
      .returning({ id: invitation.id });
    await logAction(tx, actor, { action: "partner.client_invited", entityType: "invitation", entityId: row!.id, officeId: p.officeId, newValues: { email: v.email, partner: p.name } });
  });
  await sendMail(v.email, "Your invitation to Auction Desk", `Hello ${v.name},\n\n${p.name} invited you to Auction Desk.\nOpen this link within ${INVITATION_HOURS} hours to choose a password:\n\n${process.env.BETTER_AUTH_URL ?? ""}/invite/${token}\n`);
  return { token };
}

/** A partner sets its client's limits, never above the caps the owner gave the partner. Automatic approval stays with the owner. */
export async function partnerSetClientLimits(actor: Actor, clientId: string, input: unknown) {
  const { p, c } = await myClient(actor, clientId);
  const v = parse(limitInput, input);
  const over = (value: string | null, cap: string | null, field: string) => {
    if (value === null) return;
    if (cap === null) throw new AppError("partnerCapNotSet");
    if (D(value).gt(cap)) throw new AppError("partnerCapExceeded", { field, cap: String(Number(cap)) });
  };
  over(v.maxBidPerLot, p.maxBidPerLotCap, "maxBidPerLot");
  over(v.maxExposure, p.maxExposureCap, "maxExposure");
  const next = { maxBidPerLot: v.maxBidPerLot, maxActiveBids: v.maxActiveBids, maxUnpaidPurchases: v.maxUnpaidPurchases, maxExposure: v.maxExposure, allowedAuctions: v.allowedAuctions, allowedStates: v.allowedStates, bidTypes: v.bidTypes, validUntil: v.validUntil };
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(userLimit).where(eq(userLimit.userId, clientId)).for("update");
    await tx.insert(userLimit).values({ userId: clientId, ...next }).onConflictDoUpdate({ target: userLimit.userId, set: { ...next, updatedAt: new Date() } });
    await logAction(tx, actor, { action: "limit.changed", entityType: "user_limit", entityId: clientId, officeId: c.officeId, oldValues: row ? { maxBidPerLot: row.maxBidPerLot, maxExposure: row.maxExposure } : null, newValues: { ...next, byPartner: p.name } });
  });
}

export async function partnerClientLimits(actor: Actor, clientId: string) {
  const { c } = await myClient(actor, clientId);
  const [row] = await db.select().from(userLimit).where(eq(userLimit.userId, clientId));
  const [u] = await db.select({ name: user.name, email: user.email }).from(user).where(eq(user.id, c.userId));
  return { client: { userId: c.userId, name: u!.name, email: u!.email }, limits: row ?? null };
}
