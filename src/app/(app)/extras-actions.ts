"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/components/action-form";
import { codes, list, run, str } from "@/server/actions";
import { requireSession } from "@/server/auth/session";
import { NOTIFY_MODES } from "@/server/db/schema";
import { createTelegramCode, disconnectTelegram, setAlertModes } from "@/server/services/alerts";
import { createApiKey, revokeApiKey } from "@/server/services/api-keys";
import { estimateDamage } from "@/server/services/damage";
import { filesFrom } from "@/server/services/documents";
import { NOTIFICATION_TYPES } from "@/server/services/notifications";
import { assignPartnerUser, partnerInviteClient, partnerSetClientLimits, savePartner } from "@/server/services/partners";
import { createWebhook, setWebhookActive } from "@/server/services/webhooks";

export async function damageAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const { id, cached } = await estimateDamage(actor, filesFrom(data, "photos", 10), str(data, "note") || null, str(data, "lotId") || null);
    redirect(`/damage/${id}${cached ? "?cached=1" : ""}`);
  });
}

export async function alertModesAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const modes: Record<string, string> = {};
    for (const t of NOTIFICATION_TYPES) {
      const v = str(data, `mode_${t}`);
      if ((NOTIFY_MODES as readonly string[]).includes(v)) modes[t] = v;
    }
    await setAlertModes(actor, modes);
    revalidatePath("/profile");
  });
}

/** Returns the one-time code as the success message. */
export async function telegramCodeAction(): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => `/start ${await createTelegramCode(actor)}`);
}

export async function telegramDisconnectAction(): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await disconnectTelegram(actor);
    revalidatePath("/profile");
  });
}

/** The key is returned once, as the success message. It is not stored anywhere readable. */
export async function createKeyAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const { key } = await createApiKey(actor, { name: str(data, "name"), scopes: list(data, "scopes"), actsAs: str(data, "actsAs") });
    revalidatePath("/settings/integrations");
    return key;
  });
}

export async function revokeKeyAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await revokeApiKey(actor, str(data, "id"));
    revalidatePath("/settings/integrations");
  });
}

export async function createWebhookAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const { secret } = await createWebhook(actor, { url: str(data, "url"), events: list(data, "events") });
    revalidatePath("/settings/integrations");
    return secret;
  });
}

export async function toggleWebhookAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await setWebhookActive(actor, str(data, "id"), str(data, "active") === "1");
    revalidatePath("/settings/integrations");
  });
}

export async function savePartnerAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await savePartner(actor, str(data, "id") || null, { name: str(data, "name"), officeId: str(data, "officeId"), maxClients: str(data, "maxClients"), maxBidPerLotCap: str(data, "maxBidPerLotCap"), maxExposureCap: str(data, "maxExposureCap"), active: data.get("active") === "on" });
    revalidatePath("/partners");
  });
}

export async function partnerPersonAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await assignPartnerUser(actor, str(data, "partnerId"), str(data, "email"));
    revalidatePath("/partners");
  });
}

export async function partnerInviteAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await partnerInviteClient(actor, { email: str(data, "email"), name: str(data, "name") });
    revalidatePath("/partner");
  });
}

export async function partnerLimitsAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await partnerSetClientLimits(actor, str(data, "clientId"), {
      maxBidPerLot: str(data, "maxBidPerLot"), maxExposure: str(data, "maxExposure"), maxActiveBids: str(data, "maxActiveBids"), maxUnpaidPurchases: str(data, "maxUnpaidPurchases"),
      allowedAuctions: list(data, "allowedAuctions"), allowedStates: codes(data, "allowedStates"), bidTypes: list(data, "bidTypes"), autoApproveAmount: "", validUntil: str(data, "validUntil"),
    });
    revalidatePath("/partner", "layout");
  });
}
