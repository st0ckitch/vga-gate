import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { prefill } from "@/app/(app)/lots/prefill";
import { HELPER_FILES, helperZip } from "@/server/helper-zip";

const box: { parseLot?: (title: string, text: string) => Record<string, string> } = {};
runInNewContext(readFileSync("extension/parse.js", "utf8"), box);
const parse = (title: string, text: string) => ({ ...box.parseLot!(title, text) });

// made-up pages: the layouts are guesses, no real auction page was read
describe("browser helper: reading a page's text", () => {
  it("label and value on separate lines", () => {
    const text = "Lot number:\n55512345\nVIN:\nKNDJ23AU1M7******\nTitle code:\nTX - SALVAGE CERTIFICATE\nOdometer:\n41,230 mi (ACTUAL)\nPrimary damage:\nFRONT END\nEngine type:\n2.0L 4\nFuel:\nGAS\nSale location:\nTX - HOUSTON";
    expect(parse("2021 KIA SOUL LX for sale", text)).toEqual({ lotNumber: "55512345", vin: "KNDJ23AU1M7******", year: "2021", make: "KIA", model: "SOUL", engineCc: "2000", fuel: "GAS", odometer: "41230", primaryDamage: "FRONT END", titleType: "SALVAGE CERTIFICATE", state: "TX", yardName: "HOUSTON" });
  });
  it("label and value on one line, other names", () => {
    const text = "2019 Honda Civic\nStock #: 38111222\nVIN (Status): 2HGFC2F59KH000000 (OK)\nEngine: 1.5L I4\nFuel Type: Gasoline\nSelling Branch: Dallas (TX)";
    expect(parse("Vehicle details", text)).toMatchObject({ lotNumber: "38111222", vin: "2HGFC2F59KH000000", year: "2019", make: "HONDA", model: "CIVIC", engineCc: "1500", fuel: "GASOLINE", state: "TX", yardName: "Dallas" });
  });
  it("invents nothing: an unrelated page, an empty value and a missing value stay empty", () => {
    expect(parse("News", "Fuel prices went up\nLocation services are off")).toEqual({});
    expect(parse("", "Odometer:\nPrimary damage:\nN/A")).toEqual({});
  });
  it("only well-formed fields reach the form", () => {
    expect(prefill({ vin: "KNDJ23AU1M7000000", year: "2021", state: "Texas", make: "<b>", odometer: "12", notes: "x" })).toEqual({ vin: "KNDJ23AU1M7000000", year: 2021, odometer: 12 });
  });
});

describe("browser helper: download", () => {
  it("is a valid zip with every file the extension needs and this app's address", async () => {
    expect([...HELPER_FILES].sort()).toEqual(readdirSync("extension").sort());
    const dir = mkdtempSync(join(tmpdir(), "helper-"));
    writeFileSync(join(dir, "h.zip"), await helperZip("https://desk.example.test"));
    const py = "import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;z.extractall(sys.argv[2])";
    execFileSync("python3", ["-c", py, join(dir, "h.zip"), dir]);
    expect(readdirSync(join(dir, "auction-desk-helper")).sort()).toEqual([...HELPER_FILES].sort());
    expect(readFileSync(join(dir, "auction-desk-helper", "config.js"), "utf8")).toBe('globalThis.DEFAULT_APP = "https://desk.example.test";\n');
  });
});
