import { and, desc, eq, isNull } from "drizzle-orm";
import { db, type DbOrTx } from "../db/client";
import { notification } from "../db/schema";
import type { Actor } from "../policy";

export const NOTIFICATION_TYPES = [
  "savedSearchMatch",
  "saleIn24h",
  "saleIn2h",
  "importStale",
  "approvalWaiting",
  "bidApproved",
  "bidRejected",
  "bidOverLimit",
  "bidWon",
  "paymentDue",
  "paymentOverdue",
  "licenceExpiring",
  "invoiceSent",
  "purchaseStage",
  "invoicePaid",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export type NewNotification = {
  userId: string;
  type: NotificationType;
  data: Record<string, string | number | null>;
  link?: string;
  /** the same key is stored once, so jobs can run again safely */
  dedupeKey?: string;
};

export async function notify(tx: DbOrTx, items: NewNotification[]) {
  if (items.length === 0) return;
  for (let i = 0; i < items.length; i += 500) {
    await tx
      .insert(notification)
      .values(items.slice(i, i + 500).map((n) => ({ userId: n.userId, type: n.type, data: n.data, link: n.link ?? null, dedupeKey: n.dedupeKey ?? null })))
      .onConflictDoNothing();
  }
}

export async function listNotifications(actor: Actor, limit = 100) {
  return db.select().from(notification).where(eq(notification.userId, actor.userId)).orderBy(desc(notification.createdAt)).limit(limit);
}

export async function unreadCount(actor: Actor) {
  return db.$count(notification, and(eq(notification.userId, actor.userId), isNull(notification.readAt)));
}

export async function markAllRead(actor: Actor) {
  await db.update(notification).set({ readAt: new Date() }).where(and(eq(notification.userId, actor.userId), isNull(notification.readAt)));
}
