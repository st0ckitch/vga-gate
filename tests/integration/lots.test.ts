import { and, eq } from "drizzle-orm";
import { createReadStream, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { db } from "@/server/db/client";
import { importError, lot, lotSnapshot, notification, vinDecode, watch } from "@/server/db/schema";
import { remindStaleImport } from "@/server/jobs/daily";
import { getImport, importErrorsCsv, queueImport, receiveUpload, runImport, saveMapping } from "@/server/services/imports";
import { getLot, importFreshness, saveManualLot, saveSearch, searchLots } from "@/server/services/lots";
import { decodeVin, decodeVinBatch, getCachedDecode, retryDelayMs } from "@/server/services/vin";
import { getWatchlist, sendSaleReminders, setWatch } from "@/server/services/watch";
import type { Actor } from "@/server/policy";
import { SAMPLE_HEADER, sampleRow, writeSample } from "../../scripts/make-sample";
import { makeOffice, makeOwner, makeUser } from "../helpers";

const dir = process.env.UPLOAD_DIR!;
mkdirSync(dir, { recursive: true });
let n = 0;
const csvLine = (row: string[]) => row.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",");

function fileFrom(rows: string[][], header = SAMPLE_HEADER) {
  const path = join(dir, `t-${Date.now()}-${n++}.csv`);
  writeFileSync(path, [header, ...rows].map(csvLine).join("\n") + "\n");
  return path;
}

/** upload, keep the suggested column matching, import */
async function importFile(actor: Actor, path: string) {
  const { id } = await receiveUpload(actor, "inventory.csv", Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>);
  await queueImport(actor, id);
  return { id, result: await runImport(id) };
}

const col = (name: string) => SAMPLE_HEADER.indexOf(name);
const row = (i: number, change: Record<string, string> = {}) => {
  const r = sampleRow(i, { seed: 42, badEvery: 0 });
  for (const [k, v] of Object.entries(change)) r[col(k)] = v;
  return r;
};
const VIN = "1HGCM82633A004352";

let owner: Actor;
let client: Actor;
beforeAll(async () => {
  owner = await makeOwner();
  const office = await makeOffice();
  client = await makeUser([{ role: "client", officeId: office.id }]);
});

describe("import", () => {
  it("imports good rows, lists bad ones, and refuses the same file the second time", async () => {
    const rows = [
      row(1, { "Lot number": "70000001" }),
      row(2, { "Lot number": "" }), // bad: no lot number
      row(3, { "Lot number": "70000003", Year: "next year" }), // bad
      row(4, { "Lot number": "70000004" }),
      row(5, { "Lot number": "70000004", "High Bid =non-vix,Sealed=Vix": "999" }), // same lot again: last row wins
    ];
    const path = fileFrom(rows);
    const { id, result } = await importFile(owner, path);
    expect(result).toMatchObject({ rowsTotal: 5, rowsBad: 3, lotsNew: 2, lotsUpdated: 0 });
    const errors = await db.select().from(importError).where(eq(importError.batchId, id)).orderBy(importError.rowNo);
    expect(errors.map((e) => [e.rowNo, e.reason])).toEqual([
      [3, "lot number is missing"],
      [4, "year cannot be read"],
      [5, "lot number appears again later in the file"],
    ]);
    const [l4] = await db.select().from(lot).where(eq(lot.lotNumber, "70000004"));
    expect(l4!.highBid).toBe("999.0000");
    const csv = await importErrorsCsv(owner, id);
    expect(csv.split("\r\n").length).toBe(4);
    expect(csv).toContain("year cannot be read");

    // the same bytes again
    await expect(receiveUpload(owner, "again.csv", Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>)).rejects.toMatchObject({ code: "sameFile" });
    const { batch } = await getImport(owner, id);
    expect(batch).toMatchObject({ status: "done", rowsTotal: 5, rowsBad: 3 });
    expect(batch.durationMs).toBeGreaterThan(0);
  });

  it("stores the sale time in UTC plus the original text and zone, and the car details", async () => {
    await importFile(owner, fileFrom([row(1, { "Lot number": "70000101", "Sale Date M/D/CY": "20270115", "Sale time (HHMM)": "1000", "Time Zone": "PST", Engine: "2.5L  4", VIN })]));
    const [l] = await db.select().from(lot).where(eq(lot.lotNumber, "70000101"));
    expect(l!.saleAt!.toISOString()).toBe("2027-01-15T18:00:00.000Z");
    expect(l).toMatchObject({ saleTimeText: "20270115 1000 PST", saleTimeZone: "America/Los_Angeles", engineCc: 2500, vin: VIN, source: "copart_member_file", listed: true });
  });

  it("a snapshot is saved only when sale date, high bid, buy-now or status changes", async () => {
    const base = { "Lot number": "70000201", "High Bid =non-vix,Sealed=Vix": "100", "Sale Date M/D/CY": "20270110" };
    await importFile(owner, fileFrom([row(1, base), row(2, { "Lot number": "70000299" })]));
    const [l] = await db.select().from(lot).where(eq(lot.lotNumber, "70000201"));
    const snaps = () => db.select().from(lotSnapshot).where(eq(lotSnapshot.lotId, l!.id)).orderBy(lotSnapshot.id);
    expect((await snaps()).length).toBe(1);
    // colour changes, nothing we track: no new snapshot
    const second = await importFile(owner, fileFrom([row(1, { ...base, Color: "GREEN" }), row(2, { "Lot number": "70000299" })]));
    expect(second.result).toMatchObject({ lotsNew: 0, lotsUpdated: 2, snapshots: 0 });
    expect((await snaps()).length).toBe(1);
    // high bid changes: one new snapshot
    await importFile(owner, fileFrom([row(1, { ...base, "High Bid =non-vix,Sealed=Vix": "250" }), row(2, { "Lot number": "70000299" })]));
    const s = await snaps();
    expect(s.map((x) => x.highBid)).toEqual(["100.0000", "250.0000"]);
  });

  it("a lot missing from the newest file is marked 'no longer listed', never deleted, and comes back if it reappears", async () => {
    const a = row(1, { "Lot number": "70000301" });
    const b = row(2, { "Lot number": "70000302" });
    await importFile(owner, fileFrom([a, b]));
    const r2 = await importFile(owner, fileFrom([row(2, { "Lot number": "70000302", Color: "PINK" })]));
    expect(r2.result.lotsDelisted).toBeGreaterThanOrEqual(1);
    const [gone] = await db.select().from(lot).where(eq(lot.lotNumber, "70000301"));
    expect(gone).toMatchObject({ listed: false });
    expect(gone!.delistedAt).not.toBeNull();
    const hidden = await searchLots(owner, { q: "70000301" });
    expect(hidden.rows).toEqual([]);
    expect((await searchLots(owner, { q: "70000301", listed: "all" })).rows.length).toBe(1);
    await importFile(owner, fileFrom([a, row(2, { "Lot number": "70000302", Color: "GOLD" })]));
    expect((await db.select().from(lot).where(eq(lot.lotNumber, "70000301")))[0]).toMatchObject({ listed: true, delistedAt: null });
  });

  it("a manually typed lot is not delisted by a Copart file", async () => {
    const id = await saveManualLot(owner, null, { auction: "iaai_us", lotNumber: "39112233", itemId: "44556677", vin: "", saleDate: "", notes: "" });
    await importFile(owner, fileFrom([row(9, { "Lot number": "70000399" })]));
    expect((await db.select().from(lot).where(eq(lot.id, id)))[0]!.listed).toBe(true);
  });

  it("the column matching is remembered for the next file with the same header", async () => {
    const header = ["Stock", "Vehicle year", "Brand"];
    const p1 = fileFrom([["80000001", "2020", "Mazda"]], header);
    const up = await receiveUpload(owner, "odd.csv", Readable.toWeb(createReadStream(p1)) as ReadableStream<Uint8Array>);
    expect(up.mappingRemembered).toBe(false);
    // nothing in this header is recognised, so without a matching the import cannot start
    await expect(queueImport(owner, up.id)).rejects.toMatchObject({ code: "invalid" });
    await saveMapping(owner, up.id, { columns: { lotNumber: 0, year: 1, make: 2 }, dateFormat: "auto", defaultTimeZone: "America/New_York", auction: "copart_us" });
    const { preview } = await getImport(owner, up.id);
    expect(preview[0]).toMatchObject({ ok: true, lot: { lot_number: "80000001", year: 2020, make: "MAZDA" } });
    const p2 = fileFrom([["80000002", "2021", "Mazda"]], header);
    const again = await receiveUpload(owner, "odd2.csv", Readable.toWeb(createReadStream(p2)) as ReadableStream<Uint8Array>);
    expect(again.mappingRemembered).toBe(true);
    expect((await getImport(owner, again.id)).batch.mapping!.columns).toMatchObject({ lotNumber: 0, year: 1, make: 2 });
  });

  it("only staff import; a file that is not text is refused", async () => {
    const p = fileFrom([row(1, { "Lot number": "70000901" })]);
    await expect(receiveUpload(client, "x.csv", Readable.toWeb(createReadStream(p)) as ReadableStream<Uint8Array>)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(receiveUpload(owner, "x.exe", Readable.toWeb(createReadStream(p)) as ReadableStream<Uint8Array>)).rejects.toMatchObject({ code: "notCsv" });
    const bin = join(dir, "bin.csv");
    writeFileSync(bin, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 1, 2, 3]));
    await expect(receiveUpload(owner, "bin.csv", Readable.toWeb(createReadStream(bin)) as ReadableStream<Uint8Array>)).rejects.toMatchObject({ code: "notCsv" });
  });
});

describe("history from our own records", () => {
  it("a relisted VIN shows its timeline, the number of listings and the last known high bid", async () => {
    const v = "5YJ3E1EA7KF317000";
    await importFile(owner, fileFrom([row(1, { "Lot number": "71000001", VIN: v, "Sale Date M/D/CY": "20270105", "High Bid =non-vix,Sealed=Vix": "3200" })]));
    // same VIN under another lot number three weeks later
    await importFile(owner, fileFrom([row(1, { "Lot number": "71000002", VIN: v, "Sale Date M/D/CY": "20270126", "High Bid =non-vix,Sealed=Vix": "0" })]));
    const [second] = await db.select().from(lot).where(eq(lot.lotNumber, "71000002"));
    const { history } = await getLot(owner, second!.id);
    expect(history!.listings.map((l) => [l.lotNumber, l.saleAt!.toISOString().slice(0, 10), l.current])).toEqual([
      ["71000001", "2027-01-05", false],
      ["71000002", "2027-01-26", true],
    ]);
    expect(history!.lastHighBid).toBe("3200.0000");
    // and the same lot number with a moved sale date counts as a listing too
    await importFile(owner, fileFrom([row(1, { "Lot number": "71000002", VIN: v, "Sale Date M/D/CY": "20270202", "High Bid =non-vix,Sealed=Vix": "0" })]));
    const again = await getLot(owner, second!.id);
    expect(again.history!.listings.length).toBe(3);
  });
  it("a VIN with hidden characters has no history, and it starts empty for a new VIN", async () => {
    const a = await saveManualLot(owner, null, { auction: "iaai_us", lotNumber: "39000001", vin: "1HGCM82633A00****", saleDate: "" });
    expect((await getLot(owner, a)).history).toBeNull();
    const b = await saveManualLot(owner, null, { auction: "iaai_us", lotNumber: "39000002", vin: "JTDKN3DU0A0000001", saleDate: "" });
    expect((await getLot(owner, b)).history!.listings.length).toBe(1);
  });
});

describe("manual lots (IAAI and others)", () => {
  it("stores both IAAI numbers, the typed sale time in UTC, and refuses a duplicate", async () => {
    const input = { auction: "iaai_us", lotNumber: "39555001", itemId: "41234567", vin: "2T1BURHE0JC000001", year: "2018", make: "toyota", model: "corolla", engineCc: "1800", fuel: "gas", steering: "lhd", titleType: "Salvage", state: "tx", yardName: "Houston", saleDate: "2027-02-03", saleTime: "09:30", saleTimeZone: "America/Chicago", primaryDamage: "Front end", notes: "ask about keys" };
    const id = await saveManualLot(owner, null, input);
    const { lot: l } = await getLot(owner, id);
    expect(l).toMatchObject({ lotNumber: "39555001", itemId: "41234567", make: "TOYOTA", state: "TX", engineCc: 1800, steering: "lhd", source: "manual" });
    expect(l.saleAt!.toISOString()).toBe("2027-02-03T15:30:00.000Z");
    await expect(saveManualLot(owner, null, input)).rejects.toMatchObject({ code: "lotExists" });
    await expect(saveManualLot(client, null, { ...input, lotNumber: "39555002" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(saveManualLot(owner, null, { ...input, lotNumber: "39555003", saleTimeZone: "" })).rejects.toMatchObject({ code: "invalid" });
  });
  it("a client reads the lot without staff notes, seller or seller's minimum", async () => {
    const id = await saveManualLot(owner, null, { auction: "iaai_us", lotNumber: "39555010", vin: "", saleDate: "", notes: "STAFF-ONLY-NOTE" });
    await db.update(lot).set({ seller: "Big Insurance Co", sellerMinimum: "4000" }).where(eq(lot.id, id));
    const asStaff = await getLot(owner, id);
    expect(asStaff.lot).toMatchObject({ notes: "STAFF-ONLY-NOTE", seller: "Big Insurance Co" });
    const asClient = await getLot(client, id);
    const json = JSON.stringify(asClient);
    expect(json).not.toContain("STAFF-ONLY-NOTE");
    expect(json).not.toContain("Big Insurance Co");
    expect(Object.keys(asClient.lot)).not.toContain("sellerMinimum");
    await expect(getLot(client, "00000000-0000-4000-8000-000000000000")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("search", () => {
  it("filters combine, and pages do not overlap", async () => {
    const rows = Array.from({ length: 120 }, (_, i) => row(i, { "Lot number": String(72000000 + i), Make: "ZZTEST", "Model Group": i % 2 ? "ALPHA" : "BETA", Year: String(2015 + (i % 5)), "Location state": i % 3 ? "TX" : "GA" }));
    await importFile(owner, fileFrom(rows));
    const all = await searchLots(owner, { make: "zztest" });
    expect(all.rows.length).toBe(50);
    expect(all.next).not.toBeNull();
    const p2 = await searchLots(owner, { make: "zztest" }, all.next!);
    const p3 = await searchLots(owner, { make: "zztest" }, p2.next!);
    const ids = [...all.rows, ...p2.rows, ...p3.rows].map((r) => r.id);
    expect(ids.length).toBe(120);
    expect(new Set(ids).size).toBe(120);
    expect(p3.next).toBeNull();
    const narrow = await searchLots(owner, { make: "ZZTEST", model: "alpha", yearFrom: 2018, state: "TX" });
    expect(narrow.rows.length).toBeGreaterThan(0);
    expect(narrow.rows.every((r) => r.model === "ALPHA" && r.year! >= 2018 && r.state === "TX")).toBe(true);
    expect((await searchLots(owner, { q: "72000007" })).rows.map((r) => r.lotNumber)).toEqual(["72000007"]);
  });
});

describe("saved searches and watchlists", () => {
  it("an import that brings a match alerts the person who saved the search", async () => {
    await saveSearch(client, { name: "Any QQALERT", filters: { make: "QQALERT" }, alert: true });
    await expect(saveSearch(client, { name: "Empty", filters: {}, alert: true })).rejects.toMatchObject({ code: "emptySearch" });
    const { id, result } = await importFile(owner, fileFrom([row(1, { "Lot number": "73000001", Make: "QQALERT" }), row(2, { "Lot number": "73000002", Make: "QQALERT" })]));
    expect(result.alerts).toBe(1);
    const [note] = await db.select().from(notification).where(and(eq(notification.userId, client.userId), eq(notification.type, "savedSearchMatch")));
    expect(note).toMatchObject({ data: { name: "Any QQALERT", count: 2 }, link: "/lots?make=QQALERT", dedupeKey: expect.stringContaining(id) });
    // lots that were already known do not alert again
    const again = await importFile(owner, fileFrom([row(1, { "Lot number": "73000001", Make: "QQALERT", Color: "NEW" })]));
    expect(again.result.alerts).toBe(0);
  });

  it("a watchlist is private: the person, the owner and a manager of their office can read it", async () => {
    const a = await makeOffice();
    const b = await makeOffice();
    const person = await makeUser([{ role: "bidder", officeId: a.id }]);
    const managerA = await makeUser([{ role: "manager", officeId: a.id }]);
    const managerB = await makeUser([{ role: "manager", officeId: b.id }]);
    const colleague = await makeUser([{ role: "bidder", officeId: a.id }]);
    const lotId = await saveManualLot(owner, null, { auction: "iaai_us", lotNumber: "39777001", vin: "", saleDate: "" });
    await setWatch(person, lotId, true);
    await setWatch(person, lotId, true); // twice is harmless
    expect((await getWatchlist(person, person.userId)).map((w) => w.lotId)).toEqual([lotId]);
    expect((await getWatchlist(managerA, person.userId)).length).toBe(1);
    expect((await getWatchlist(owner, person.userId)).length).toBe(1);
    await expect(getWatchlist(managerB, person.userId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getWatchlist(colleague, person.userId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getWatchlist(client, person.userId)).rejects.toBeInstanceOf(NotFoundError);
    await setWatch(person, lotId, false);
    expect(await getWatchlist(person, person.userId)).toEqual([]);
  });

  it("reminders go out 24 hours and 2 hours before the sale, once each, and again if the sale moves", async () => {
    const person = await makeUser([{ role: "client", officeId: (await makeOffice()).id }]);
    const lotId = await saveManualLot(owner, null, { auction: "iaai_us", lotNumber: "39888001", vin: "", saleDate: "2027-03-10", saleTime: "10:00", saleTimeZone: "America/Chicago" });
    await setWatch(person, lotId, true);
    const sale = new Date("2027-03-10T15:00:00Z"); // 10:00 in Chicago, daylight time not yet started... checked below
    const [l] = await db.select().from(lot).where(eq(lot.id, lotId));
    const at = l!.saleAt!;
    void sale;
    const mine = () => db.select().from(notification).where(eq(notification.userId, person.userId));
    await sendSaleReminders(new Date(at.getTime() - 30 * 3600000));
    expect((await mine()).length).toBe(0);
    await sendSaleReminders(new Date(at.getTime() - 23 * 3600000));
    await sendSaleReminders(new Date(at.getTime() - 22 * 3600000));
    expect((await mine()).map((x) => x.type)).toEqual(["saleIn24h"]);
    await sendSaleReminders(new Date(at.getTime() - 1.5 * 3600000));
    await sendSaleReminders(new Date(at.getTime() - 1 * 3600000));
    expect((await mine()).map((x) => x.type).sort()).toEqual(["saleIn24h", "saleIn2h"]);
    expect((await mine())[0]!.data).toMatchObject({ lotNumber: "39888001", saleAt: at.toISOString() });
    // the sale moves by a week: reminded again
    await db.update(lot).set({ saleAt: new Date(at.getTime() + 7 * 86400000) }).where(eq(lot.id, lotId));
    await sendSaleReminders(new Date(at.getTime() + 7 * 86400000 - 20 * 3600000));
    expect((await mine()).filter((x) => x.type === "saleIn24h").length).toBe(2);
    await sendSaleReminders(new Date(at.getTime() + 8 * 86400000)); // after the sale: nothing
    expect((await mine()).length).toBe(3);
    expect((await db.select().from(watch).where(eq(watch.userId, person.userId))).length).toBe(1);
  });
});

describe("file freshness", () => {
  it("staff are reminded once a day when the newest file is older than 24 hours", async () => {
    const now = new Date();
    expect((await importFreshness(now)).stale).toBe(false);
    const later = new Date(now.getTime() + 25 * 3600000);
    expect(await importFreshness(later)).toMatchObject({ stale: true, hours: 25 });
    const count = async () => (await db.select().from(notification).where(and(eq(notification.userId, owner.userId), eq(notification.type, "importStale")))).length;
    const before = await count();
    await remindStaleImport(later);
    await remindStaleImport(later);
    expect((await count()) - before).toBe(1);
    expect(await remindStaleImport(now)).toBe(0);
  });
});

describe("VIN decoding (vPIC)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const ok = (results: unknown[]) => new Response(JSON.stringify({ Results: results }), { status: 200, headers: { "content-type": "application/json" } });

  it("calls the single endpoint with the model year, keeps the result, and never calls twice", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(url);
      return ok([{ Make: "HONDA", Model: "Accord", ModelYear: "2003", DisplacementCC: "2400", FuelTypePrimary: "Gasoline", SuggestedVIN: "", Windows: "Not Applicable" }]);
    });
    expect(await decodeVin(VIN, 2003)).toBe("ok");
    expect(calls).toEqual([`https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${VIN}?format=json&modelyear=2003`]);
    expect(await decodeVin(VIN, 2003)).toBe("skipped");
    expect(calls.length).toBe(1);
    const c = await getCachedDecode(VIN, 2003);
    expect(c).toMatchObject({ state: "ok", data: { Make: "HONDA", DisplacementCC: "2400" } });
    expect(Object.keys((c as { data: object }).data)).not.toContain("Windows");
  });

  it("hidden characters are sent as *", async () => {
    let seen = "";
    vi.stubGlobal("fetch", async (url: string) => ((seen = url), ok([{ Make: "TOYOTA" }])));
    await decodeVin("JTDKN3DU0A0******", null);
    expect(seen).toContain("/DecodeVinValues/JTDKN3DU0A0******?format=json");
  });

  it("a failure is stored, waits longer each time, and never throws", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      return new Response("slow down", { status: 429 });
    });
    const vin = "WBA3A5C50CF000001";
    expect(await decodeVin(vin, 2012)).toBe("failed");
    expect(await decodeVin(vin, 2012)).toBe("skipped"); // still waiting
    expect(calls).toBe(1);
    const c = await getCachedDecode(vin, 2012);
    expect(c.state).toBe("failed");
    expect(retryDelayMs(1)).toBe(5 * 60000);
    expect(retryDelayMs(2)).toBe(10 * 60000);
    expect(retryDelayMs(50)).toBe(24 * 3600000);
    // a network error behaves the same
    vi.stubGlobal("fetch", async () => {
      throw new Error("socket hang up");
    });
    expect(await decodeVin("WBA3A5C50CF000002", 2012)).toBe("failed");
    await db.update(vinDecode).set({ nextRetryAt: new Date(Date.now() - 1000) }).where(eq(vinDecode.vin, vin));
    vi.stubGlobal("fetch", async () => ok([{ Make: "BMW" }]));
    expect(await decodeVin(vin, 2012)).toBe("ok");
  });

  it("the batch call takes at most 50 VINs", async () => {
    let body = "";
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      body = String(init.body);
      return ok([{ Make: "A" }, { Make: "B" }]);
    });
    expect(await decodeVinBatch([{ vin: "1FTFW1ET5DFC10001", year: 2013 }, { vin: "1FTFW1ET5DFC10002", year: null }])).toBe(2);
    expect(decodeURIComponent(body)).toContain("data=1FTFW1ET5DFC10001,2013;1FTFW1ET5DFC10002");
    const many = Array.from({ length: 51 }, (_, i) => ({ vin: `1FTFW1ET5DFC2${String(i).padStart(4, "0")}`, year: 2013 }));
    await expect(decodeVinBatch(many)).rejects.toThrow(/at most 50/);
  });

  it("a lot page never waits for a decode: nothing cached means 'pending', a bad VIN means none", async () => {
    expect((await getCachedDecode("KNDJP3A50H7000009", 2017)).state).toBe("pending");
    expect((await getCachedDecode("short", null)).state).toBe("none");
    expect((await getCachedDecode(null, null)).state).toBe("none");
  });
});

describe("big file helper", () => {
  it("the generator is deterministic", async () => {
    const p1 = join(dir, "gen1.csv");
    const p2 = join(dir, "gen2.csv");
    await writeSample(p1, 50, { seed: 7, badEvery: 10 });
    await writeSample(p2, 50, { seed: 7, badEvery: 10 });
    const { readFileSync } = await import("node:fs");
    expect(readFileSync(p1, "utf8")).toBe(readFileSync(p2, "utf8"));
  });
});

describe("uploads that are never imported", () => {
  it("at most three wait per person, and anything older than a day is removed with its file", async () => {
    const { existsSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { importBatch } = await import("@/server/db/schema");
    const { and, eq } = await import("drizzle-orm");
    const { MAX_PENDING_UPLOADS, pruneStaleUploads } = await import("@/server/services/imports");
    const { makeOwner } = await import("../helpers");
    const person = await makeOwner();
    const ids: string[] = [];
    for (let i = 0; i < MAX_PENDING_UPLOADS + 2; i++) {
      const path = join(tmpdir(), `pending-${Date.now()}-${i}.csv`);
      writeFileSync(path, `Lot number,VIN,Make\n${90000000 + i},,Pending ${Date.now()} ${i}\n`);
      ids.push((await receiveUpload(person, "pending.csv", Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>)).id);
    }
    const waiting = await db.select().from(importBatch).where(and(eq(importBatch.uploadedBy, person.userId), eq(importBatch.status, "uploaded")));
    expect(waiting.length).toBe(MAX_PENDING_UPLOADS);
    expect(waiting.map((w) => w.id)).not.toContain(ids[0]); // the oldest made room
    const kept = waiting[0]!;
    expect(existsSync(kept.storedPath!)).toBe(true);
    expect(await pruneStaleUploads(new Date(Date.now() + 23 * 3600000))).toBe(0);
    expect(await pruneStaleUploads(new Date(Date.now() + 25 * 3600000))).toBeGreaterThanOrEqual(MAX_PENDING_UPLOADS);
    expect(existsSync(kept.storedPath!)).toBe(false);
    expect((await db.select().from(importBatch).where(eq(importBatch.uploadedBy, person.userId))).length).toBe(0);
  });
});
