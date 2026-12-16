/**
 * Timed jobs. Each function is safe to run twice: everything it creates has a dedupe key.
 * Later phases add their own steps here.
 */
import { inArray } from "drizzle-orm";
import { db } from "../db/client";
import { roleAssignment } from "../db/schema";
import { importFreshness } from "../services/lots";
import { notify } from "../services/notifications";

/** Reminds staff when the newest Copart file is older than 24 hours. One reminder per person per day. */
export async function remindStaleImport(now = new Date()): Promise<number> {
  const f = await importFreshness(now);
  if (!f.stale) return 0;
  const staff = await db.selectDistinct({ userId: roleAssignment.userId }).from(roleAssignment).where(inArray(roleAssignment.role, ["owner", "manager"]));
  const day = now.toISOString().slice(0, 10);
  await notify(
    db,
    staff.map((s) => ({ userId: s.userId, type: "importStale" as const, data: { hours: f.hours }, link: "/imports", dedupeKey: `importStale:${s.userId}:${day}` })),
  );
  return staff.length;
}

export async function runDaily() {
  const { fetchNbgRate } = await import("../services/cost-tables");
  await fetchNbgRate();
  await remindStaleImport();
  const { sendPaymentAlerts } = await import("../services/purchases");
  await sendPaymentAlerts();
}

export async function runBidsTick() {
  const { expireBids } = await import("../services/bids");
  await expireBids();
}

export async function deliverWebhook(_deliveryId: string) {
  /* Phase 6 */
}

export async function deliverNotifications() {
  /* Phase 6 */
}
