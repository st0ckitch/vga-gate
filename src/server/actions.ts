import { getTranslations } from "next-intl/server";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import type { ActionState } from "@/components/action-form";
import { AppError } from "@/lib/errors";

/**
 * Wraps the body of a server action: known errors become a translated message,
 * unknown ones are logged (without form data) and shown as a generic failure.
 */
export async function run(fn: () => Promise<string | void>): Promise<ActionState> {
  const t = await getTranslations("errors");
  try {
    const message = await fn();
    return { ok: true, message: message ?? (await getTranslations("app"))("saved") };
  } catch (e) {
    if (isRedirectError(e)) throw e;
    if (e instanceof AppError) {
      return { error: t.has(e.code) ? t(e.code, e.params) : t("unexpected") };
    }
    console.error("action failed:", e instanceof Error ? e.message : "unknown error");
    return { error: t("unexpected") };
  }
}

/** FormData helpers */
export const str = (d: FormData, k: string) => {
  const v = d.get(k);
  return typeof v === "string" ? v : "";
};
export const list = (d: FormData, k: string) => d.getAll(k).filter((v): v is string => typeof v === "string" && v !== "");
/** "TX, ga  FL" -> ["TX","GA","FL"] */
export const codes = (d: FormData, k: string) =>
  str(d, k)
    .split(/[\s,;]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
/** role checkboxes are posted as "role:officeId" ("owner:" for the owner) */
export const rolesFrom = (d: FormData) =>
  list(d, "role").map((v) => {
    const [role, officeId] = v.split(":");
    return { role, officeId: officeId || null };
  });
