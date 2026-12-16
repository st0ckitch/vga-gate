"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ActionState } from "@/components/action-form";
import { LOCALE_COOKIE } from "@/i18n/request";
import { run, str } from "@/server/actions";
import { requireSession } from "@/server/auth/session";
import { endUserSessions, updateOwnProfile } from "@/server/services/users";

export async function updateProfileAction(_: ActionState, data: FormData): Promise<ActionState> {
  const actor = await requireSession();
  return run(async () => {
    const locale = str(data, "locale") === "ka" ? "ka" : "en";
    await updateOwnProfile(actor, { locale, timeZone: str(data, "timeZone") });
    (await cookies()).set(LOCALE_COOKIE, locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", httpOnly: true });
    revalidatePath("/", "layout");
  });
}

export async function endMySessionsAction(): Promise<void> {
  const actor = await requireSession({ allowWithoutTwoFactor: true });
  await endUserSessions(actor, actor.userId);
  redirect("/sign-in");
}
