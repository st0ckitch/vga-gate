"use server";

import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/action-form";
import { AppError } from "@/lib/errors";
import { run, str } from "@/server/actions";
import { requireSession } from "@/server/auth/session";
import { filesFrom } from "@/server/services/documents";
import { recordPayment, sendInvoice, updateInvoice, voidInvoice } from "@/server/services/invoices";

const refresh = () => revalidatePath("/invoices", "layout");

export async function saveInvoiceAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const lines = str(data, "lines")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l, i) => {
        // description; quantity; unit price. The description may itself contain semicolons.
        const parts = l.split(";").map((x) => x.trim());
        if (parts.length < 3) throw new AppError("stepLine", { line: i + 1 });
        const unitPrice = parts.pop()!.replace(/[\s,]/g, "");
        const quantity = parts.pop()!.replace(/[\s,]/g, "");
        return { description: parts.join("; "), quantity, unitPrice };
      });
    await updateInvoice(actor, str(data, "id"), { language: str(data, "language"), issueDate: str(data, "issueDate"), dueDate: str(data, "dueDate"), notes: str(data, "notes"), lines });
    refresh();
  });
}

export async function sendInvoiceAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await sendInvoice(actor, str(data, "id"));
    refresh();
  });
}

export async function voidInvoiceAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    await voidInvoice(actor, str(data, "id"), str(data, "reason"));
    refresh();
  });
}

export async function paymentAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const [proof = null] = filesFrom(data, "proof", 1);
    await recordPayment(actor, str(data, "id"), { amount: str(data, "amount"), paidOn: str(data, "paidOn"), method: str(data, "method"), note: str(data, "note") }, proof);
    refresh();
  });
}
