import { type DateFormat, parseDate, parseTime, resolveTimeZone, zonedToUtc } from "@/lib/dates";
import type { ColumnMapping } from "../db/schema";
import { IMPORT_FIELDS } from "./fields";

/** One checked row, with the column names of the staging table. */
export type StagedLot = {
  lot_number: string;
  item_id: string | null;
  vin: string | null;
  year: number | null;
  make: string | null;
  model: string | null;
  trim: string | null;
  body_style: string | null;
  color: string | null;
  engine_cc: number | null;
  engine_text: string | null;
  fuel: string | null;
  drive: string | null;
  transmission: string | null;
  keys: boolean | null;
  run_and_drive: string | null;
  title_type: string | null;
  title_state: string | null;
  state: string | null;
  yard_name: string | null;
  odometer: number | null;
  primary_damage: string | null;
  secondary_damage: string | null;
  sale_at: string | null;
  sale_time_text: string | null;
  sale_time_zone: string | null;
  sale_status: string | null;
  high_bid: string | null;
  buy_now: string | null;
  est_retail: string | null;
  currency: string | null;
  seller: string | null;
  seller_minimum: string | null;
};

export const STAGED_COLUMNS: (keyof StagedLot)[] = [
  "lot_number", "item_id", "vin", "year", "make", "model", "trim", "body_style", "color", "engine_cc", "engine_text", "fuel", "drive",
  "transmission", "keys", "run_and_drive", "title_type", "title_state", "state", "yard_name", "odometer", "primary_damage",
  "secondary_damage", "sale_at", "sale_time_text", "sale_time_zone", "sale_status", "high_bid", "buy_now", "est_retail", "currency",
  "seller", "seller_minimum",
];

const MAX_TEXT = 300;
const clean = (v: string | undefined) => {
  const s = (v ?? "").replace(/\s+/g, " ").trim();
  return s ? s.slice(0, MAX_TEXT) : null;
};

function int(raw: string | null, min: number, max: number): number | null | "bad" {
  if (raw === null) return null;
  const v = raw.replace(/[,\s]/g, "");
  if (!/^-?\d+(\.0+)?$/.test(v)) return "bad";
  const n = Math.trunc(Number(v));
  return n < min || n > max ? "bad" : n;
}

/** "$1,250.00" -> "1250.00". Exact text in, exact text out: no floating point. */
function money(raw: string | null): string | null | "bad" {
  if (raw === null) return null;
  const v = raw.replace(/[$,\s]|USD|CAD/gi, "");
  if (v === "") return null;
  if (!/^\d{1,12}(\.\d{1,4})?$/.test(v)) return "bad";
  return v;
}

function bool(raw: string | null): boolean | null {
  if (raw === null) return null;
  const v = raw.toLowerCase();
  if (["yes", "y", "true", "1"].includes(v)) return true;
  if (["no", "n", "false", "0"].includes(v)) return false;
  return null;
}

/** "2.0L 4" -> 2000. Only when the text states litres or cm³. Otherwise the size stays unknown. */
export function engineCc(raw: string | null): number | null {
  if (!raw) return null;
  const cc = /(\d{3,5})\s*(cc|cm3|cm³)/i.exec(raw);
  if (cc) return Number(cc[1]);
  const l = /(\d{1,2}(?:\.\d)?)\s*L\b/i.exec(raw);
  if (l) {
    const n = Math.round(Number(l[1]) * 1000);
    return n >= 300 && n <= 12000 ? n : null;
  }
  return null;
}

export type ParsedRow = { ok: true; lot: StagedLot } | { ok: false; reason: string };

/**
 * Turns one row of the file into a lot, using the column matching the user chose.
 * A row is rejected only for a missing lot number or a value that cannot be read at all.
 */
export function parseRow(row: string[], mapping: ColumnMapping): ParsedRow {
  const get = (key: string) => {
    const i = mapping.columns[key];
    return i == null ? null : clean(row[i]);
  };
  const upper = (key: string) => get(key)?.toUpperCase() ?? null;

  const lotNumber = get("lotNumber");
  if (!lotNumber) return { ok: false, reason: "lot number is missing" };
  if (!/^[A-Za-z0-9-]{1,40}$/.test(lotNumber)) return { ok: false, reason: "lot number has unexpected characters" };

  const year = int(get("year"), 1900, 2100);
  if (year === "bad") return { ok: false, reason: "year cannot be read" };
  const odometer = int(get("odometer"), 0, 9_999_999);
  if (odometer === "bad") return { ok: false, reason: "odometer cannot be read" };

  const m: Record<string, string | null> = {};
  for (const key of ["highBid", "buyNow", "estRetail", "sellerMinimum"]) {
    const v = money(get(key));
    if (v === "bad") return { ok: false, reason: `${key} cannot be read` };
    m[key] = v;
  }

  const vin = upper("vin");
  if (vin && !/^[A-Z0-9*]{5,17}$/.test(vin)) return { ok: false, reason: "VIN has unexpected characters" };

  // sale time: UTC, plus the original text and zone
  const dateRaw = get("saleDate");
  const timeRaw = get("saleTime");
  const zoneRaw = get("timeZone");
  let saleAt: string | null = null;
  let zone: string | null = null;
  if (dateRaw && !/^0+$/.test(dateRaw)) {
    const d = parseDate(dateRaw, mapping.dateFormat as DateFormat);
    if (!d) return { ok: false, reason: "sale date cannot be read" };
    const t = timeRaw ? parseTime(timeRaw) : ([0, 0] as [number, number]);
    if (!t) return { ok: false, reason: "sale time cannot be read" };
    zone = resolveTimeZone(zoneRaw) ?? mapping.defaultTimeZone;
    saleAt = zonedToUtc(d[0], d[1], d[2], t[0], t[1], zone).toISOString();
  }

  const engineText = get("engine");
  return {
    ok: true,
    lot: {
      lot_number: lotNumber,
      item_id: get("itemId"),
      vin,
      year,
      make: upper("make"),
      model: upper("model"),
      trim: get("trim"),
      body_style: get("bodyStyle"),
      color: get("color"),
      engine_cc: engineCc(engineText),
      engine_text: engineText,
      fuel: upper("fuel"),
      drive: get("drive"),
      transmission: get("transmission"),
      keys: bool(get("keys")),
      run_and_drive: get("runAndDrive"),
      title_type: get("titleType"),
      title_state: upper("titleState"),
      state: upper("state"),
      yard_name: get("yardName"),
      odometer,
      primary_damage: get("primaryDamage"),
      secondary_damage: get("secondaryDamage"),
      sale_at: saleAt,
      sale_time_text: saleAt ? [dateRaw, timeRaw, zoneRaw].filter(Boolean).join(" ") : null,
      sale_time_zone: zone,
      sale_status: get("saleStatus"),
      high_bid: m.highBid ?? null,
      buy_now: m.buyNow ?? null,
      est_retail: m.estRetail ?? null,
      currency: upper("currency"),
      seller: get("seller"),
      seller_minimum: m.sellerMinimum ?? null,
    },
  };
}

export function validateMapping(mapping: ColumnMapping, headerLength: number): string | null {
  if (mapping.columns.lotNumber == null) return "lotNumber";
  const known = new Set<string>(IMPORT_FIELDS.map((f) => f.key));
  const seen = new Set<number>();
  for (const [k, i] of Object.entries(mapping.columns)) {
    if (!known.has(k)) return k;
    if (i == null) continue;
    if (!Number.isInteger(i) || i < 0 || i >= headerLength) return k;
    if (seen.has(i)) return k; // one column cannot feed two fields
    seen.add(i);
  }
  return null;
}
