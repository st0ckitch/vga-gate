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

  // ---- bids ----
  requestBid: (a: Actor) => a.roles.length > 0,
  /** managers of the request's office, and the owner. Self-approval is checked separately against the setting */
  approveBid: (a: Actor, b: { officeId: string | null }) => isOwner(a) || (b.officeId !== null && officesWith(a, "manager").includes(b.officeId)),
  seeApprovals: (a: Actor) => isOwner(a) || hasRole(a, "manager"),
  seeBidderList: (a: Actor) => hasRole(a, "bidder") || isOwner(a),
  viewBid(a: Actor, b: { requesterId: string; clientId: string | null; bidderId: string | null; officeId: string | null }): boolean {
    if (a.userId === b.requesterId || a.userId === b.clientId || a.userId === b.bidderId) return true;
    if (isOwner(a)) return true;
    return b.officeId !== null && a.roles.some((r) => STAFF_ROLES.includes(r.role) && r.officeId === b.officeId);
  },
  /** account, bidder, staff note and overrides are for staff */
  seeBidStaffFields: (a: Actor) => isStaff(a),
  /** approved -> placed: the assigned bidder and nobody else, not even the owner */
  recordPlaced: (a: Actor, b: { bidderId: string | null }) => b.bidderId !== null && a.userId === b.bidderId,
  recordResult: (a: Actor, b: { bidderId: string | null; officeId: string | null }) =>
    a.userId === b.bidderId || isOwner(a) || (b.officeId !== null && officesWith(a, "manager").includes(b.officeId)),
  cancelBid: (a: Actor, b: { requesterId: string; officeId: string | null }) =>
    a.userId === b.requesterId || isOwner(a) || (b.officeId !== null && officesWith(a, "manager").includes(b.officeId)),
  // ---- purchases ----
  seePurchases: (a: Actor) => a.roles.length > 0,
  viewPurchase(a: Actor, p: { clientId: string | null; requesterId: string; officeId: string | null }): boolean {
    if (a.userId === p.clientId || a.userId === p.requesterId) return true;
    if (isOwner(a)) return true;
    return p.officeId !== null && a.roles.some((r) => STAFF_ROLES.includes(r.role) && r.officeId === p.officeId);
  },
  /** accountant or manager of the office, or the owner */
  managePurchase: (a: Actor, p: { officeId: string | null }) =>
    isOwner(a) || (p.officeId !== null && a.roles.some((r) => (r.role === "accountant" || r.role === "manager") && r.officeId === p.officeId)),

  // ---- invoices and reports ----
  seeInvoices: (a: Actor) => a.roles.length > 0,
  /** accountants of the office and the owner write invoices and record payments */
  manageInvoices: (a: Actor, i: { officeId: string | null }) => isOwner(a) || (i.officeId !== null && officesWith(a, "accountant").includes(i.officeId)),
  canInvoice: (a: Actor) => isOwner(a) || hasRole(a, "accountant"),
  /** staff of the office read every invoice. A client reads their own once it is sent, never a draft */
  viewInvoice(a: Actor, i: { clientId: string; officeId: string | null; status: string }): boolean {
    if (isOwner(a)) return true;
    if (i.officeId !== null && a.roles.some((r) => STAFF_ROLES.includes(r.role) && r.officeId === i.officeId)) return true;
    return a.userId === i.clientId && i.status !== "draft";
  },
  seeReports: (a: Actor) => isOwner(a) || hasRole(a, "manager") || hasRole(a, "accountant"),

  // ---- partners (5.14) ----
  managePartners: (a: Actor) => isOwner(a),
  actAsPartner: (a: Actor) => !!a.partnerId,

  // ---- action log ----
  viewLogRow: (a: Actor, row: { officeId: string | null }) =>
    isOwner(a) || (row.officeId !== null && officesWith(a, "manager").includes(row.officeId)),

  // ---- clients ----
  /** Staff of the client's office, or the client. Everyone else gets "not found". */
  viewClient(a: Actor, c: { userId: string; officeId: string; partnerId?: string | null }): boolean {
    if (a.userId === c.userId) return true;
    if (isOwner(a)) return true;
    // a partner sees its own clients, and only those: partners are isolated from each other like clients are
    if (a.partnerId && c.partnerId === a.partnerId) return true;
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
