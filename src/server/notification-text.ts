import { dateTimeIn } from "@/lib/format";

type T = { (key: string, values?: Record<string, string | number>): string; has(key: string): boolean };

/**
 * The sentence for one alert, in the reader's language and time zone.
 * Any ISO timestamp in the data is offered to the message as {when}.
 */
export function notificationText(t: T, type: string, data: Record<string, string | number | null>, timeZone: string, locale: string): string {
  const key = `notifications.${type}`;
  if (!t.has(key)) return type;
  const values: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(data)) values[k] = v ?? "";
  const iso = data.saleAt ?? data.dueAt;
  values.when = typeof iso === "string" && !Number.isNaN(Date.parse(iso)) ? dateTimeIn(new Date(iso), timeZone, locale) : "";
  try {
    return t(key, values);
  } catch {
    return type;
  }
}
