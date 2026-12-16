import { dateInZone } from "./dates";

/** Dates are plain YYYY-MM-DD strings: a deadline is a calendar day, not an instant. */
const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));
const add = (day: string, n: number) => iso(new Date(Date.parse(day + "T00:00:00Z") + n * 86400000));
const weekday = (day: string) => new Date(day + "T00:00:00Z").getUTCDay();

/** n-th given weekday of a month (n = -1 for the last). */
function nth(year: number, month: number, dow: number, n: number): string {
  if (n > 0) {
    const first = utc(year, month, 1);
    const offset = (dow - first.getUTCDay() + 7) % 7;
    return iso(utc(year, month, 1 + offset + (n - 1) * 7));
  }
  const last = utc(year, month + 1, 0);
  const offset = (last.getUTCDay() - dow + 7) % 7;
  return iso(utc(year, month, last.getUTCDate() - offset));
}

/** A holiday on Saturday is observed on Friday, on Sunday on Monday. */
function observed(day: string): string {
  const w = weekday(day);
  return w === 6 ? add(day, -1) : w === 0 ? add(day, 1) : day;
}

const cache = new Map<number, string[]>();

/** US federal holidays (5 U.S.C. 6103), as observed, that fall in the given year. */
export function usFederalHolidays(year: number): string[] {
  const hit = cache.get(year);
  if (hit) return hit;
  const of = (y: number) => [
    observed(iso(utc(y, 1, 1))), // New Year's Day
    nth(y, 1, 1, 3), // Martin Luther King Jr. Day
    nth(y, 2, 1, 3), // Washington's Birthday
    nth(y, 5, 1, -1), // Memorial Day
    observed(iso(utc(y, 6, 19))), // Juneteenth
    observed(iso(utc(y, 7, 4))), // Independence Day
    nth(y, 9, 1, 1), // Labor Day
    nth(y, 10, 1, 2), // Columbus Day
    observed(iso(utc(y, 11, 11))), // Veterans Day
    nth(y, 11, 4, 4), // Thanksgiving
    observed(iso(utc(y, 12, 25))), // Christmas
  ];
  // New Year's Day of the next year can be observed on 31 December of this one
  const days = [...new Set([...of(year), ...of(year + 1)])].filter((d) => d.startsWith(String(year))).sort();
  cache.set(year, days);
  return days;
}

export function isBusinessDay(day: string): boolean {
  const w = weekday(day);
  return w !== 0 && w !== 6 && !usFederalHolidays(Number(day.slice(0, 4))).includes(day);
}

/** The n-th business day after `day`. */
export function addBusinessDays(day: string, n: number): string {
  let d = day;
  let left = n;
  while (left > 0) {
    d = add(d, 1);
    if (isBusinessDay(d)) left--;
  }
  return d;
}

/** N business days after the sale date in the yard's time zone. N comes from the auction account. */
export function paymentDeadline(saleAt: Date, yardTimeZone: string, businessDays: number): { saleDate: string; due: string } {
  const saleDate = dateInZone(saleAt, yardTimeZone);
  return { saleDate, due: addBusinessDays(saleDate, businessDays) };
}
