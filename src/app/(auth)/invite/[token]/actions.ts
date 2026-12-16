"use server";

import { redirect } from "next/navigation";
import type { ActionState } from "@/components/action-form";
import { AppError } from "@/lib/errors";
import { run, str } from "@/server/actions";
import { acceptInvitation } from "@/server/services/invitations";

/** Public by design: the secret is the single-use, 48-hour token in the link. */
export async function acceptInvitationAction(_: ActionState, data: FormData): Promise<ActionState> {
  return run(async () => {
    const password = str(data, "password");
    if (password.length < 10) throw new AppError("passwordShort");
    if (password !== str(data, "password2")) throw new AppError("passwordMismatch");
    await acceptInvitation({ token: str(data, "token"), password });
    redirect("/sign-in?created=1");
  });
}
