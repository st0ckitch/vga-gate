"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionState } from "@/components/action-form";
import { run, str } from "@/server/actions";
import { requireSession } from "@/server/auth/session";
import { deleteSavedSearch, saveManualLot, saveSearch } from "@/server/services/lots";
import { setWatch } from "@/server/services/watch";

const FIELDS = ["auction", "lotNumber", "itemId", "link", "vin", "year", "make", "model", "engineCc", "fuel", "steering", "titleType", "state", "yardName", "saleDate", "saleTime", "saleTimeZone", "primaryDamage", "odometer", "notes"];

export async function saveLotAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const id = await saveManualLot(actor, str(data, "id") || null, Object.fromEntries(FIELDS.map((f) => [f, str(data, f)])));
    revalidatePath("/lots", "layout");
    redirect(`/lots/${id}`);
  });
}

export async function watchAction(data: FormData) {
  const actor = await requireSession();
  await run(async () => {
    await setWatch(actor, str(data, "lotId"), str(data, "on") === "1");
    revalidatePath("/lots", "layout");
    revalidatePath("/watchlist");
  });
}

export async function saveSearchAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const filters = Object.fromEntries(new URLSearchParams(str(data, "query")));
    await saveSearch(actor, { name: str(data, "name"), filters, alert: data.get("alert") === "on" });
    revalidatePath("/lots");
  });
}

export async function deleteSearchAction(data: FormData) {
  const actor = await requireSession();
  await run(async () => {
    await deleteSavedSearch(actor, str(data, "id"));
    revalidatePath("/lots");
  });
}
