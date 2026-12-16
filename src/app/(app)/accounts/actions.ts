"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/components/action-form";
import { codes, run, str } from "@/server/actions";
import { requireSession } from "@/server/auth/session";
import { revealBuyerNumber, saveAccount, saveBidder } from "@/server/services/accounts";

export async function saveAccountAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const id = str(data, "id") || null;
    const saved = await saveAccount(actor, id, {
      auction: str(data, "auction"),
      label: str(data, "label"),
      officeId: str(data, "officeId"),
      buyerNumber: str(data, "buyerNumber"),
      feeTier: str(data, "feeTier"),
      allowedStates: codes(data, "allowedStates"),
      licenceExpiry: str(data, "licenceExpiry"),
      paymentDeadlineDays: str(data, "paymentDeadlineDays"),
      freeStorageDays: str(data, "freeStorageDays"),
      notes: str(data, "notes"),
      active: data.get("active") === "on",
    });
    revalidatePath("/accounts", "layout");
    if (!id) redirect(`/accounts/${saved}`);
  });
}

export async function saveBidderAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await saveBidder(actor, str(data, "accountId"), { userId: str(data, "userId"), approvedOn: str(data, "approvedOn"), status: str(data, "status") });
    revalidatePath("/accounts", "layout");
  });
}

/** Returns the number to the owner's browser once. The call is written to the action log. */
export async function revealBuyerNumberAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => (await revealBuyerNumber(actor, str(data, "id"))) ?? "–");
}
