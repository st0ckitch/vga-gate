"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { LOCALE_COOKIE } from "@/i18n/request";
import { getActor } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { user } from "@/server/db/schema";

/** Allowed before sign-in too: it only stores a display preference. */
export async function setLocaleAction(data: FormData) {
  const locale = data.get("locale") === "ka" ? "ka" : "en";
  (await cookies()).set(LOCALE_COOKIE, locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", httpOnly: true });
  const actor = await getActor();
  if (actor) await db.update(user).set({ locale }).where(eq(user.id, actor.userId));
  revalidatePath("/", "layout");
}
