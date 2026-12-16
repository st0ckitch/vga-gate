import Decimal from "decimal.js";

/** Rounds half up to two decimals. For the screen and invoice lines only: stored values keep four. */
export function money(v: string | number | null | undefined, currency = "USD", locale = "en"): string {
  if (v === null || v === undefined || v === "") return "";
  const d = new Decimal(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const [int, frac = ""] = d.toFixed(2).split(".");
  const grouped = int!.replace(/\B(?=(\d{3})+(?!\d))/g, locale === "ka" ? " " : ",");
  return `${grouped}.${frac} ${currency}`;
}

export function dateTimeIn(at: Date, timeZone: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === "ka" ? "ka-GE" : "en-GB", { timeZone, dateStyle: "medium", timeStyle: "short" }).format(at);
}

export function dateIn(at: Date, timeZone: string, locale: string): string {
  return new Intl.DateTimeFormat(locale === "ka" ? "ka-GE" : "en-GB", { timeZone, dateStyle: "medium" }).format(at);
}
