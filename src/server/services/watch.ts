import { and, asc, eq, gt, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { db } from "../db/client";
import { lot, roleAssignment, user, watch } from "../db/schema";
import { type Actor, officeScope, policy } from "../policy";
import { loadTarget, parse, uuid } from "./common";
import { notify } from "./notifications";

export async function setWatch(actor: Actor, lotId: string, on: boolean) {
  if (!policy.seeLots(actor)) throw new ForbiddenError();
  parse(uuid, lotId);
  if (!on) {
    await db.delete(watch).where(and(eq(watch.userId, actor.userId), eq(watch.lotId, lotId)));
    return;
  }
  const [l] = await db.select({ id: lot.id }).from(lot).where(eq(lot.id, lotId));
  if (!l) throw new NotFoundError();
  await db.insert(watch).values({ userId: actor.userId, lotId }).onConflictDoNothing();
}

export async function isWatching(actor: Actor, lotId: string) {
  const [w] = await db.select({ lotId: watch.lotId }).from(watch).where(and(eq(watch.userId, actor.userId), eq(watch.lotId, lotId)));
  return !!w;
}

const columns = {
  lotId: lot.id,
  auction: lot.auction,
  lotNumber: lot.lotNumber,
  year: lot.year,
  make: lot.make,
  model: lot.model,
  saleAt: lot.saleAt,
  saleTimeZone: lot.saleTimeZone,
  highBid: lot.highBid,
  listed: lot.listed,
};

/** A watchlist is private. Only the person, the owner, and a manager of the person's office can read it. */
export async function getWatchlist(actor: Actor, userId: string) {
  if (!uuid.safeParse(userId).success) throw new NotFoundError();
  if (userId !== actor.userId && !policy.viewWatchlistOf(actor, await loadTarget(userId))) throw new NotFoundError();
  return db
    .select(columns)
    .from(watch)
    .innerJoin(lot, eq(lot.id, watch.lotId))
    .where(eq(watch.userId, userId))
    .orderBy(asc(sql`coalesce(${lot.saleAt}, 'infinity'::timestamptz)`));
}

/** For managers: who in my office is watching what. */
export async function officeWatchers(actor: Actor) {
  const scope = officeScope(actor, "manager");
  if (scope !== null && scope.length === 0) throw new ForbiddenError();
  const people = await db
    .selectDistinct({ id: user.id, name: user.name })
    .from(user)
    .innerJoin(watch, eq(watch.userId, user.id))
    .innerJoin(roleAssignment, eq(roleAssignment.userId, user.id))
    .where(and(ne(user.id, actor.userId), scope ? inArray(roleAssignment.officeId, scope) : undefined))
    .orderBy(asc(user.name));
  return people;
}

/**
 * Reminders 24 hours and 2 hours before the sale. Runs every few minutes.
 * The sale time each reminder was sent for is stored, so a sale that moves is reminded again.
 * The text is formatted later, in each person's own time zone.
 */
export async function sendSaleReminders(now = new Date()): Promise<number> {
  let sent = 0;
  for (const [hours, col, type] of [
    [24, watch.reminded24For, "saleIn24h"],
    [2, watch.reminded2For, "saleIn2h"],
  ] as const) {
    const until = new Date(now.getTime() + hours * 3600000);
    const due = await db
      .select({ userId: watch.userId, lotId: lot.id, saleAt: lot.saleAt, lotNumber: lot.lotNumber, year: lot.year, make: lot.make, model: lot.model })
      .from(watch)
      .innerJoin(lot, eq(lot.id, watch.lotId))
      .where(and(gt(lot.saleAt, now), lte(lot.saleAt, until), eq(lot.listed, true), or(isNull(col), ne(col, lot.saleAt))))
      .limit(5000);
    if (due.length === 0) continue;
    await db.transaction(async (tx) => {
      await notify(
        tx,
        due.map((d) => ({
          userId: d.userId,
          type,
          data: { lotNumber: d.lotNumber, car: [d.year, d.make, d.model].filter(Boolean).join(" "), saleAt: d.saleAt!.toISOString() },
          link: `/lots/${d.lotId}`,
          dedupeKey: `${type}:${d.userId}:${d.lotId}:${d.saleAt!.toISOString()}`,
        })),
      );
      for (const d of due) {
        await tx
          .update(watch)
          .set(hours === 24 ? { reminded24For: d.saleAt } : { reminded2For: d.saleAt })
          .where(and(eq(watch.userId, d.userId), eq(watch.lotId, d.lotId)));
      }
    });
    sent += due.length;
  }
  return sent;
}
