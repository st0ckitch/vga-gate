"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/components/action-form";
import { run, str } from "@/server/actions";
import { requireSession } from "@/server/auth/session";
import { filesFrom } from "@/server/services/documents";
import { createInvoice } from "@/server/services/invoices";
import { setPurchaseStage, setRealCost, setShipping } from "@/server/services/purchases";

export async function stageAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await setPurchaseStage(actor, str(data, "id"), { stage: str(data, "stage"), happenedOn: str(data, "happenedOn"), note: str(data, "note"), filesForClient: data.get("filesForClient") === "on" }, filesFrom(data, "files"));
    revalidatePath("/purchases", "layout");
  });
}

export async function shippingAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await setShipping(actor, str(data, "id"), { containerNumber: str(data, "containerNumber"), shippingLine: str(data, "shippingLine"), trackingLink: str(data, "trackingLink"), titleReceived: data.get("titleReceived") === "on" });
    revalidatePath("/purchases", "layout");
  });
}

export async function realCostAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const [key = "", label = ""] = str(data, "line").split("|");
    const other = key === "other";
    await setRealCost(actor, str(data, "id"), { key: other ? `other:${Date.now()}` : key, label: other ? str(data, "label") : label, amount: str(data, "amount"), currency: str(data, "currency"), note: "" });
    revalidatePath("/purchases", "layout");
  });
}

export async function createInvoiceAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const id = await createInvoice(actor, { purchaseId: str(data, "purchaseId"), language: str(data, "language") });
    revalidatePath("/invoices", "layout");
    redirect(`/invoices/${id}`);
  });
}
