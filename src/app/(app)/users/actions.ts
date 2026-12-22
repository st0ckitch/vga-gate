"use server";

import { getTranslations } from "next-intl/server";
import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/action-form";
import { codes, list, rolesFrom, run, str } from "@/server/actions";
import { requireSession } from "@/server/auth/session";
import { createInvitation, revokeInvitation } from "@/server/services/invitations";
import { setLimits } from "@/server/services/limits";
import { createOffice, endUserSessions, setUserRoles, setUserStatus } from "@/server/services/users";

export async function inviteAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const { token } = await createInvitation(actor, { email: str(data, "email"), name: str(data, "name"), roles: rolesFrom(data) });
    revalidatePath("/users");
    const t = await getTranslations("users");
    // with no mail server the email only reaches the outbox table, so show the link for the owner to pass on
    if (!process.env.SMTP_URL) return t("inviteLink", { link: `${process.env.BETTER_AUTH_URL ?? ""}/invite/${token}` });
    return t("inviteSent");
  });
}

export async function revokeInvitationAction(data: FormData) {
  const actor = await requireSession();
  await run(async () => {
    await revokeInvitation(actor, str(data, "id"));
    revalidatePath("/users");
  });
}

export async function setRolesAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await setUserRoles(actor, str(data, "userId"), rolesFrom(data));
    revalidatePath("/users", "layout");
  });
}

export async function setStatusAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await setUserStatus(actor, str(data, "userId"), str(data, "status") === "active" ? "active" : "disabled");
    revalidatePath("/users", "layout");
  });
}

export async function endSessionsAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await endUserSessions(actor, str(data, "userId"));
    revalidatePath("/users", "layout");
  });
}

export async function setLimitsAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await setLimits(actor, str(data, "userId"), {
      maxBidPerLot: str(data, "maxBidPerLot"),
      maxActiveBids: str(data, "maxActiveBids"),
      maxUnpaidPurchases: str(data, "maxUnpaidPurchases"),
      maxExposure: str(data, "maxExposure"),
      allowedAuctions: list(data, "allowedAuctions"),
      allowedStates: codes(data, "allowedStates"),
      bidTypes: list(data, "bidTypes"),
      autoApproveAmount: str(data, "autoApproveAmount"),
      validUntil: str(data, "validUntil"),
      defaultAccountId: str(data, "defaultAccountId"),
      defaultBidderId: str(data, "defaultBidderId"),
    });
    revalidatePath("/users", "layout");
  });
}

export async function createOfficeAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await createOffice(actor, { name: str(data, "name"), timeZone: str(data, "timeZone") });
    revalidatePath("/offices");
  });
}
