import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import { API_SCOPES, AUCTIONS, BID_STATUSES, EXPORTABLE, IMPORT_STATUSES, LOT_SOURCES, NOTIFY_MODES, PURCHASE_STAGES, ROLES } from "@/server/db/schema";
import { IMPORT_FIELDS } from "@/server/lot-sources/fields";
import { NOTIFICATION_TYPES } from "@/server/services/notifications";
import { REPORT_GROUPS } from "@/server/services/reports";
import { BOOLEAN_SETTINGS } from "@/server/services/settings";

const has = (key: string) => key.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), en) !== undefined;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

describe("every text the screens ask for exists", () => {
  it("literal keys such as t(\"lots.title\")", () => {
    const missing = new Set<string>();
    for (const f of walk(join(__dirname, "../../src"))) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/\bt[el]?\(\s*"([a-zA-Z]+\.[a-zA-Z0-9_.]+)"/g)) if (!has(m[1]!)) missing.add(`${m[1]}  (${f.split("/src/")[1]})`);
    }
    expect([...missing]).toEqual([]);
  });

  it("keys built from a list of values", () => {
    const families: [string, readonly string[]][] = [
      ["roles.", ROLES],
      ["auctions.", AUCTIONS],
      ["bids.s_", BID_STATUSES],
      ["purchases.st_", PURCHASE_STAGES],
      ["purchases.state_", ["paid", "due", "dueToday", "overdue"]],
      ["invoices.s_", ["draft", "void", "paid", "partly", "overdue", "open"]],
      ["notifications.", NOTIFICATION_TYPES],
      ["alertPrefs.t_", NOTIFICATION_TYPES],
      ["alertPrefs.m_", NOTIFY_MODES],
      ["imports.f_", IMPORT_FIELDS.map((f) => f.key)],
      ["imports.status_", IMPORT_STATUSES],
      ["lots.source_", LOT_SOURCES],
      ["costs.exp_", EXPORTABLE],
      ["reports.g_", REPORT_GROUPS],
      ["settings.", BOOLEAN_SETTINGS],
      ["settings.", BOOLEAN_SETTINGS.map((k) => `${k}Hint`)],
      ["limits.name_", ["maxBidPerLot", "maxActiveBids", "maxUnpaidPurchases", "maxExposure", "allowedAuctions", "allowedStates", "bidTypes", "validUntil"]],
      ["calc.fuel_", ["petrol", "diesel", "hybrid", "electric"]],
      ["damage.sev_", ["minor", "moderate", "severe"]],
      ["integrations.d_", ["pending", "delivered", "failed"]],
    ];
    const missing = families.flatMap(([prefix, values]) => values.map((v) => prefix + v)).filter((k) => !has(k));
    expect(missing).toEqual([]);
    expect(API_SCOPES.length).toBeGreaterThan(0);
  });
});
