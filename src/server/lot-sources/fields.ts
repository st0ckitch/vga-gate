/**
 * The fields a lot can have, whatever the source. The import wizard asks the user
 * which column of their file holds each one. No column name or order is assumed.
 */
export type FieldKind = "text" | "upper" | "int" | "money" | "bool" | "date" | "time" | "zone" | "engine";

export const IMPORT_FIELDS = [
  { key: "lotNumber", kind: "text", required: true, hints: ["lot number", "lot no", "lot #", "lot"] },
  { key: "vin", kind: "upper", hints: ["vin"] },
  { key: "year", kind: "int", hints: ["year"] },
  { key: "make", kind: "upper", hints: ["make"] },
  { key: "model", kind: "upper", hints: ["model group", "model"] },
  { key: "trim", kind: "text", hints: ["trim", "model detail"] },
  { key: "bodyStyle", kind: "text", hints: ["body style", "body"] },
  { key: "color", kind: "text", hints: ["color", "colour"] },
  { key: "engine", kind: "engine", hints: ["engine"] },
  { key: "fuel", kind: "upper", hints: ["fuel type", "fuel"] },
  { key: "drive", kind: "text", hints: ["drive"] },
  { key: "transmission", kind: "text", hints: ["transmission"] },
  { key: "keys", kind: "bool", hints: ["has keys", "keys"] },
  { key: "runAndDrive", kind: "text", hints: ["runs/drives", "run and drive", "runs drives"] },
  { key: "titleType", kind: "text", hints: ["sale title type", "title type", "title"] },
  { key: "titleState", kind: "upper", hints: ["sale title state", "title state"] },
  { key: "state", kind: "upper", hints: ["location state", "state"] },
  { key: "yardName", kind: "text", hints: ["yard name", "yard", "location city", "location"] },
  { key: "odometer", kind: "int", hints: ["odometer", "mileage"] },
  { key: "primaryDamage", kind: "text", hints: ["damage description", "primary damage", "damage"] },
  { key: "secondaryDamage", kind: "text", hints: ["secondary damage"] },
  { key: "saleDate", kind: "date", hints: ["sale date"] },
  { key: "saleTime", kind: "time", hints: ["sale time"] },
  { key: "timeZone", kind: "zone", hints: ["time zone", "timezone"] },
  { key: "saleStatus", kind: "text", hints: ["sale status"] },
  { key: "highBid", kind: "money", hints: ["high bid", "current bid"] },
  { key: "buyNow", kind: "money", hints: ["buy-it-now price", "buy it now", "buy now"] },
  { key: "estRetail", kind: "money", hints: ["est. retail value", "retail value"] },
  { key: "currency", kind: "upper", hints: ["currency code", "currency"] },
  // 5.2 of TASK.md: only when the member file really has such a column
  { key: "seller", kind: "text", hints: ["seller name", "seller"] },
  { key: "sellerMinimum", kind: "money", hints: ["seller reserve", "reserve", "minimum bid"] },
  { key: "itemId", kind: "text", hints: ["item id", "item #"] },
] as const satisfies readonly { key: string; kind: FieldKind; required?: boolean; hints: readonly string[] }[];

export type ImportFieldKey = (typeof IMPORT_FIELDS)[number]["key"];

/** A first guess for the wizard. The user confirms or changes every choice. */
export function suggestColumns(header: string[]): Record<string, number | null> {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9#]+/g, " ").trim();
  const cols = header.map(norm);
  const used = new Set<number>();
  const out: Record<string, number | null> = {};
  // exact matches first, so "Sale Title State" is not taken by "state"
  for (const pass of ["exact", "contains"] as const) {
    for (const f of IMPORT_FIELDS) {
      if (out[f.key] != null) continue;
      out[f.key] ??= null;
      for (const hint of f.hints) {
        const i = cols.findIndex((c, idx) => !used.has(idx) && (pass === "exact" ? c === hint : c.includes(hint)));
        if (i >= 0) {
          out[f.key] = i;
          used.add(i);
          break;
        }
      }
    }
  }
  return out;
}
