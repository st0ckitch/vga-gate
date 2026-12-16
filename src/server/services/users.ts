import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { logAction } from "../audit/log";
import { db } from "../db/client";
import { clientProfile, office, roleAssignment, session, user } from "../db/schema";
import { type Actor, type ActorRole, officeScope, policy } from "../policy";
import { loadTarget, parse, rolesInput, uuid } from "./common";

export type UserRow = {
  id: string;
  name: string;
  email: string;
  status: "active" | "disabled";
  twoFactorEnabled: boolean;
  roles: ActorRole[];
};

async function rolesFor(userIds: string[]) {
  const map = new Map<string, ActorRole[]>();
  if (userIds.length === 0) return map;
  const rows = await db.select().from(roleAssignment).where(inArray(roleAssignment.userId, userIds));
  for (const r of rows) map.set(r.userId, [...(map.get(r.userId) ?? []), { role: r.role, officeId: r.officeId }]);
  return map;
}

/** Owner: everyone. Manager: people with a role in an office they manage. */
export async function listUsers(actor: Actor): Promise<UserRow[]> {
  if (!policy.seeUsers(actor)) throw new ForbiddenError();
  const scope = officeScope(actor, "manager");
  let ids: string[] | null = null;
  if (scope !== null) {
    if (scope.length === 0) return [];
    const rows = await db
      .selectDistinct({ userId: roleAssignment.userId })
      .from(roleAssignment)
      .where(inArray(roleAssignment.officeId, scope));
    ids = rows.map((r) => r.userId);
    if (ids.length === 0) return [];
  }
  const users = await db
    .select({ id: user.id, name: user.name, email: user.email, status: user.status, twoFactorEnabled: user.twoFactorEnabled })
    .from(user)
    .where(ids ? inArray(user.id, ids) : undefined)
    .orderBy(asc(user.name));
  const roles = await rolesFor(users.map((u) => u.id));
  return users.map((u) => ({ ...u, roles: roles.get(u.id) ?? [] }));
}

export async function getUser(actor: Actor, id: string) {
  if (!uuid.safeParse(id).success) throw new NotFoundError();
  const [u] = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      status: user.status,
      twoFactorEnabled: user.twoFactorEnabled,
      locale: user.locale,
      timeZone: user.timeZone,
      createdAt: user.createdAt,
    })
    .from(user)
    .where(eq(user.id, id));
  if (!u) throw new NotFoundError();
  const target = await loadTarget(id);
  if (!policy.viewUser(actor, target)) throw new NotFoundError();
  const sessions = policy.endSessions(actor, target)
    ? await db
        .select({ id: session.id, createdAt: session.createdAt, ipAddress: session.ipAddress, userAgent: session.userAgent })
        .from(session)
        .where(and(eq(session.userId, id), sql`${session.expiresAt} > now()`))
    : [];
  return { ...u, roles: target.roles, sessions, target };
}

/** Replaces the person's roles. The actor must be allowed to grant every role in the new set that they add. */
export async function setUserRoles(actor: Actor, userId: string, input: unknown) {
  const roles = parse(rolesInput, input);
  const target = await loadTarget(parse(uuid, userId));
  if (!policy.viewUser(actor, target)) throw new NotFoundError();
  if (!policy.editUserRoles(actor, target)) throw new ForbiddenError();
  const key = (r: ActorRole) => `${r.role}:${r.officeId ?? ""}`;
  const before = new Set(target.roles.map(key));
  const after = new Set(roles.map(key));
  const added = roles.filter((r) => !before.has(key(r)));
  const removed = target.roles.filter((r) => !after.has(key(r)));
  if (added.length && !policy.grantRoles(actor, added)) throw new ForbiddenError();
  // a manager may only remove roles they could have granted
  if (removed.length && !policy.grantRoles(actor, removed)) throw new ForbiddenError();

  await db.transaction(async (tx) => {
    if (removed.some((r) => r.role === "owner")) {
      const owners = await tx.select({ id: roleAssignment.id }).from(roleAssignment).where(eq(roleAssignment.role, "owner")).for("update");
      if (owners.length <= 1) throw new AppError("lastOwner");
    }
    for (const r of removed) {
      await tx
        .delete(roleAssignment)
        .where(
          and(
            eq(roleAssignment.userId, userId),
            eq(roleAssignment.role, r.role),
            r.officeId ? eq(roleAssignment.officeId, r.officeId) : isNull(roleAssignment.officeId),
          ),
        );
    }
    if (added.length) await tx.insert(roleAssignment).values(added.map((r) => ({ userId, ...r })));
    const clientRole = roles.find((r) => r.role === "client");
    if (clientRole?.officeId) {
      await tx.insert(clientProfile).values({ userId, officeId: clientRole.officeId }).onConflictDoNothing();
    }
    if (added.length || removed.length) {
      await logAction(tx, actor, {
        action: "user.roles_changed",
        entityType: "user",
        entityId: userId,
        officeId: roles.find((r) => r.officeId)?.officeId ?? target.roles.find((r) => r.officeId)?.officeId ?? null,
        oldValues: { roles: target.roles },
        newValues: { roles },
      });
    }
  });
}

export async function setUserStatus(actor: Actor, userId: string, status: "active" | "disabled") {
  const target = await loadTarget(parse(uuid, userId));
  if (!policy.viewUser(actor, target)) throw new NotFoundError();
  if (!policy.disableUser(actor, target)) throw new ForbiddenError();
  await db.transaction(async (tx) => {
    const [before] = await tx.select({ status: user.status }).from(user).where(eq(user.id, userId)).for("update");
    if (!before) throw new NotFoundError();
    if (before.status === status) return;
    await tx.update(user).set({ status, updatedAt: new Date() }).where(eq(user.id, userId));
    if (status === "disabled") await tx.delete(session).where(eq(session.userId, userId));
    await logAction(tx, actor, {
      action: status === "disabled" ? "user.disabled" : "user.enabled",
      entityType: "user",
      entityId: userId,
      officeId: target.roles.find((r) => r.officeId)?.officeId ?? null,
      oldValues: { status: before.status },
      newValues: { status },
    });
  });
}

/** Ends every session of the person. `exceptSessionToken` keeps the caller's own session alive. */
export async function endUserSessions(actor: Actor, userId: string) {
  const target = await loadTarget(parse(uuid, userId));
  if (!policy.viewUser(actor, target)) throw new NotFoundError();
  if (!policy.endSessions(actor, target)) throw new ForbiddenError();
  await db.transaction(async (tx) => {
    const ended = await tx.delete(session).where(eq(session.userId, userId)).returning({ id: session.id });
    await logAction(tx, actor, {
      action: "user.sessions_ended",
      entityType: "user",
      entityId: userId,
      officeId: target.roles.find((r) => r.officeId)?.officeId ?? null,
      newValues: { count: ended.length },
    });
  });
}

const profileInput = z.object({ locale: z.enum(["en", "ka"]), timeZone: z.string().min(1).max(64) });

export async function updateOwnProfile(actor: Actor, input: unknown) {
  const v = parse(profileInput, input);
  try {
    new Intl.DateTimeFormat("en", { timeZone: v.timeZone });
  } catch {
    throw new AppError("invalid", { field: "timeZone" });
  }
  await db.update(user).set({ ...v, updatedAt: new Date() }).where(eq(user.id, actor.userId));
}

export async function listOffices() {
  return db.select().from(office).orderBy(asc(office.name));
}

const officeInput = z.object({ name: z.string().trim().min(1).max(100), timeZone: z.string().min(1).max(64) });

export async function createOffice(actor: Actor, input: unknown) {
  if (!policy.manageOffices(actor)) throw new ForbiddenError();
  const v = parse(officeInput, input);
  await db.transaction(async (tx) => {
    const [dupe] = await tx.select({ id: office.id }).from(office).where(eq(office.name, v.name));
    if (dupe) throw new AppError("duplicate");
    const [o] = await tx.insert(office).values(v).returning();
    await logAction(tx, actor, { action: "office.created", entityType: "office", entityId: o!.id, officeId: o!.id, newValues: v });
  });
}
