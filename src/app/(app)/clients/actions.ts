"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/action-form";
import { run, str } from "@/server/actions";
import { requireSession } from "@/server/auth/session";
import { updateClient } from "@/server/services/clients";
import { eraseClient } from "@/server/services/privacy";

export async function updateClientAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    // the service decides which fields this person may write; extra fields are ignored
    await updateClient(actor, str(data, "userId"), { company: str(data, "company"), phone: str(data, "phone"), staffNotes: str(data, "staffNotes") });
    revalidatePath("/clients", "layout");
  });
}

export async function eraseClientAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await eraseClient(actor, str(data, "userId"), str(data, "confirm"));
    revalidatePath("/clients", "layout");
  });
}
