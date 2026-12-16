import ExcelJS from "exceljs";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { db } from "../db/client";
import { priceListVersion } from "../db/schema";
import { eq } from "drizzle-orm";
import { type Actor, policy } from "../policy";
import { createPriceListVersion, getVersionRows, type VersionInput } from "./cost-tables";

const US = ["State", "Yard (empty = whole state)", "US port or warehouse", "Cost", "Price", "Days"];
const SEA = ["US port or warehouse", "Destination port", "Cost", "Price", "Days"];
const EXTRA = ["Code", "Label", "Applies (always / hybrid_electric / optional)", "Cost", "Price"];
const SETTINGS = ["Setting", "Value"];

function sheet(wb: ExcelJS.Workbook, name: string, header: string[], rows: (string | number | null)[][]) {
  const ws = wb.addWorksheet(name);
  ws.addRow(header).font = { bold: true };
  for (const r of rows) ws.addRow(r);
  ws.columns.forEach((c, i) => (c.width = Math.max(14, header[i]!.length + 2)));
  ws.views = [{ state: "frozen", ySplit: 1 }];
}

const num = (v: string | null) => (v === null ? null : Number(v));

/** An empty template, or one version with its numbers. Staff only: it contains cost prices. */
export async function exportPriceList(actor: Actor, versionId: string | null): Promise<Buffer> {
  if (!policy.seeCostTables(actor)) throw new NotFoundError();
  const wb = new ExcelJS.Workbook();
  if (!versionId) {
    sheet(wb, "US delivery", US, [["TX", "", "Houston", 180, 250, 5], ["TX", "Dallas", "Houston", 200, 280, 6]]);
    sheet(wb, "Sea freight", SEA, [["Houston", "Poti", 900, 1100, 45]]);
    sheet(wb, "Extra charges", EXTRA, [["hybrid", "Hybrid or electric cargo", "hybrid_electric", 100, 150], ["documents", "Documents", "always", 0, 50], ["forklift", "Forklift", "optional", 80, 100]]);
    sheet(wb, "Settings", SETTINGS, [["Start date (YYYY-MM-DD)", ""], ["Service fee, fixed", ""], ["Service fee, % of bid", ""], ["Note", "The rows on the other sheets are examples. Replace them with your own."]]);
  } else {
    const [v] = await db.select().from(priceListVersion).where(eq(priceListVersion.id, versionId));
    if (!v) throw new NotFoundError();
    const { routes, extras } = await getVersionRows(versionId);
    sheet(wb, "US delivery", US, routes.filter((r) => r.leg === "us").map((r) => [r.fromState, r.fromYard, r.viaPort, num(r.cost), num(r.price), r.days]));
    sheet(wb, "Sea freight", SEA, routes.filter((r) => r.leg === "sea").map((r) => [r.viaPort, r.toPort, num(r.cost), num(r.price), r.days]));
    sheet(wb, "Extra charges", EXTRA, extras.map((e) => [e.code, e.label, e.mode, num(e.cost), num(e.price)]));
    sheet(wb, "Settings", SETTINGS, [["Start date (YYYY-MM-DD)", v.startsOn], ["Service fee, fixed", num(v.serviceFeeFixed)], ["Service fee, % of bid", num(v.serviceFeePercent)], ["Note", v.note]]);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const cell = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object" && "result" in v) return String(v.result ?? "");
  if (typeof v === "object" && "text" in v) return String(v.text);
  // spreadsheet numbers arrive as binary floats: 0.1 + 0.2 style noise is cut at four decimals, which is what we store
  if (typeof v === "number") return String(Number(v.toFixed(4)));
  return String(v).trim();
};

function rows(wb: ExcelJS.Workbook, name: string, width: number): string[][] {
  const ws = wb.getWorksheet(name);
  if (!ws) throw new AppError("sheetMissing", { sheet: name });
  const out: string[][] = [];
  if (ws.rowCount > 25000) throw new AppError("notExcel");
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const r = Array.from({ length: width }, (_, i) => cell(row.getCell(i + 1).value));
    if (r.some((c) => c !== "")) out.push(r);
  });
  return out;
}

/** Reads the workbook into the same shape the in-app form produces. Nothing is saved here. */
export async function readPriceListWorkbook(data: ArrayBuffer): Promise<VersionInput> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(data);
  } catch {
    throw new AppError("notExcel");
  }
  const settings = new Map(rows(wb, "Settings", 2).map((r) => [r[0]!.toLowerCase(), r[1]!]));
  const find = (start: string) => [...settings.entries()].find(([k]) => k.startsWith(start))?.[1] ?? "";
  return {
    startsOn: find("start date"),
    serviceFeeFixed: find("service fee, fixed") || null,
    serviceFeePercent: find("service fee, %") || null,
    note: null,
    routes: [
      ...rows(wb, "US delivery", 6).map((r) => ({ leg: "us" as const, fromState: r[0]!.toUpperCase(), fromYard: r[1]!, viaPort: r[2]!, toPort: "", cost: r[3] || null, price: r[4]!, days: r[5] === "" ? null : Number(r[5]) })),
      ...rows(wb, "Sea freight", 5).map((r) => ({ leg: "sea" as const, fromState: "", fromYard: "", viaPort: r[0]!, toPort: r[1]!, cost: r[2] || null, price: r[3]!, days: r[4] === "" ? null : Number(r[4]) })),
    ],
    extras: rows(wb, "Extra charges", 5).map((r) => ({ code: r[0]!.toLowerCase(), label: r[1]!, mode: r[2]!.toLowerCase() as "always", cost: r[3] || null, price: r[4]! })),
  };
}

export async function importPriceListWorkbook(actor: Actor, priceListId: string, data: ArrayBuffer, startsOnOverride: string | null) {
  // before the file is even opened: parsing a workbook is expensive, and only the owner may import one
  if (!policy.manageCostTables(actor)) throw new ForbiddenError();
  const parsed = await readPriceListWorkbook(data);
  return createPriceListVersion(actor, priceListId, { ...parsed, startsOn: startsOnOverride || parsed.startsOn });
}
