/**
 * Writes a MADE-UP inventory file for tests: pnpm tsx scripts/make-sample.ts <rows> <path> [seed] [badEvery]
 * The column names and order are invented on purpose. The real member file has not been seen,
 * so nothing in the app may depend on them.
 */
import { createWriteStream } from "node:fs";
import { once } from "node:events";

export const SAMPLE_HEADER = [
  "Yard number", "Yard name", "Sale Date M/D/CY", "Day of Week", "Sale time (HHMM)", "Time Zone", "Item#", "Lot number", "Vehicle Type", "Year", "Make",
  "Model Group", "Model Detail", "Body Style", "Color", "Damage Description", "Secondary Damage", "Sale Title State", "Sale Title Type", "Has Keys-Yes or No",
  "VIN", "Odometer", "Engine", "Drive", "Transmission", "Fuel Type", "Runs/Drives", "Sale Status", "High Bid =non-vix,Sealed=Vix", "Location city",
  "Location state", "Currency Code", "Buy-It-Now Price", "Est. Retail Value",
];

const MAKES: [string, string[]][] = [
  ["TOYOTA", ["CAMRY", "COROLLA", "RAV4", "PRIUS"]], ["HONDA", ["CIVIC", "ACCORD", "CR-V"]], ["FORD", ["F150", "ESCAPE", "FUSION", "MUSTANG"]],
  ["BMW", ["3 SERIES", "5 SERIES", "X5"]], ["TESLA", ["MODEL 3", "MODEL Y"]], ["HYUNDAI", ["ELANTRA", "SONATA", "TUCSON"]], ["KIA", ["OPTIMA", "SOUL"]],
  ["NISSAN", ["ALTIMA", "ROGUE", "LEAF"]], ["CHEVROLET", ["MALIBU", "CRUZE", "EQUINOX"]], ["LEXUS", ["RX", "ES"]],
];
const STATES: [string, string, string][] = [["TX", "Dallas", "CST"], ["GA", "Atlanta East", "EST"], ["FL", "Miami North", "EST"], ["CA", "Los Angeles", "PST"], ["NJ", "Trenton", "EST"], ["IL", "Chicago South", "CST"], ["WA", "Seattle", "PST"], ["CO", "Denver", "MST"]];
const DAMAGE = ["FRONT END", "REAR END", "SIDE", "HAIL", "WATER/FLOOD", "MINOR DENT/SCRATCHES", "ALL OVER", "MECHANICAL"];
const TITLES = ["SALVAGE CERTIFICATE", "CLEAN TITLE", "CERT OF TITLE-SALVAGE", "NON-REPAIRABLE"];
const VIN_CHARS = "ABCDEFGHJKLMNPRSTUVWXYZ0123456789";

/** small deterministic generator, so the same arguments give the same file */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

export function sampleRow(i: number, opts: { seed: number; badEvery: number; saleShiftDays?: number; firstLot?: number }): string[] {
  const r = rng(opts.seed * 7919 + i);
  const pick = <T>(a: readonly T[]) => a[Math.floor(r() * a.length)]!;
  const [make, models] = pick(MAKES);
  const [state, yard, tz] = pick(STATES);
  const year = 2008 + Math.floor(r() * 19);
  const vin = Array.from({ length: 17 }, (_, k) => (k >= 11 && r() < 0.02 ? "*" : VIN_CHARS[Math.floor(r() * VIN_CHARS.length)])).join("");
  const day = 1 + Math.floor(r() * 27) + (opts.saleShiftDays ?? 0);
  const d = new Date(Date.UTC(2027, 0, day));
  const date = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
  const lotNumber = String((opts.firstLot ?? 40000000) + i);
  const bad = opts.badEvery > 0 && i % opts.badEvery === opts.badEvery - 1;
  const fuel = make === "TESLA" || models.includes("LEAF") && r() < 0.3 ? "ELECTRIC" : r() < 0.1 ? "HYBRID ENGINE" : "GAS";
  const liters = (1 + Math.floor(r() * 40) / 10).toFixed(1);
  return [
    String(100 + Math.floor(r() * 50)), yard, date, "", `${String(8 + Math.floor(r() * 6)).padStart(2, "0")}00`, tz, String(900000 + i),
    bad && i % 3 === 0 ? "" : lotNumber, "V", bad && i % 3 === 1 ? "next year" : String(year), make, pick(models), "", "SEDAN 4D", pick(["WHITE", "BLACK", "SILVER", "BLUE", "RED"]),
    pick(DAMAGE), r() < 0.3 ? pick(DAMAGE) : "", state, pick(TITLES), r() < 0.8 ? "YES" : "NO", vin,
    bad && i % 3 === 2 ? "12k miles" : String(Math.floor(r() * 220000)), fuel === "ELECTRIC" ? "" : `${liters}L  4`, pick(["Front-wheel Drive", "All wheel drive", "Rear-wheel drive"]),
    "AUTOMATIC", fuel, pick(["Run & Drive Verified", "Engine Start Program", "DEFAULT"]), pick(["Pure Sale", "On Minimum Bid", "On Approval"]),
    String(Math.floor(r() * 60) * 25), yard, state, "USD", r() < 0.1 ? String(1000 + Math.floor(r() * 80) * 100) : "0", String(4000 + Math.floor(r() * 300) * 100),
  ];
}

const csv = (row: string[]) => row.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",") + "\n";

export async function writeSample(path: string, rows: number, opts: { seed?: number; badEvery?: number; saleShiftDays?: number; firstLot?: number } = {}) {
  const out = createWriteStream(path);
  out.write(csv(SAMPLE_HEADER));
  const o = { seed: opts.seed ?? 1, badEvery: opts.badEvery ?? 0, saleShiftDays: opts.saleShiftDays, firstLot: opts.firstLot };
  for (let i = 0; i < rows; i++) {
    if (!out.write(csv(sampleRow(i, o)))) await once(out, "drain");
  }
  out.end();
  await once(out, "finish");
}

if (process.argv[1]?.endsWith("make-sample.ts")) {
  const [rows = "1000", path = "samples/made-up.csv", seed = "1", badEvery = "0"] = process.argv.slice(2);
  writeSample(path, Number(rows), { seed: Number(seed), badEvery: Number(badEvery) }).then(() => console.log(`${rows} made-up rows written to ${path}`));
}
