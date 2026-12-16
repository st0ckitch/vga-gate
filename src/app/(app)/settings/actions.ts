"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/action-form";
import { run } from "@/server/actions";
import { requireSession } from "@/server/auth/session";
import { setSetting, SETTINGS, type SettingKey } from "@/server/services/settings";

export async function saveSettingsAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    for (const key of Object.keys(SETTINGS) as SettingKey[]) await setSetting(actor, key, data.get(key) === "on");
    revalidatePath("/settings");
  });
}
