"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/components/action-form";
import { run, str } from "@/server/actions";
import { requireSession } from "@/server/auth/session";
import { approveBid, cancelBid, createBidRequest, LimitError, recordAwaitingSeller, recordLost, recordPlaced, recordWon, rejectBid, submitBidRequest } from "@/server/services/bids";
import { markPaid } from "@/server/services/purchases";

const refresh = () => {
  revalidatePath("/bids", "layout");
  revalidatePath("/lots", "layout");
  revalidatePath("/purchases", "layout");
};

/** Creates the request and sends it. If a limit blocks, the draft is kept and its page explains why. */
export async function createBidAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const id = await createBidRequest(actor, { lotId: str(data, "lotId"), maxAmount: str(data, "maxAmount"), bidType: str(data, "bidType"), clientId: str(data, "clientId"), officeId: str(data, "officeId"), note: str(data, "note"), parentId: str(data, "parentId") });
    try {
      await submitBidRequest(actor, id);
    } catch (e) {
      if (!(e instanceof LimitError)) throw e;
      refresh();
      redirect(`/bids/${id}?blocked=1`);
    }
    refresh();
    redirect(`/bids/${id}`);
  });
}

export async function submitBidAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await submitBidRequest(actor, str(data, "id"), str(data, "overrideReason") || null);
    refresh();
  });
}

export async function approveBidAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const [accountId = "", bidderId = ""] = str(data, "assignment").split(":");
    await approveBid(actor, str(data, "id"), { accountId, bidderId, titleConfirmed: data.get("titleConfirmed") === "on", limitOverrideReason: str(data, "limitOverrideReason"), overdueOverrideReason: str(data, "overdueOverrideReason"), staffNote: str(data, "staffNote") });
    refresh();
  });
}

const simple = (fn: (actor: Awaited<ReturnType<typeof requireSession>>, data: FormData) => Promise<unknown>) =>
  async function action(_: ActionState, data: FormData): Promise<ActionState> {
    const actor = await requireSession();
    return run(async () => {
      await fn(actor, data);
      refresh();
    });
  };

export const rejectBidAction = simple((a, d) => rejectBid(a, str(d, "id"), str(d, "reason")));
export const cancelBidAction = simple((a, d) => cancelBid(a, str(d, "id")));
export const placedAction = simple((a, d) => recordPlaced(a, str(d, "id"), str(d, "amount")));
export const awaitingAction = simple((a, d) => recordAwaitingSeller(a, str(d, "id")));
export const wonAction = simple((a, d) => recordWon(a, str(d, "id"), str(d, "finalPrice")));
export const lostAction = simple((a, d) => recordLost(a, str(d, "id")));
export const markPaidAction = simple((a, d) => markPaid(a, str(d, "id"), str(d, "paid") === "1"));
