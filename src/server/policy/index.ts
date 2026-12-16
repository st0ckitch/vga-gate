/**
 * The single policy layer. Every server action, page and API route asks here.
 * Rules are pure functions of the actor and a small description of the target,
 * so they can be unit tested without a database.
 */
import type { Role } from "../db/schema";
import { STAFF_ROLES } from "../db/schema";
import { type Actor, type ActorRole, hasRole, isOwner, isStaff, officesWith } from "./actor";

export * from "./actor";

/** What the policy needs to know about another user. */
export type TargetUser = { userId: string; roles: ActorRole[] };

/** Roles a manager may hand out. Managers cannot create owners or other managers. */
export const MANAGER_GRANTABLE: readonly Role[] = ["bidder", "accountant", "client"];

const targetOffices = (t: TargetUser) => t.roles.map((r) => r.officeId).filter((o): o is string => !!o);
const targetIsSenior = (t: TargetUser) => t.roles.some((r) => r.role === "owner" || r.role === "manager");

/** True when the target belongs to an office the actor manages. */
export function managesUser(a: Actor, t: TargetUser): boolean {
  const mine = officesWith(a, "manager");
  return targetOffices(t).some((o) => mine.includes(o));
}

export const policy = {
  // ---- pages (also used to build the menu) ----
  seeUsers: (a: Actor) => isOwner(a) || hasRole(a, "manager"),
  seeOffices: (a: Actor) => isOwner(a),
  seeAccounts: (a: Actor) => isOwner(a) || hasRole(a, "manager"),
  seeLog: (a: Actor) => isOwner(a) || hasRole(a, "manager"),
  seeSettings: (a: Actor) => isOwner(a),

  // ---- users ----
  viewUser: (a: Actor, t: TargetUser) => isOwner(a) || a.userId === t.userId || managesUser(a, t),
  /** May the actor give out exactly these roles? Used for invitations and for role edits. */
  grantRoles(a: Actor, roles: ActorRole[]): boolean {
    if (roles.length === 0) return false;
    if (isOwner(a)) return roles.every((r) => (r.role === "owner" ? r.officeId === null : r.officeId !== null));
    const mine = officesWith(a, "manager");
    return roles.every((r) => MANAGER_GRANTABLE.includes(r.role) && r.officeId !== null && mine.includes(r.officeId));
  },
  editUserRoles(a: Actor, t: TargetUser): boolean {
    if (isOwner(a)) return true;
    if (a.userId === t.userId) return false;
    return managesUser(a, t) && !targetIsSenior(t);
  },
  disableUser(a: Actor, t: TargetUser): boolean {
    if (a.userId === t.userId) return false;
    if (isOwner(a)) return true;
    return managesUser(a, t) && !targetIsSenior(t);
  },
  endSessions: (a: Actor, t: TargetUser) => isOwner(a) || a.userId === t.userId,

  // ---- limits ----
  viewLimits: (a: Actor, t: TargetUser) => isOwner(a) || a.userId === t.userId || managesUser(a, t),
  editLimits: (a: Actor) => isOwner(a),

  // ---- offices, accounts, settings ----
  manageOffices: (a: Actor) => isOwner(a),
  viewAccount: (a: Actor, acc: { officeId: string }) => isOwner(a) || officesWith(a, "manager").includes(acc.officeId),
  manageAccounts: (a: Actor) => isOwner(a),
  revealBuyerNumber: (a: Actor) => isOwner(a),
  manageSettings: (a: Actor) => isOwner(a),

  // ---- lots ----
  /** every signed-in person with a role may read lots (rule 5: nobody else) */
  seeLots: (a: Actor) => a.roles.length > 0,
  manageLots: (a: Actor) => isStaff(a),
  importLots: (a: Actor) => isStaff(a),
  /** staff notes, seller and seller's minimum price */
  seeLotStaffFields: (a: Actor) => isStaff(a),
  /** a manager may look at the watchlists of people in their office */
  viewWatchlistOf: (a: Actor, t: TargetUser) => a.userId === t.userId || isOwner(a) || managesUser(a, t),

  // ---- costs ----
  /** fee tables, price lists, customs, titles and exchange rates are the owner's tables */
  manageCostTables: (a: Actor) => isOwner(a),
  seeCostTables: (a: Actor) => isStaff(a),
  /** cost price and margin: staff only, never a client, also not in API responses */
  seeCostAndMargin: (a: Actor) => isStaff(a),
  useCalculator: (a: Actor) => a.roles.length > 0,
  viewQuote(a: Actor, q: { createdBy: string; clientId: string | null; clientOfficeId: string | null }): boolean {
    if (a.userId === q.createdBy || a.userId === q.clientId) return true;
    if (isOwner(a)) return true;
    return q.clientOfficeId !== null && a.roles.some((r) => STAFF_ROLES.includes(r.role) && r.officeId === q.clientOfficeId);
  },

  // ---- action log ----
  viewLogRow: (a: Actor, row: { officeId: string | null }) =>
    isOwner(a) || (row.officeId !== null && officesWith(a, "manager").includes(row.officeId)),

  // ---- clients ----
  /** Staff of the client's office, or the client. Everyone else gets "not found". */
  viewClient(a: Actor, c: { userId: string; officeId: string }): boolean {
    if (a.userId === c.userId) return true;
    if (isOwner(a)) return true;
    return a.roles.some((r) => STAFF_ROLES.includes(r.role) && r.officeId === c.officeId);
  },
  seeClientStaffFields: (a: Actor, c: { userId: string; officeId: string }) =>
    isOwner(a) || a.roles.some((r) => STAFF_ROLES.includes(r.role) && r.officeId === c.officeId),
};

/**
 * Scope for list queries: null means "every office" (owner), otherwise the office ids the actor may read.
 * An empty array means nothing.
 */
export function officeScope(a: Actor, ...roles: Role[]): string[] | null {
  if (isOwner(a)) return null;
  return [...new Set(roles.flatMap((r) => officesWith(a, r)))];
}

export { isStaff };
