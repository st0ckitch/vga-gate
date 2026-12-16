import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { randomToken, sha256Hex } from "@/lib/crypto";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { logAction } from "../audit/log";
import { auth } from "../auth/auth";
import { db } from "../db/client";
import { account, clientProfile, invitation, type InvitedRole, office, roleAssignment, user } from "../db/schema";
import { sendMail } from "../mail";
import { type Actor, officeScope, policy } from "../policy";
import { parse, rolesInput, uuid } from "./common";

export const INVITATION_HOURS = 48;

const inviteInput = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  name: z.string().trim().min(1).max(120),
  roles: rolesInput,
});

const firstOffice = (roles: InvitedRole[]) => roles.find((r) => r.officeId)?.officeId ?? null;

export async function createInvitation(actor: Actor, input: unknown, now = new Date()) {
  const v = parse(inviteInput, input);
  if (!policy.grantRoles(actor, v.roles)) throw new ForbiddenError();
  const officeIds = [...new Set(v.roles.map((r) => r.officeId).filter((o): o is string => !!o))];
  if (officeIds.length) {
    const found = await db.select({ id: office.id }).from(office).where(inArray(office.id, officeIds));
    if (found.length !== officeIds.length) throw new AppError("invalid", { field: "office" });
  }
  if (v.roles.filter((r) => r.role === "client").length > 1) throw new AppError("oneClientOffice");

  const token = randomToken();
  const expiresAt = new Date(now.getTime() + INVITATION_HOURS * 3600 * 1000);
  const id = await db.transaction(async (tx) => {
    const [existing] = await tx.select({ id: user.id }).from(user).where(eq(user.email, v.email));
    if (existing) throw new AppError("emailInUse");
    // an earlier open invitation stops working, but only if this person could have sent it themselves
    const earlier = await tx.select().from(invitation).where(and(eq(invitation.email, v.email), isNull(invitation.acceptedAt), isNull(invitation.revokedAt)));
    for (const e of earlier) {
      if (e.expiresAt.getTime() > now.getTime() && (e.partnerId || !policy.grantRoles(actor, e.roles))) throw new AppError("emailInUse");
      await tx.update(invitation).set({ revokedAt: now }).where(eq(invitation.id, e.id));
    }
    const [row] = await tx
      .insert(invitation)
      .values({ email: v.email, name: v.name, roles: v.roles, tokenHash: sha256Hex(token), expiresAt, invitedBy: actor.userId, createdAt: now })
      .returning({ id: invitation.id });
    await logAction(tx, actor, {
      action: "invitation.created",
      entityType: "invitation",
      entityId: row!.id,
      officeId: firstOffice(v.roles),
      newValues: { email: v.email, name: v.name, roles: v.roles, expiresAt: expiresAt.toISOString() },
    });
    return row!.id;
  });

  const link = `${process.env.BETTER_AUTH_URL ?? ""}/invite/${token}`;
  await sendMail(
    v.email,
    "Your invitation to Auction Desk",
    `Hello ${v.name},\n\n${actor.name} invited you to Auction Desk.\nOpen this link within ${INVITATION_HOURS} hours to choose a password:\n\n${link}\n`,
  );
  return { id, token, expiresAt };
}

/** Returns the open invitation for this token, or null when it is unknown, used, revoked or older than 48 hours. */
export async function findOpenInvitation(token: string, now = new Date()) {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
  const [row] = await db.select().from(invitation).where(eq(invitation.tokenHash, sha256Hex(token)));
  if (!row || row.acceptedAt || row.revokedAt || row.expiresAt.getTime() <= now.getTime()) return null;
  return row;
}

const acceptInput = z.object({ token: z.string(), password: z.string().min(10).max(128) });

export async function acceptInvitation(input: unknown, now = new Date()) {
  const v = parse(acceptInput, input);
  // look the token up first: hashing a password is costly, and this action is open to anyone
  if (!(await findOpenInvitation(v.token, now))) throw new AppError("invitationInvalid");
  const ctx = await auth.$context;
  const hash = await ctx.password.hash(v.password);
  return db.transaction(async (tx) => {
    const [inv] = await tx.select().from(invitation).where(eq(invitation.tokenHash, sha256Hex(v.token))).for("update");
    if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt.getTime() <= now.getTime()) throw new AppError("invitationInvalid");
    const [existing] = await tx.select({ id: user.id }).from(user).where(eq(user.email, inv.email));
    if (existing) throw new AppError("emailInUse");
    const [u] = await tx.insert(user).values({ email: inv.email, name: inv.name, emailVerified: true }).returning({ id: user.id });
    const userId = u!.id;
    await tx.insert(account).values({ userId, providerId: "credential", accountId: userId, password: hash });
    await tx.insert(roleAssignment).values(inv.roles.map((r) => ({ userId, role: r.role, officeId: r.officeId })));
    const clientRole = inv.roles.find((r) => r.role === "client");
    if (clientRole?.officeId) await tx.insert(clientProfile).values({ userId, officeId: clientRole.officeId, partnerId: inv.partnerId });
    await tx.update(invitation).set({ acceptedAt: now }).where(eq(invitation.id, inv.id));
    await logAction(
      tx,
      { userId, name: inv.name },
      {
        action: "invitation.accepted",
        entityType: "user",
        entityId: userId,
        officeId: firstOffice(inv.roles),
        newValues: { email: inv.email, roles: inv.roles },
      },
    );
    return { userId, email: inv.email };
  });
}

export async function listInvitations(actor: Actor) {
  if (!policy.seeUsers(actor)) throw new ForbiddenError();
  const rows = await db
    .select({
      id: invitation.id,
      email: invitation.email,
      name: invitation.name,
      roles: invitation.roles,
      expiresAt: invitation.expiresAt,
      acceptedAt: invitation.acceptedAt,
      revokedAt: invitation.revokedAt,
      invitedBy: invitation.invitedBy,
    })
    .from(invitation)
    .where(sql`${invitation.createdAt} > now() - interval '30 days'`)
    .orderBy(desc(invitation.createdAt))
    .limit(200);
  const now = Date.now();
  const withState = rows.map((r) => ({
    ...r,
    state: r.acceptedAt ? ("accepted" as const) : r.revokedAt ? ("revoked" as const) : r.expiresAt.getTime() <= now ? ("expired" as const) : ("open" as const),
  }));
  const scope = officeScope(actor, "manager");
  if (scope === null) return withState;
  return withState.filter((r) => r.roles.some((x) => x.officeId && scope.includes(x.officeId)));
}

export async function revokeInvitation(actor: Actor, id: string) {
  parse(uuid, id);
  await db.transaction(async (tx) => {
    const [inv] = await tx.select().from(invitation).where(eq(invitation.id, id)).for("update");
    if (!inv) throw new NotFoundError();
    // the same rule as for creating it: you can only revoke what you could have sent
    if (!policy.grantRoles(actor, inv.roles)) throw new NotFoundError();
    if (inv.acceptedAt || inv.revokedAt) return;
    await tx.update(invitation).set({ revokedAt: new Date() }).where(eq(invitation.id, id));
    await logAction(tx, actor, {
      action: "invitation.revoked",
      entityType: "invitation",
      entityId: id,
      officeId: firstOffice(inv.roles),
      oldValues: { email: inv.email },
    });
  });
}
