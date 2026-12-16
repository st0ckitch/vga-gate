import { randomUUID } from "node:crypto";
import { db } from "@/server/db/client";
import { clientProfile, office, roleAssignment, type Role, user } from "@/server/db/schema";
import { loadActor } from "@/server/auth/session";
import type { Actor } from "@/server/policy";

export async function makeOffice(name = "Office " + randomUUID().slice(0, 8)) {
  const [o] = await db.insert(office).values({ name }).returning();
  return o!;
}

/** Creates a user directly (no invitation) with the given roles and returns the actor. */
export async function makeUser(roles: { role: Role; officeId: string | null }[], name = "User"): Promise<Actor> {
  const email = `${randomUUID()}@example.test`;
  const [u] = await db.insert(user).values({ email, name, emailVerified: true, twoFactorEnabled: true }).returning();
  if (roles.length) await db.insert(roleAssignment).values(roles.map((r) => ({ userId: u!.id, ...r })));
  const c = roles.find((r) => r.role === "client");
  if (c?.officeId) await db.insert(clientProfile).values({ userId: u!.id, officeId: c.officeId });
  return (await loadActor(u!.id))!;
}

export const makeOwner = () => makeUser([{ role: "owner", officeId: null }], "Owner");
