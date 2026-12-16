import { describe, expect, it } from "vitest";
import { type Actor, officeScope, policy } from "@/server/policy";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const mk = (id: string, roles: Actor["roles"]): Actor => ({ userId: id, name: id, email: id + "@x.test", locale: "en", timeZone: "Asia/Tbilisi", twoFactorEnabled: true, roles });

const owner = mk("owner", [{ role: "owner", officeId: null }]);
const managerA = mk("mA", [{ role: "manager", officeId: A }]);
const bidderA = mk("bA", [{ role: "bidder", officeId: A }]);
const accountantA = mk("accA", [{ role: "accountant", officeId: A }]);
const clientA1 = mk("cA1", [{ role: "client", officeId: A }]);
const clientA2 = mk("cA2", [{ role: "client", officeId: A }]);
const clientB = mk("cB", [{ role: "client", officeId: B }]);
const managerB = mk("mB", [{ role: "manager", officeId: B }]);
const t = (a: Actor) => ({ userId: a.userId, roles: a.roles });

describe("pages by role", () => {
  const pages = ["seeUsers", "seeOffices", "seeAccounts", "seeLog", "seeSettings"] as const;
  const expected: Record<string, boolean[]> = {
    owner: [true, true, true, true, true],
    manager: [true, false, true, true, false],
    bidder: [false, false, false, false, false],
    accountant: [false, false, false, false, false],
    client: [false, false, false, false, false],
  };
  const actors = { owner, manager: managerA, bidder: bidderA, accountant: accountantA, client: clientA1 };
  for (const [role, actor] of Object.entries(actors)) {
    it(role, () => {
      expect(pages.map((p) => policy[p](actor))).toEqual(expected[role]);
    });
  }
});

describe("users", () => {
  it("a manager sees people of their own office only", () => {
    expect(policy.viewUser(managerA, t(bidderA))).toBe(true);
    expect(policy.viewUser(managerA, t(clientB))).toBe(false);
    expect(policy.viewUser(managerA, t(owner))).toBe(false);
  });
  it("everyone sees themselves, nobody else by default", () => {
    expect(policy.viewUser(bidderA, t(bidderA))).toBe(true);
    expect(policy.viewUser(bidderA, t(clientA1))).toBe(false);
    expect(policy.viewUser(clientA1, t(clientA2))).toBe(false);
  });
  it("a manager cannot hand out owner or manager, or roles in another office", () => {
    expect(policy.grantRoles(managerA, [{ role: "bidder", officeId: A }])).toBe(true);
    expect(policy.grantRoles(managerA, [{ role: "client", officeId: A }])).toBe(true);
    expect(policy.grantRoles(managerA, [{ role: "manager", officeId: A }])).toBe(false);
    expect(policy.grantRoles(managerA, [{ role: "owner", officeId: null }])).toBe(false);
    expect(policy.grantRoles(managerA, [{ role: "bidder", officeId: B }])).toBe(false);
    expect(policy.grantRoles(managerA, [])).toBe(false);
  });
  it("other roles cannot hand out anything", () => {
    for (const a of [bidderA, accountantA, clientA1]) expect(policy.grantRoles(a, [{ role: "client", officeId: A }])).toBe(false);
  });
  it("owner role has no office, every other role has one", () => {
    expect(policy.grantRoles(owner, [{ role: "owner", officeId: null }])).toBe(true);
    expect(policy.grantRoles(owner, [{ role: "owner", officeId: A }])).toBe(false);
    expect(policy.grantRoles(owner, [{ role: "manager", officeId: null }])).toBe(false);
  });
  it("nobody disables themselves; a manager cannot disable a manager or an owner", () => {
    expect(policy.disableUser(owner, t(owner))).toBe(false);
    expect(policy.disableUser(owner, t(managerA))).toBe(true);
    expect(policy.disableUser(managerA, t(bidderA))).toBe(true);
    expect(policy.disableUser(managerA, t(mk("m2", [{ role: "manager", officeId: A }])))).toBe(false);
    expect(policy.disableUser(managerA, t(clientB))).toBe(false);
  });
  it("a manager cannot change their own roles", () => {
    expect(policy.editUserRoles(managerA, t(managerA))).toBe(false);
  });
  it("only the owner ends other people's sessions", () => {
    expect(policy.endSessions(owner, t(bidderA))).toBe(true);
    expect(policy.endSessions(managerA, t(bidderA))).toBe(false);
    expect(policy.endSessions(bidderA, t(bidderA))).toBe(true);
  });
});

describe("limits, accounts, settings", () => {
  it("only the owner edits limits", () => {
    expect(policy.editLimits(owner)).toBe(true);
    for (const a of [managerA, bidderA, accountantA, clientA1]) expect(policy.editLimits(a)).toBe(false);
  });
  it("a manager reads limits in their office", () => {
    expect(policy.viewLimits(managerA, t(bidderA))).toBe(true);
    expect(policy.viewLimits(managerB, t(bidderA))).toBe(false);
  });
  it("accounts: owner manages, manager reads own office, buyer number is owner only", () => {
    expect(policy.manageAccounts(owner)).toBe(true);
    expect(policy.manageAccounts(managerA)).toBe(false);
    expect(policy.viewAccount(managerA, { officeId: A })).toBe(true);
    expect(policy.viewAccount(managerA, { officeId: B })).toBe(false);
    expect(policy.viewAccount(bidderA, { officeId: A })).toBe(false);
    expect(policy.revealBuyerNumber(managerA)).toBe(false);
  });
  it("log rows: manager sees own office, never rows without an office", () => {
    expect(policy.viewLogRow(managerA, { officeId: A })).toBe(true);
    expect(policy.viewLogRow(managerA, { officeId: B })).toBe(false);
    expect(policy.viewLogRow(managerA, { officeId: null })).toBe(false);
    expect(policy.viewLogRow(owner, { officeId: null })).toBe(true);
  });
});

describe("clients", () => {
  const recA1 = { userId: clientA1.userId, officeId: A };
  it("a client sees only their own record", () => {
    expect(policy.viewClient(clientA1, recA1)).toBe(true);
    expect(policy.viewClient(clientA2, recA1)).toBe(false);
    expect(policy.viewClient(clientB, recA1)).toBe(false);
  });
  it("staff see clients of their office only", () => {
    expect(policy.viewClient(managerA, recA1)).toBe(true);
    expect(policy.viewClient(accountantA, recA1)).toBe(true);
    expect(policy.viewClient(managerB, recA1)).toBe(false);
    expect(policy.viewClient(owner, recA1)).toBe(true);
  });
  it("a client never gets staff fields, even about themselves", () => {
    expect(policy.seeClientStaffFields(clientA1, recA1)).toBe(false);
  });
});

describe("officeScope", () => {
  it("null for the owner, own offices for a manager, nothing for others", () => {
    expect(officeScope(owner, "manager")).toBeNull();
    expect(officeScope(managerA, "manager")).toEqual([A]);
    expect(officeScope(bidderA, "manager")).toEqual([]);
  });
});
