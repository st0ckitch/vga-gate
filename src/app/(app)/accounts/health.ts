import type { AccountHealth } from "@/server/services/accounts";

type T = (key: string, values?: Record<string, string | number>) => string;
export type Warning = { text: string; tone: "red" | "amber" | "neutral" };

/** Turns the health numbers into lines for the panel. Red blocks work, amber needs attention soon. */
export function healthWarnings(h: AccountHealth, t: T): Warning[] {
  const out: Warning[] = [];
  const l = h.licence;
  if (l.level === "notSet") out.push({ text: t("accounts.licenceNotSet"), tone: "amber" });
  else if (l.level === "expired") out.push({ text: t("accounts.licenceExpired"), tone: "red" });
  else if (l.level !== "ok") out.push({ text: t("accounts.licenceDays", { days: l.daysLeft ?? 0 }), tone: l.level === "7" ? "red" : "amber" });
  if (h.deadlineNotSet) out.push({ text: t("accounts.deadlineNotSet"), tone: "red" });
  if (h.biddersConfirmed === 0) out.push({ text: t("accounts.noConfirmedBidders"), tone: "red" });
  if (h.biddersPending > 0) out.push({ text: t("accounts.biddersPending", { count: h.biddersPending }), tone: "amber" });
  if (h.tooManyBidders) out.push({ text: t("accounts.tooManyBidders"), tone: "amber" });
  if (h.storageNotSet) out.push({ text: t("accounts.storageNotSet"), tone: "amber" });
  if (h.paymentsOverdue > 0) out.push({ text: t("accounts.paymentsOverdue", { count: h.paymentsOverdue }), tone: "red" });
  if (h.paymentsDue > 0) out.push({ text: t("accounts.paymentsDue", { count: h.paymentsDue }), tone: "amber" });
  if (h.paymentsDue + h.paymentsOverdue === 0) out.push({ text: t("accounts.paymentsNone"), tone: "neutral" });
  return out;
}
