import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import ka from "../../messages/ka.json";

const keys = (o: object, prefix = ""): string[] =>
  Object.entries(o).flatMap(([k, v]) => (typeof v === "object" && v !== null ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
const get = (o: unknown, path: string) => path.split(".").reduce<unknown>((a, k) => (a as Record<string, unknown>)[k], o) as string;

describe("translations", () => {
  it("English and Georgian have exactly the same keys", () => {
    expect(keys(ka).sort()).toEqual(keys(en).sort());
  });
  it("placeholders match", () => {
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const k of keys(en)) expect(ph(get(ka, k)), k).toEqual(ph(get(en, k)));
  });
  it("Georgian texts are written in Georgian letters", () => {
    // abbreviations such as VIN stay as they are in both languages
    const isAbbreviation = (k: string) => /^[A-Z0-9 .%³-]+$/.test(get(en, k));
    const latinOnly = keys(ka).filter((k) => !/[\u10A0-\u10FF]/.test(get(ka, k)) && k !== "app.name" && !["auctions.manheim", "invoices.excel", "alertPrefs.telegram"].includes(k) && !isAbbreviation(k));
    expect(latinOnly).toEqual([]);
  });
});
