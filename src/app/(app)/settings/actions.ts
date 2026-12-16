"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/action-form";
import { run } from "@/server/actions";
import { requireSession } from "@/server/auth/session";
import { BOOLEAN_SETTINGS, setSetting, TEXT_SETTINGS } from "@/server/services/settings";

export async function saveSettingsAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    // each form posts its own group, named in the hidden field "group"
    if (data.get("group") === "switches") for (const key of BOOLEAN_SETTINGS) await setSetting(actor, key, data.get(key) === "on");
    else for (const key of TEXT_SETTINGS) await setSetting(actor, key, String(data.get(key) ?? ""));
    revalidatePath("/settings");
  });
}
