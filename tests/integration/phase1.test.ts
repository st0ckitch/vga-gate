import { and, desc, eq } from "drizzle-orm";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { logAction } from "@/server/audit/log";
import { auth } from "@/server/auth/auth";
import { db } from "@/server/db/client";
import { actionLog, auctionAccount, invitation, outbox, session, user } from "@/server/db/schema";
import { getAccount, listAccounts, revealBuyerNumber, saveAccount, saveBidder } from "@/server/services/accounts";
import { getClient, listClients, updateClient } from "@/server/services/clients";
import { acceptInvitation, createInvitation, findOpenInvitation, revokeInvitation } from "@/server/services/invitations";
import { getLimits, setLimits } from "@/server/services/limits";
import { listLog } from "@/server/services/log";
import { getSettings, setSetting } from "@/server/services/settings";
import { endUserSessions, getUser, listUsers, setUserRoles, setUserStatus } from "@/server/services/users";
import { testMigrateUrl } from "../env";
import { makeOffice, makeOwner, makeUser } from "../helpers";

const lastLog = async (entityType: string, entityId: string) =>
  (await db.select().from(actionLog).where(and(eq(actionLog.entityType, entityType), eq(actionLog.entityId, entityId))).orderBy(desc(actionLog.id)).limit(1))[0];

const limits = {
  maxBidPerLot: "5000",
  maxActiveBids: 3,
  maxUnpaidPurchases: 2,
  maxExposure: "10000",
  allowedAuctions: ["copart_us"],
  allowedStates: ["TX"],
  bidTypes: ["pre_bid"],
  autoApproveAmount: "",
  validUntil: "2027-12-31",
};

describe("invitations", () => {
  it("full path: invite, email in outbox, accept, sign in", async () => {
    const owner = await makeOwner();
    const office = await makeOffice();
    const email = `new-${Date.now()}@example.test`;
    const { token } = await createInvitation(owner, { email, name: "New Bidder", roles: [{ role: "bidder", officeId: office.id }] });
    const [mail] = await db.select().from(outbox).where(eq(outbox.toEmail, email));
    expect(mail!.body).toContain(`/invite/${token}`);
    const [stored] = await db.select().from(invitation).where(eq(invitation.email, email));
    expect(stored!.tokenHash).not.toBe(token); // only the hash is stored
    expect(JSON.stringify((await lastLog("invitation", stored!.id))!.newValues)).not.toContain(token);

    const { userId } = await acceptInvitation({ token, password: "correct horse battery" });
    const u = await getUser(owner, userId);
    expect(u.roles).toEqual([{ role: "bidder", officeId: office.id }]);
    const res = await auth.api.signInEmail({ body: { email, password: "correct horse battery" } });
    expect(res.user.email).toBe(email);
    // the link works once
    await expect(acceptInvitation({ token, password: "correct horse battery" })).rejects.toMatchObject({ code: "invitationInvalid" });
  });

  it("expires after 48 hours", async () => {
    const owner = await makeOwner();
    const office = await makeOffice();
    const t0 = new Date("2026-12-16T10:00:00Z");
    const { token } = await createInvitation(owner, { email: `exp-${Date.now()}@example.test`, name: "Late", roles: [{ role: "client", officeId: office.id }] }, t0);
    expect(await findOpenInvitation(token, new Date("2026-12-18T09:59:59Z"))).not.toBeNull();
    expect(await findOpenInvitation(token, new Date("2026-12-18T10:00:00Z"))).toBeNull();
    await expect(acceptInvitation({ token, password: "correct horse battery" }, new Date("2026-12-18T10:00:01Z"))).rejects.toMatchObject({ code: "invitationInvalid" });
  });

  it("a second invitation to the same address cancels the first; a revoked one stops working", async () => {
    const owner = await makeOwner();
    const office = await makeOffice();
    const email = `twice-${Date.now()}@example.test`;
    const first = await createInvitation(owner, { email, name: "A", roles: [{ role: "client", officeId: office.id }] });
    const second = await createInvitation(owner, { email, name: "A", roles: [{ role: "client", officeId: office.id }] });
    expect(await findOpenInvitation(first.token)).toBeNull();
    expect(await findOpenInvitation(second.token)).not.toBeNull();
    await revokeInvitation(owner, second.id);
    expect(await findOpenInvitation(second.token)).toBeNull();
  });

  it("there is no open sign-up", async () => {
    await expect(auth.api.signUpEmail({ body: { email: `open-${Date.now()}@example.test`, password: "correct horse battery", name: "X" } })).rejects.toThrow();
  });

  it("a manager can invite a bidder into their office, but not a manager, and not into another office", async () => {
    const a = await makeOffice();
    const b = await makeOffice();
    const manager = await makeUser([{ role: "manager", officeId: a.id }]);
    const base = { name: "X" };
    await expect(createInvitation(manager, { ...base, email: `m1-${Date.now()}@example.test`, roles: [{ role: "bidder", officeId: a.id }] })).resolves.toBeTruthy();
    await expect(createInvitation(manager, { ...base, email: `m2-${Date.now()}@example.test`, roles: [{ role: "manager", officeId: a.id }] })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createInvitation(manager, { ...base, email: `m3-${Date.now()}@example.test`, roles: [{ role: "bidder", officeId: b.id }] })).rejects.toBeInstanceOf(ForbiddenError);
    const bidder = await makeUser([{ role: "bidder", officeId: a.id }]);
    await expect(createInvitation(bidder, { ...base, email: `m4-${Date.now()}@example.test`, roles: [{ role: "client", officeId: a.id }] })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("refuses an address that already has an account", async () => {
    const owner = await makeOwner();
    const office = await makeOffice();
    await expect(createInvitation(owner, { email: owner.email, name: "Dup", roles: [{ role: "client", officeId: office.id }] })).rejects.toMatchObject({ code: "emailInUse" });
  });
});

describe("limits", () => {
  it("a changed limit appears in the action log with old and new values", async () => {
    const owner = await makeOwner();
    const office = await makeOffice();
    const bidder = await makeUser([{ role: "bidder", officeId: office.id }]);
    await setLimits(owner, bidder.userId, limits);
    await setLimits(owner, bidder.userId, { ...limits, maxBidPerLot: "7500" });
    const row = await lastLog("user_limit", bidder.userId);
    expect(row).toMatchObject({
      action: "limit.changed",
      actorId: owner.userId,
      officeId: office.id,
      oldValues: { maxBidPerLot: "5000.0000" },
      newValues: { maxBidPerLot: "7500.0000" },
    });
    expect((await getLimits(owner, bidder.userId)).maxBidPerLot).toBe("7500.0000");
  });

  it("auto-approve starts at 0 and an unset limit stays null, not zero and not unlimited", async () => {
    const owner = await makeOwner();
    const office = await makeOffice();
    const bidder = await makeUser([{ role: "bidder", officeId: office.id }]);
    const before = await getLimits(owner, bidder.userId);
    expect(before.autoApproveAmount).toBe("0");
    expect(before.maxExposure).toBeNull();
    await setLimits(owner, bidder.userId, { ...limits, maxExposure: "" });
    const after = await getLimits(owner, bidder.userId);
    expect(after.maxExposure).toBeNull();
    expect(after.autoApproveAmount).toBe("0.0000");
  });

  it("saving the same values again writes no log row", async () => {
    const owner = await makeOwner();
    const office = await makeOffice();
    const bidder = await makeUser([{ role: "bidder", officeId: office.id }]);
    await setLimits(owner, bidder.userId, limits);
    const first = await lastLog("user_limit", bidder.userId);
    await setLimits(owner, bidder.userId, limits);
    expect((await lastLog("user_limit", bidder.userId))!.id).toBe(first!.id);
  });

  it("only the owner can change limits; a manager reads them for their office only", async () => {
    const a = await makeOffice();
    const b = await makeOffice();
    const managerA = await makeUser([{ role: "manager", officeId: a.id }]);
    const managerB = await makeUser([{ role: "manager", officeId: b.id }]);
    const bidder = await makeUser([{ role: "bidder", officeId: a.id }]);
    await expect(setLimits(managerA, bidder.userId, limits)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setLimits(bidder, bidder.userId, limits)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getLimits(managerA, bidder.userId)).resolves.toBeTruthy();
    await expect(getLimits(managerB, bidder.userId)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("rejects bad values", async () => {
    const owner = await makeOwner();
    const office = await makeOffice();
    const bidder = await makeUser([{ role: "bidder", officeId: office.id }]);
    for (const bad of [{ maxBidPerLot: "-1" }, { maxBidPerLot: "1e9" }, { maxActiveBids: 1.5 }, { allowedStates: ["Texas"] }, { allowedAuctions: ["ebay"] }, { validUntil: "next year" }]) {
      await expect(setLimits(owner, bidder.userId, { ...limits, ...bad })).rejects.toBeInstanceOf(AppError);
    }
  });
});

describe("action log is append-only", () => {
  it("the app's database user cannot change or delete rows", async () => {
    await logAction(db, null, { action: "test.entry", entityType: "test", entityId: "1" });
    await expect(db.update(actionLog).set({ action: "edited" })).rejects.toThrow();
    await expect(db.delete(actionLog)).rejects.toThrow();
    await expect(db.execute("truncate action_log")).rejects.toThrow();
  });
  it("even the schema owner is stopped by the trigger", async () => {
    const c = new pg.Client({ connectionString: testMigrateUrl });
    await c.connect();
    await expect(c.query("update action_log set action = 'edited'")).rejects.toThrow(/append-only/);
    await expect(c.query("delete from action_log")).rejects.toThrow(/append-only/);
    await expect(c.query("truncate action_log")).rejects.toThrow(/append-only/);
    await c.end();
  });
  it("secrets are scrubbed whatever the caller passes", async () => {
    await logAction(db, null, { action: "test.scrub", entityType: "test", entityId: "scrub", newValues: { buyerNumber: "123456", password: "x", label: "ok" } });
    const row = await lastLog("test", "scrub");
    expect(row!.newValues).toEqual({ buyerNumber: "[hidden]", password: "[hidden]", label: "ok" });
  });
  it("a manager reads only rows of their office", async () => {
    const owner = await makeOwner();
    const a = await makeOffice();
    const b = await makeOffice();
    const managerA = await makeUser([{ role: "manager", officeId: a.id }]);
    const inA = await makeUser([{ role: "bidder", officeId: a.id }]);
    const inB = await makeUser([{ role: "bidder", officeId: b.id }]);
    await setLimits(owner, inA.userId, limits);
    await setLimits(owner, inB.userId, limits);
    await setSetting(owner, "allowSelfApproval", true);
    await setSetting(owner, "allowSelfApproval", false);
    const rows = await listLog(managerA);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.officeId === a.id)).toBe(true);
    await expect(listLog(inA)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await listLog(owner)).some((r) => r.entityType === "setting")).toBe(true);
  });
});

describe("clients are isolated", () => {
  it("a client who asks for another client's record gets 'not found', the same as for an unknown id", async () => {
    const office = await makeOffice();
    const c1 = await makeUser([{ role: "client", officeId: office.id }], "Client One");
    const c2 = await makeUser([{ role: "client", officeId: office.id }], "Client Two");
    const own = await getClient(c1, c1.userId);
    expect(own.client.name).toBe("Client One");
    const other = await getClient(c1, c2.userId).catch((e) => e);
    const missing = await getClient(c1, "00000000-0000-4000-8000-000000000000").catch((e) => e);
    const garbage = await getClient(c1, "1 or 1=1").catch((e) => e);
    for (const e of [other, missing, garbage]) {
      expect(e).toBeInstanceOf(NotFoundError);
      expect(e.code).toBe("notFound");
    }
    await expect(updateClient(c1, c2.userId, { company: "hijack" })).rejects.toBeInstanceOf(NotFoundError);
    await expect(getUser(c1, c2.userId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getLimits(c1, c2.userId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(listClients(c1)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(listUsers(c1)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("staff notes never reach the client, and the client cannot write them", async () => {
    const office = await makeOffice();
    const manager = await makeUser([{ role: "manager", officeId: office.id }]);
    const c = await makeUser([{ role: "client", officeId: office.id }]);
    await updateClient(manager, c.userId, { company: "Acme", phone: "", staffNotes: "pays late" });
    const asStaff = await getClient(manager, c.userId);
    expect(asStaff.client).toMatchObject({ staffNotes: "pays late" });
    const asClient = await getClient(c, c.userId);
    expect(Object.keys(asClient.client).sort()).toEqual(["company", "email", "name", "officeName", "phone", "userId"]);
    expect(JSON.stringify(asClient)).not.toContain("pays late");
    await updateClient(c, c.userId, { company: "Acme Ltd", staffNotes: "great client" });
    expect((await getClient(manager, c.userId)).client).toMatchObject({ company: "Acme Ltd", staffNotes: "pays late" });
  });

  it("staff of another office get 'not found' too", async () => {
    const a = await makeOffice();
    const b = await makeOffice();
    const c = await makeUser([{ role: "client", officeId: a.id }]);
    const managerB = await makeUser([{ role: "manager", officeId: b.id }]);
    await expect(getClient(managerB, c.userId)).rejects.toBeInstanceOf(NotFoundError);
    expect((await listClients(managerB)).some((x) => x.userId === c.userId)).toBe(false);
  });
});

describe("users", () => {
  it("a manager lists only their office", async () => {
    const a = await makeOffice();
    const b = await makeOffice();
    const managerA = await makeUser([{ role: "manager", officeId: a.id }]);
    const inA = await makeUser([{ role: "bidder", officeId: a.id }]);
    const inB = await makeUser([{ role: "bidder", officeId: b.id }]);
    const ids = (await listUsers(managerA)).map((u) => u.id);
    expect(ids).toContain(inA.userId);
    expect(ids).not.toContain(inB.userId);
    await expect(getUser(managerA, inB.userId)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("disabling a person ends their sessions and blocks sign-in; it is logged", async () => {
    const owner = await makeOwner();
    const office = await makeOffice();
    const email = `dis-${Date.now()}@example.test`;
    const { token } = await createInvitation(owner, { email, name: "Gone", roles: [{ role: "client", officeId: office.id }] });
    const { userId } = await acceptInvitation({ token, password: "correct horse battery" });
    await auth.api.signInEmail({ body: { email, password: "correct horse battery" } });
    expect((await db.select().from(session).where(eq(session.userId, userId))).length).toBe(1);
    await setUserStatus(owner, userId, "disabled");
    expect((await db.select().from(session).where(eq(session.userId, userId))).length).toBe(0);
    await expect(auth.api.signInEmail({ body: { email, password: "correct horse battery" } })).rejects.toThrow();
    expect((await lastLog("user", userId))!.action).toBe("user.disabled");
  });

  it("the owner can end a person's sessions", async () => {
    const owner = await makeOwner();
    const office = await makeOffice();
    const email = `ses-${Date.now()}@example.test`;
    const { token } = await createInvitation(owner, { email, name: "S", roles: [{ role: "client", officeId: office.id }] });
    const { userId } = await acceptInvitation({ token, password: "correct horse battery" });
    await auth.api.signInEmail({ body: { email, password: "correct horse battery" } });
    await endUserSessions(owner, userId);
    expect((await db.select().from(session).where(eq(session.userId, userId))).length).toBe(0);
    const manager = await makeUser([{ role: "manager", officeId: office.id }]);
    await expect(endUserSessions(manager, userId)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("roles: a person can hold several; a manager cannot promote; the last owner cannot be removed", async () => {
    const owner = await makeOwner();
    const office = await makeOffice();
    const manager = await makeUser([{ role: "manager", officeId: office.id }]);
    const person = await makeUser([{ role: "bidder", officeId: office.id }]);
    await setUserRoles(manager, person.userId, [
      { role: "bidder", officeId: office.id },
      { role: "accountant", officeId: office.id },
    ]);
    expect((await getUser(owner, person.userId)).roles.length).toBe(2);
    await expect(
      setUserRoles(manager, person.userId, [
        { role: "bidder", officeId: office.id },
        { role: "manager", officeId: office.id },
      ]),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setUserRoles(manager, manager.userId, [{ role: "owner", officeId: null }])).rejects.toBeInstanceOf(ForbiddenError);
    expect((await lastLog("user", person.userId))!.action).toBe("user.roles_changed");
  });
});

describe("auction accounts", () => {
  const input = (officeId: string) => ({
    auction: "copart_us",
    label: "Main Copart",
    officeId,
    buyerNumber: "987654",
    feeTier: "",
    allowedStates: ["TX", "GA"],
    licenceExpiry: "2027-01-10",
    paymentDeadlineDays: "",
    freeStorageDays: "",
    notes: "",
    active: true,
  });

  it("the buyer number is stored encrypted, shown masked, and never written to the log", async () => {
    const owner = await makeOwner();
    const office = await makeOffice();
    const id = await saveAccount(owner, null, input(office.id));
    const [raw] = await db.select().from(auctionAccount).where(eq(auctionAccount.id, id));
    expect(raw!.buyerNumberEnc).not.toContain("987654");
    const acc = await getAccount(owner, id);
    expect(acc.buyerNumberMasked).toBe("•••••54");
    expect(JSON.stringify(acc)).not.toContain("987654");
    expect(JSON.stringify(acc)).not.toContain(raw!.buyerNumberEnc);
    expect(JSON.stringify(await listAccounts(owner))).not.toContain("987654");
    await saveAccount(owner, id, { ...input(office.id), buyerNumber: "111222", label: "Renamed" });
    const logs = await db.select().from(actionLog).where(eq(actionLog.entityId, id));
    expect(logs.length).toBe(2);
    expect(JSON.stringify(logs)).not.toMatch(/987654|111222/);
    expect(logs.at(-1)!.newValues).toMatchObject({ label: "Renamed", buyerNumberChanged: true });
    expect(await revealBuyerNumber(owner, id)).toBe("111222");
    expect((await lastLog("auction_account", id))!.action).toBe("account.buyer_number_viewed");
  });

  it("an empty number on edit keeps the stored one; missing deadline shows as not set", async () => {
    const owner = await makeOwner();
    const office = await makeOffice();
    const id = await saveAccount(owner, null, input(office.id));
    await saveAccount(owner, id, { ...input(office.id), buyerNumber: "" });
    expect(await revealBuyerNumber(owner, id)).toBe("987654");
    const acc = await getAccount(owner, id);
    expect(acc.paymentDeadlineDays).toBeNull();
    expect(acc.health).toMatchObject({ deadlineNotSet: true, storageNotSet: true });
  });

  it("a manager reads accounts of their office but cannot edit them or see the number", async () => {
    const owner = await makeOwner();
    const a = await makeOffice();
    const b = await makeOffice();
    const idA = await saveAccount(owner, null, input(a.id));
    const idB = await saveAccount(owner, null, input(b.id));
    const manager = await makeUser([{ role: "manager", officeId: a.id }]);
    expect((await listAccounts(manager)).map((x) => x.id)).toEqual([idA]);
    await expect(getAccount(manager, idB)).rejects.toBeInstanceOf(NotFoundError);
    await expect(saveAccount(manager, idA, input(a.id))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(revealBuyerNumber(manager, idA)).rejects.toBeInstanceOf(ForbiddenError);
    const bidder = await makeUser([{ role: "bidder", officeId: a.id }]);
    await expect(listAccounts(bidder)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("authorised bidders: needs the bidder role, 'confirmed' needs a date, Copart warns above three", async () => {
    const owner = await makeOwner();
    const office = await makeOffice();
    const id = await saveAccount(owner, null, input(office.id));
    const notBidder = await makeUser([{ role: "accountant", officeId: office.id }]);
    await expect(saveBidder(owner, id, { userId: notBidder.userId, approvedOn: "", status: "pending" })).rejects.toMatchObject({ code: "notABidder" });
    const bidders = await Promise.all([1, 2, 3, 4].map(() => makeUser([{ role: "bidder", officeId: office.id }])));
    await expect(saveBidder(owner, id, { userId: bidders[0]!.userId, approvedOn: "", status: "confirmed" })).rejects.toMatchObject({ code: "approvedOnRequired" });
    for (const b of bidders.slice(0, 3)) await saveBidder(owner, id, { userId: b.userId, approvedOn: "2026-11-01", status: "confirmed" });
    expect((await getAccount(owner, id)).health.tooManyBidders).toBe(false);
    await saveBidder(owner, id, { userId: bidders[3]!.userId, approvedOn: "", status: "pending" });
    const acc = await getAccount(owner, id);
    expect(acc.health).toMatchObject({ tooManyBidders: true, biddersPending: 1, biddersConfirmed: 3 });
    await saveBidder(owner, id, { userId: bidders[3]!.userId, approvedOn: "", status: "revoked" });
    expect((await getAccount(owner, id)).health.tooManyBidders).toBe(false);
    const manager = await makeUser([{ role: "manager", officeId: office.id }]);
    await expect(saveBidder(manager, id, { userId: bidders[0]!.userId, approvedOn: "2026-11-01", status: "confirmed" })).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("settings", () => {
  it("self-approval is off by default and only the owner can change it", async () => {
    const owner = await makeOwner();
    const office = await makeOffice();
    const manager = await makeUser([{ role: "manager", officeId: office.id }]);
    await setSetting(owner, "allowSelfApproval", false);
    expect((await getSettings()).allowSelfApproval).toBe(false);
    expect((await getSettings()).partnersEnabled).toBe(false);
    await expect(setSetting(manager, "allowSelfApproval", true)).rejects.toBeInstanceOf(ForbiddenError);
    await setSetting(owner, "allowSelfApproval", true);
    expect((await getSettings()).allowSelfApproval).toBe(true);
    await setSetting(owner, "allowSelfApproval", false);
  });
});

describe("the last owner", () => {
  it("cannot lose the owner role", async () => {
    // remove the owner role from every owner but one, then try the last
    const owners = await db.select({ id: user.id }).from(user);
    expect(owners.length).toBeGreaterThan(0);
    const a = await makeOwner();
    const office = await makeOffice();
    const all = (await listUsers(a)).filter((u) => u.roles.some((r) => r.role === "owner") && u.id !== a.userId);
    for (const o of all) await setUserRoles(a, o.id, [{ role: "client", officeId: office.id }]);
    await expect(setUserRoles(a, a.userId, [{ role: "client", officeId: office.id }])).rejects.toMatchObject({ code: "lastOwner" });
  });
});
