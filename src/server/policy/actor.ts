import type { Role } from "../db/schema";
import { STAFF_ROLES } from "../db/schema";

export type ActorRole = { role: Role; officeId: string | null };

export type Actor = {
  userId: string;
  name: string;
  email: string;
  locale: string;
  timeZone: string;
  twoFactorEnabled: boolean;
  roles: ActorRole[];
  /** the partner company this person acts for (5.14), if any */
  partnerId?: string | null;
};

export const isOwner = (a: Actor) => a.roles.some((r) => r.role === "owner");
export const hasRole = (a: Actor, role: Role) => a.roles.some((r) => r.role === role);
export const isStaff = (a: Actor) => a.roles.some((r) => STAFF_ROLES.includes(r.role));
export const isClientOnly = (a: Actor) => a.roles.length > 0 && a.roles.every((r) => r.role === "client");

/** Offices where the actor holds the role. Owners are handled by the caller: they cover every office. */
export function officesWith(a: Actor, role: Role): string[] {
  return a.roles.filter((r) => r.role === role && r.officeId).map((r) => r.officeId as string);
}
