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
  const { sendLicenceAlerts } = await import("../services/accounts");
  await sendLicenceAlerts();
  const { deliverDaily } = await import("../services/alerts");
  await deliverDaily();
  const { pruneStaleUploads } = await import("../services/imports");
  await pruneStaleUploads();
  const { pruneOutbox } = await import("../mail");
  await pruneOutbox();
  const { dailyBackup } = await import("../backup");
  console.log(await dailyBackup().catch((e) => `backup FAILED: ${e instanceof Error ? e.message : e}`));
}

export async function runBidsTick() {
  const { expireBids } = await import("../services/bids");
  await expireBids();
}

export async function deliverWebhook(_deliveryId: string) {
  const { deliverDueWebhooks } = await import("../services/webhooks");
  await deliverDueWebhooks();
}

export async function deliverNotifications() {
  const { deliverInstant, pollTelegram } = await import("../services/alerts");
  await pollTelegram();
  await deliverInstant();
  const { deliverDueWebhooks } = await import("../services/webhooks");
  await deliverDueWebhooks();
}
