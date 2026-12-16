"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/components/action-form";
import { run, str } from "@/server/actions";
import { requireSession } from "@/server/auth/session";
import { saveQuote } from "@/server/services/quotes";

export async function saveQuoteAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const q = new URLSearchParams(str(data, "query"));
    const input: Record<string, unknown> = Object.fromEntries(q);
    input.extras = q.getAll("extras");
    const id = await saveQuote(actor, input);
    redirect(`/quotes/${id}`);
  });
}
