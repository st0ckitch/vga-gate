import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { db } from "../db/client";
import { partner, partnerUser, roleAssignment, setting, user } from "../db/schema";
import { type Actor, isStaff } from "../policy";
import { auth } from "./auth";

export async function loadActor(userId: string): Promise<Actor | null> {
  const [u] = await db.select().from(user).where(eq(user.id, userId));
  if (!u || u.status !== "active") return null;
  const roles = await db
    .select({ role: roleAssignment.role, officeId: roleAssignment.officeId })
    .from(roleAssignment)
    .where(eq(roleAssignment.userId, userId));
  // acting for a partner only while that partner is active and the feature is switched on
  let pu: { partnerId: string } | undefined;
  if (roles.some((r) => r.role === "partner")) {
    const [row] = await db.select({ partnerId: partnerUser.partnerId, active: partner.active }).from(partnerUser).innerJoin(partner, eq(partner.id, partnerUser.partnerId)).where(eq(partnerUser.userId, userId));
    const [flag] = await db.select({ value: setting.value }).from(setting).where(eq(setting.key, "partnersEnabled"));
    if (row?.active && (flag?.value as { v?: unknown } | undefined)?.v === true) pu = { partnerId: row.partnerId };
  }
  return { userId: u.id, name: u.name, email: u.email, locale: u.locale, timeZone: u.timeZone, twoFactorEnabled: u.twoFactorEnabled, roles, partnerId: pu?.partnerId ?? null };
}

/** The signed-in person, or null. Cached for the length of one request. */
export const getActor = cache(async (): Promise<Actor | null> => {
  const s = await auth.api.getSession({ headers: await headers() });
  if (!s) return null;
  return loadActor(s.user.id);
});

/**
 * Every page and server action starts here.
 * Staff without two-step login are sent to set it up and can do nothing else.
 */
export async function requireSession(opts: { allowWithoutTwoFactor?: boolean } = {}): Promise<Actor> {
  const actor = await getActor();
  if (!actor) redirect("/sign-in");
  if (!opts.allowWithoutTwoFactor && isStaff(actor) && !actor.twoFactorEnabled) redirect("/two-factor/setup");
  return actor;
}

/** For pages: an actor who fails the check sees the same "not found" as for a page that does not exist. */
export async function requirePage(check: (a: Actor) => boolean): Promise<Actor> {
  const actor = await requireSession();
  if (!check(actor)) notFound();
  return actor;
}
