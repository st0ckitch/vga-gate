import { getTranslations } from "next-intl/server";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import type { ActionState } from "@/components/action-form";
import { AppError } from "@/lib/errors";
import { money } from "@/lib/format";
import type { LimitFailure } from "./services/limits";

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
    // a blocked request says which limit failed and by how much
    const failures = (e as { failures?: LimitFailure[] }).failures;
    if (e instanceof AppError && Array.isArray(failures)) {
      const tl = await getTranslations("limits");
      const isMoney = (f: LimitFailure) => f.limit === "maxBidPerLot" || f.limit === "maxExposure";
      const lines = failures.map((f) => {
        const name = tl(`name_${f.limit}`);
        if (f.reason === "exceeded") return tl("exceeded", { name, by: isMoney(f) ? money(f.by ?? "0") : (f.by ?? ""), limit: isMoney(f) ? money(f.limitValue ?? "0") : (f.limitValue ?? "") });
        if (f.reason === "expired") return tl("expired", { name, date: f.limitValue ?? "" });
        return tl(f.reason, { name });
      });
      return { error: `${tl("blocked")} ${lines.join(" ")}` };
    }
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
