import { describe, expect, it } from "vitest";
import { parseDate, parseTime, resolveTimeZone, zonedToUtc } from "@/lib/dates";
import type { ColumnMapping } from "@/server/db/schema";
import { suggestColumns } from "@/server/lot-sources/fields";
import { LOT_SOURCE_ADAPTERS, licensedFeed, requireEnabled } from "@/server/lot-sources";
import { engineCc, parseRow, validateMapping } from "@/server/lot-sources/parse";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SAMPLE_HEADER, sampleRow } from "../../scripts/make-sample";

const mapping = (columns: Record<string, number | null>, extra: Partial<ColumnMapping> = {}): ColumnMapping => ({
  columns,
  dateFormat: "auto",
  defaultTimeZone: "America/Chicago",
  auction: "copart_us",
  ...extra,
});

describe("sale time is stored in UTC with the original text and zone", () => {
  it("converts a wall-clock time in a zone to UTC, winter and summer", () => {
    expect(zonedToUtc(2027, 1, 15, 10, 0, "America/Chicago").toISOString()).toBe("2027-01-15T16:00:00.000Z");
    expect(zonedToUtc(2027, 7, 15, 10, 0, "America/Chicago").toISOString()).toBe("2027-07-15T15:00:00.000Z");
    expect(zonedToUtc(2027, 1, 15, 23, 30, "America/Los_Angeles").toISOString()).toBe("2027-01-16T07:30:00.000Z");
    expect(zonedToUtc(2027, 1, 15, 10, 0, "Asia/Tbilisi").toISOString()).toBe("2027-01-15T06:00:00.000Z");
  });
  it("reads the common date and time spellings", () => {
    expect(parseDate("20270115", "auto")).toEqual([2027, 1, 15]);
    expect(parseDate("2027-01-15", "auto")).toEqual([2027, 1, 15]);
    expect(parseDate("01/15/2027", "auto")).toEqual([2027, 1, 15]);
    expect(parseDate("15/01/2027", "dmy")).toEqual([2027, 1, 15]);
    expect(parseDate("02/30/2027", "mdy")).toBeNull();
    expect(parseDate("soon", "auto")).toBeNull();
    expect(parseTime("1200")).toEqual([12, 0]);
    expect(parseTime("9:30 AM")).toEqual([9, 30]);
    expect(parseTime("12:05 AM")).toEqual([0, 5]);
    expect(parseTime("1:00 pm")).toEqual([13, 0]);
    expect(parseTime("25:00")).toBeNull();
  });
  it("knows US zone abbreviations and IANA names, nothing else", () => {
    expect(resolveTimeZone("PST")).toBe("America/Los_Angeles");
    expect(resolveTimeZone("America/Denver")).toBe("America/Denver");
    expect(resolveTimeZone("Mars")).toBeNull();
    expect(resolveTimeZone("")).toBeNull();
  });
  it("a row keeps UTC, the original text and the zone", () => {
    const r = parseRow(["123", "20270115", "1000", "PST"], mapping({ lotNumber: 0, saleDate: 1, saleTime: 2, timeZone: 3 }));
    expect(r).toMatchObject({ ok: true, lot: { sale_at: "2027-01-15T18:00:00.000Z", sale_time_text: "20270115 1000 PST", sale_time_zone: "America/Los_Angeles" } });
  });
  it("uses the default zone chosen in the wizard when the file has none", () => {
    const r = parseRow(["123", "01/15/2027", "10:00"], mapping({ lotNumber: 0, saleDate: 1, saleTime: 2 }, { defaultTimeZone: "America/New_York" }));
    expect(r).toMatchObject({ ok: true, lot: { sale_at: "2027-01-15T15:00:00.000Z", sale_time_zone: "America/New_York" } });
  });
});

describe("rows", () => {
  const m = mapping({ lotNumber: 0, year: 1, vin: 2, highBid: 3, odometer: 4, engine: 5, keys: 6, make: 7 });
  it("reads a good row without floating point", () => {
    const r = parseRow(["555", "2021", "1hgcm82633a004352", "$1,250.50", "45,300", "2.0L  4", "YES", "toyota"], m);
    expect(r).toMatchObject({ ok: true, lot: { lot_number: "555", year: 2021, vin: "1HGCM82633A004352", high_bid: "1250.50", odometer: 45300, engine_cc: 2000, keys: true, make: "TOYOTA" } });
  });
  it("keeps a VIN with hidden characters", () => {
    expect(parseRow(["555", "", "1HGCM82633A00****"], m)).toMatchObject({ ok: true, lot: { vin: "1HGCM82633A00****" } });
  });
  it("names the reason for a bad row", () => {
    expect(parseRow(["", "2021"], m)).toEqual({ ok: false, reason: "lot number is missing" });
    expect(parseRow(["555", "next year"], m)).toEqual({ ok: false, reason: "year cannot be read" });
    expect(parseRow(["555", "2021", "", "a lot"], m)).toEqual({ ok: false, reason: "highBid cannot be read" });
    expect(parseRow(["555", "2021", "", "", "12k miles"], m)).toEqual({ ok: false, reason: "odometer cannot be read" });
    expect(parseRow(["55 5; drop table"], m).ok).toBe(false);
  });
  it("engine size only when the text states it", () => {
    expect(engineCc("3.5L  6")).toBe(3500);
    expect(engineCc("1998cc")).toBe(1998);
    expect(engineCc("V6")).toBeNull();
    expect(engineCc(null)).toBeNull();
  });
});

describe("column matching", () => {
  it("is only a suggestion built from the header, and never the same column twice", () => {
    const s = suggestColumns(SAMPLE_HEADER);
    expect(SAMPLE_HEADER[s.lotNumber!]).toBe("Lot number");
    expect(SAMPLE_HEADER[s.titleState!]).toBe("Sale Title State");
    expect(SAMPLE_HEADER[s.state!]).toBe("Location state");
    expect(SAMPLE_HEADER[s.saleDate!]).toBe("Sale Date M/D/CY");
    const used = Object.values(s).filter((v) => v !== null);
    expect(new Set(used).size).toBe(used.length);
    // no seller column in this made-up file, so no seller data
    expect(s.seller).toBeNull();
    expect(s.sellerMinimum).toBeNull();
  });
  it("works for a completely different header", () => {
    const s = suggestColumns(["a", "b", "c"]);
    expect(Object.values(s).every((v) => v === null)).toBe(true);
  });
  it("the made-up sample parses with the suggested matching", () => {
    const s = mapping(suggestColumns(SAMPLE_HEADER));
    const r = parseRow(sampleRow(5, { seed: 1, badEvery: 0 }), s);
    expect(r.ok).toBe(true);
  });
  it("rejects a matching without a lot number, with an unknown field or a column out of range", () => {
    expect(validateMapping(mapping({ vin: 0 }), 5)).toBe("lotNumber");
    expect(validateMapping(mapping({ lotNumber: 0, hack: 1 }), 5)).toBe("hack");
    expect(validateMapping(mapping({ lotNumber: 9 }), 5)).toBe("lotNumber");
    expect(validateMapping(mapping({ lotNumber: 0, vin: 0 }), 5)).toBe("vin");
    expect(validateMapping(mapping({ lotNumber: 0, vin: 1 }), 5)).toBeNull();
  });
  it("no source file hard-codes the sample's column names", () => {
    const src = ["parse.ts", "fields.ts", "index.ts"].map((f) => readFileSync(join(__dirname, "../../src/server/lot-sources", f), "utf8")).join("\n");
    expect(src).not.toContain("Sale Date M/D/CY");
    expect(src).not.toContain("High Bid =non-vix");
  });
});

describe("lot sources", () => {
  it("has two working adapters and one disabled stub with no network code", () => {
    expect(LOT_SOURCE_ADAPTERS.copart_member_file.enabled).toBe(true);
    expect(LOT_SOURCE_ADAPTERS.manual.enabled).toBe(true);
    expect(licensedFeed.enabled).toBe(false);
    expect(() => licensedFeed.pull()).toThrow(/disabled/);
    expect(() => requireEnabled("licensed_feed")).toThrow(/disabled/);
    const src = readFileSync(join(__dirname, "../../src/server/lot-sources/index.ts"), "utf8");
    expect(src).not.toMatch(/\bfetch\s*\(|https?:\/\/|node:https?|WebSocket|axios/);
  });
});
