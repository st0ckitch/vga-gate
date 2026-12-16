import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { diff, logAction } from "../audit/log";
import { db } from "../db/client";
import { clientProfile, office, STAFF_ROLES, user } from "../db/schema";
import { type Actor, isOwner, isStaff, policy } from "../policy";
import { emptyToNull, parse, uuid } from "./common";

/** The fields a client may see about a client record (their own). Nothing else is ever added here. */
export type ClientView = {
  userId: string;
  name: string;
  email: string;
  company: string | null;
  phone: string | null;
  officeName: string;
};
/** Staff also see the notes. */
export type ClientStaffView = ClientView & { officeId: string; staffNotes: string | null; priceListId: string | null };

async function load(id: string) {
  if (!uuid.safeParse(id).success) return null;
  const [row] = await db
    .select({
      userId: clientProfile.userId,
      officeId: clientProfile.officeId,
      company: clientProfile.company,
      phone: clientProfile.phone,
      staffNotes: clientProfile.staffNotes,
      priceListId: clientProfile.priceListId,
      partnerId: clientProfile.partnerId,
      name: user.name,
      email: user.email,
      officeName: office.name,
    })
    .from(clientProfile)
    .innerJoin(user, eq(user.id, clientProfile.userId))
    .innerJoin(office, eq(office.id, clientProfile.officeId))
    .where(eq(clientProfile.userId, id));
  return row ?? null;
}

/**
 * A client asking for another client's record gets NotFoundError, the same as for an id that does not exist.
 * The return type depends on who asks: the client view is built from an allow-list.
 */
export async function getClient(actor: Actor, id: string): Promise<{ staff: boolean; client: ClientView | ClientStaffView }> {
  const row = await load(id);
  if (!row || !policy.viewClient(actor, row)) throw new NotFoundError();
  const base: ClientView = {
    userId: row.userId,
    name: row.name,
    email: row.email,
    company: row.company,
    phone: row.phone,
    officeName: row.officeName,
  };
  if (policy.seeClientStaffFields(actor, row) && actor.userId !== row.userId) {
    return { staff: true, client: { ...base, officeId: row.officeId, staffNotes: row.staffNotes, priceListId: row.priceListId } };
  }
  return { staff: false, client: base };
}

export async function listClients(actor: Actor): Promise<ClientView[]> {
  if (!isStaff(actor)) throw new ForbiddenError();
  const offices = isOwner(actor) ? null : [...new Set(actor.roles.filter((r) => STAFF_ROLES.includes(r.role)).map((r) => r.officeId).filter((o): o is string => !!o))];
  if (offices !== null && offices.length === 0) return [];
  return db
    .select({
      userId: clientProfile.userId,
      name: user.name,
      email: user.email,
      company: clientProfile.company,
      phone: clientProfile.phone,
      officeName: office.name,
    })
    .from(clientProfile)
    .innerJoin(user, eq(user.id, clientProfile.userId))
    .innerJoin(office, eq(office.id, clientProfile.officeId))
    .where(offices ? inArray(clientProfile.officeId, offices) : undefined)
    .orderBy(asc(user.name));
}

const text = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max).nullable());
const ownInput = z.object({ company: text(200), phone: text(40) });
const staffInput = ownInput.extend({ staffNotes: text(4000) });

/** A client edits company and phone. Staff of the office also edit the notes. */
export async function updateClient(actor: Actor, id: string, input: unknown) {
  const row = await load(id);
  if (!row || !policy.viewClient(actor, row)) throw new NotFoundError();
  const asStaff = policy.seeClientStaffFields(actor, row) && actor.userId !== row.userId;
  // a partner may read its client's record, not change it
  if (!asStaff && actor.userId !== row.userId) throw new ForbiddenError();
  const v = asStaff ? parse(staffInput, input) : parse(ownInput, input);
  await db.transaction(async (tx) => {
    await tx.update(clientProfile).set(v).where(eq(clientProfile.userId, id));
    const before = asStaff ? { company: row.company, phone: row.phone, staffNotes: row.staffNotes } : { company: row.company, phone: row.phone };
    const d = diff(before, v);
    if (d.changed) {
      await logAction(tx, actor, {
        action: "client.changed",
        entityType: "client",
        entityId: id,
        officeId: row.officeId,
        oldValues: d.oldValues,
        newValues: d.newValues,
      });
    }
  });
}
