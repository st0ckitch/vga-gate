/** Date helpers. No library: Intl knows every time zone. */

const knownZones = new Map<string, boolean>();
export function isValidTimeZone(tz: string): boolean {
  const known = knownZones.get(tz);
  if (known !== undefined) return known;
  const ok = checkTimeZone(tz);
  if (knownZones.size < 1000) knownZones.set(tz, ok);
  return ok;
}
function checkTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Offset of the zone at this instant, in minutes east of UTC. */
const formatters = new Map<string, Intl.DateTimeFormat>();
/** Building a formatter is slow, and an import asks for the same few zones 400,000 times. */
function formatter(timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formatters.set(timeZone, f);
  }
  return f;
}

function offsetMinutes(utc: Date, timeZone: string): number {
  const parts = formatter(timeZone).formatToParts(utc);
  const n = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return Math.round((asUtc - utc.getTime()) / 60000);
}

/** The instant at which the wall clock in `timeZone` shows the given date and time. */
export function zonedToUtc(y: number, m: number, d: number, h: number, mi: number, timeZone: string): Date {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let t = guess - offsetMinutes(new Date(guess), timeZone) * 60000;
  // second pass settles days when the clocks change
  t = guess - offsetMinutes(new Date(t), timeZone) * 60000;
  return new Date(t);
}

/** Calendar date (YYYY-MM-DD) of an instant in a zone. */
export function dateInZone(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** Abbreviations seen in US auction data. Anything else must be an IANA name. */
const ABBREVIATIONS: Record<string, string> = {
  EST: "America/New_York",
  EDT: "America/New_York",
  ET: "America/New_York",
  CST: "America/Chicago",
  CDT: "America/Chicago",
  CT: "America/Chicago",
  MST: "America/Denver",
  MDT: "America/Denver",
  MT: "America/Denver",
  PST: "America/Los_Angeles",
  PDT: "America/Los_Angeles",
  PT: "America/Los_Angeles",
  AKST: "America/Anchorage",
  AKDT: "America/Anchorage",
  HST: "Pacific/Honolulu",
  AST: "America/Halifax",
  ADT: "America/Halifax",
  NST: "America/St_Johns",
  NDT: "America/St_Johns",
  UTC: "UTC",
  GMT: "UTC",
};

export function resolveTimeZone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim();
  if (!v) return null;
  const abbr = ABBREVIATIONS[v.toUpperCase()];
  if (abbr) return abbr;
  return isValidTimeZone(v) && v.includes("/") ? v : null;
}

export type DateFormat = "auto" | "mdy" | "dmy" | "ymd";

/** Returns [year, month, day] or null. */
export function parseDate(raw: string, format: DateFormat): [number, number, number] | null {
  const v = raw.trim();
  if (!v) return null;
  let y: number, m: number, d: number;
  const digits = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(v);
  const other = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(v);
  if (digits && (format === "auto" || format === "ymd")) [y, m, d] = [Number(digits[1]), Number(digits[2]), Number(digits[3])];
  else if (iso && (format === "auto" || format === "ymd")) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (other && format !== "ymd") {
    const a = Number(other[1]);
    const b = Number(other[2]);
    y = Number(other[3]);
    if (y < 100) y += 2000;
    [m, d] = format === "dmy" ? [b, a] : [a, b];
  } else return null;
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return [y, m, d];
}

/** "1200", "12:00", "9:30 AM", "13:05:00" -> [hour, minute] */
export function parseTime(raw: string): [number, number] | null {
  const v = raw.trim().toUpperCase();
  if (!v) return null;
  const m = /^(\d{1,2}):?(\d{2})(?::\d{2})?\s*(AM|PM)?$/.exec(v) ?? /^(\d{1,2})()\s*(AM|PM)$/.exec(v);
  if (!m) return null;
  let h = Number(m[1]);
  const mi = m[2] ? Number(m[2]) : 0;
  if (m[3] === "PM" && h < 12) h += 12;
  if (m[3] === "AM" && h === 12) h = 0;
  if (h > 23 || mi > 59) return null;
  return [h, mi];
}
