import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { auth } from "@/server/auth/auth";
import { db } from "@/server/db/client";
import { actionLog, clientProfile, outbox, session, user, watch } from "@/server/db/schema";
import { updateClient } from "@/server/services/clients";
import { acceptInvitation, createInvitation } from "@/server/services/invitations";
import { saveManualLot } from "@/server/services/lots";
import { eraseClient, exportClientData } from "@/server/services/privacy";
import { setWatch } from "@/server/services/watch";
import { loadActor } from "@/server/auth/session";
import { makeOffice, makeOwner, makeUser } from "../helpers";

describe("export and deletion on request (section 10)", () => {
  it("exports what is held about a client, without our cost prices or staff notes; erasing removes the person and keeps the legal records", async () => {
    const owner = await makeOwner();
    const office = await makeOffice();
    const manager = await makeUser([{ role: "manager", officeId: office.id }]);
    const other = await makeUser([{ role: "client", officeId: office.id }]);
    const email = `gdpr-${Date.now()}@example.test`;
    const { token } = await createInvitation(owner, { email, name: "Tamar Client", roles: [{ role: "client", officeId: office.id }] });
    const { userId } = await acceptInvitation({ token, password: "correct horse battery" });
    await auth.api.signInEmail({ body: { email, password: "correct horse battery" } });
    const client = (await loadActor(userId))!;
    await updateClient(manager, userId, { company: "Tamar LLC", phone: "+995 555 000 000", staffNotes: "PRIVATE-STAFF-NOTE" });
    const lotId = await saveManualLot(owner, null, { auction: "other", lotNumber: `G${Date.now()}`, vin: "", saleDate: "" });
    await setWatch(client, lotId, true);

    const data = await exportClientData(manager, userId);
    expect(data.person).toMatchObject({ name: "Tamar Client", email });
    expect(data.profile).toEqual({ company: "Tamar LLC", phone: "+995 555 000 000" });
    expect(data.watchlist.length).toBe(1);
    expect(JSON.stringify(data)).not.toContain("PRIVATE-STAFF-NOTE");
    await expect(exportClientData(other, userId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(exportClientData(client, userId)).rejects.toBeInstanceOf(ForbiddenError); // through staff, on request

    await expect(eraseClient(manager, userId, email)).rejects.toBeInstanceOf(ForbiddenError); // owner only
    await expect(eraseClient(owner, userId, "wrong@example.test")).rejects.toMatchObject({ code: "confirmMismatch" });
    await eraseClient(owner, userId, email);
    const [u] = await db.select().from(user).where(eq(user.id, userId));
    expect(u).toMatchObject({ name: "Erased client", status: "disabled", telegramChatId: null });
    expect(u!.email).not.toContain("gdpr");
    expect((await db.select().from(clientProfile).where(eq(clientProfile.userId, userId)))[0]).toMatchObject({ company: null, phone: null, staffNotes: null });
    expect((await db.select().from(session).where(eq(session.userId, userId))).length).toBe(0);
    expect((await db.select().from(watch).where(eq(watch.userId, userId))).length).toBe(0);
    await expect(auth.api.signInEmail({ body: { email, password: "correct horse battery" } })).rejects.toThrow();
    // the log says that it happened and who did it, without the erased details
    const [log] = await db.select().from(actionLog).where(eq(actionLog.entityId, userId)).orderBy(actionLog.id).then((r) => r.slice(-1));
    expect(log).toMatchObject({ action: "client.erased", actorId: owner.userId });
    expect(JSON.stringify(log)).not.toContain(email);
  });

  it("a password reset link is sent only for an existing account, with the same answer either way", async () => {
    const office = await makeOffice();
    const person = await makeUser([{ role: "client", officeId: office.id }]);
    const a = await auth.api.requestPasswordReset({ body: { email: person.email, redirectTo: "/reset-password" } });
    const b = await auth.api.requestPasswordReset({ body: { email: "nobody-here@example.test", redirectTo: "/reset-password" } });
    expect(a).toEqual(b);
    expect((await db.select().from(outbox).where(eq(outbox.toEmail, person.email))).length).toBe(1);
    expect((await db.select().from(outbox).where(eq(outbox.toEmail, "nobody-here@example.test"))).length).toBe(0);
  });
});
