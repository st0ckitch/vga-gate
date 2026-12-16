import { and, eq } from "drizzle-orm";
import { db } from "../db/client";
import { vinDecode } from "../db/schema";

/** US government vPIC service. Not an auction site. */
const VPIC = "https://vpic.nhtsa.dot.gov/api/vehicles";
const TIMEOUT_MS = 8000;
export const VPIC_BATCH_MAX = 50;

/** The fields worth keeping out of the ~150 vPIC returns. */
const KEEP = [
  "Make", "Model", "ModelYear", "Trim", "Series", "BodyClass", "VehicleType", "DriveType", "FuelTypePrimary", "FuelTypeSecondary",
  "ElectrificationLevel", "EngineCylinders", "DisplacementCC", "DisplacementL", "EngineModel", "EngineHP", "TransmissionStyle",
  "SteeringLocation", "Doors", "PlantCountry", "Manufacturer", "ErrorCode", "ErrorText",
];

/** vPIC accepts * for hidden characters. Anything else that is not a VIN character is refused before any call. */
export const isDecodableVin = (vin: string) => /^[A-HJ-NPR-Z0-9*]{11,17}$/.test(vin);

function pick(raw: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of KEEP) {
    const v = raw[k];
    if (typeof v === "string" && v.trim() && v !== "Not Applicable") out[k] = v.trim().slice(0, 300);
  }
  return out;
}

/** 5 minutes, then doubling, capped at a day: the service limits automated traffic. */
export const retryDelayMs = (attempts: number) => Math.min(5 * 60000 * 2 ** Math.max(0, attempts - 1), 24 * 3600000);

async function store(vin: string, year: number, data: Record<string, string> | null) {
  const [prev] = await db.select().from(vinDecode).where(and(eq(vinDecode.vin, vin), eq(vinDecode.modelYear, year)));
  const attempts = (prev?.attempts ?? 0) + 1;
  const values = data
    ? { status: "ok" as const, data, attempts, nextRetryAt: null, fetchedAt: new Date() }
    : { status: "failed" as const, data: null, attempts, nextRetryAt: new Date(Date.now() + retryDelayMs(attempts)), fetchedAt: new Date() };
  await db
    .insert(vinDecode)
    .values({ vin, modelYear: year, ...values })
    .onConflictDoUpdate({ target: [vinDecode.vin, vinDecode.modelYear], set: values });
}

/** What the lot page shows. Never calls the network. */
export async function getCachedDecode(vin: string | null, year: number | null) {
  if (!vin || !isDecodableVin(vin)) return { state: "none" as const };
  const [row] = await db.select().from(vinDecode).where(and(eq(vinDecode.vin, vin), eq(vinDecode.modelYear, year ?? 0)));
  if (!row) return { state: "pending" as const };
  if (row.status === "ok") return { state: "ok" as const, data: row.data ?? {}, fetchedAt: row.fetchedAt };
  return { state: "failed" as const, retryAt: row.nextRetryAt };
}

/** True when a call is allowed now: nothing cached, or a failed attempt whose waiting time is over. */
async function due(vin: string, year: number, now = new Date()) {
  const [row] = await db.select().from(vinDecode).where(and(eq(vinDecode.vin, vin), eq(vinDecode.modelYear, year)));
  if (!row) return true;
  if (row.status === "ok") return false;
  return !row.nextRetryAt || row.nextRetryAt <= now;
}

/** One VIN. Returns quietly on any failure: a failed decode never blocks anything. */
export async function decodeVin(vin: string, year: number | null): Promise<"ok" | "failed" | "skipped"> {
  const y = year ?? 0;
  if (!isDecodableVin(vin) || !(await due(vin, y))) return "skipped";
  try {
    const url = `${VPIC}/DecodeVinValues/${encodeURIComponent(vin)}?format=json${y ? `&modelyear=${y}` : ""}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`vPIC answered ${res.status}`);
    const json = (await res.json()) as { Results?: Record<string, unknown>[] };
    const first = json.Results?.[0];
    if (!first) throw new Error("vPIC returned no result");
    await store(vin, y, pick(first));
    return "ok";
  } catch {
    await store(vin, y, null);
    return "failed";
  }
}

/** Up to 50 VINs in one call ("vin,year;vin,year"). Larger lists are cut into several calls by the caller. */
export async function decodeVinBatch(items: { vin: string; year: number | null }[]): Promise<number> {
  if (items.length > VPIC_BATCH_MAX) throw new Error(`at most ${VPIC_BATCH_MAX} VINs per call`);
  const todo: { vin: string; year: number }[] = [];
  for (const i of items) if (isDecodableVin(i.vin) && (await due(i.vin, i.year ?? 0))) todo.push({ vin: i.vin, year: i.year ?? 0 });
  if (todo.length === 0) return 0;
  try {
    const body = new URLSearchParams({ format: "json", data: todo.map((t) => (t.year ? `${t.vin},${t.year}` : t.vin)).join(";") });
    const res = await fetch(`${VPIC}/DecodeVINValuesBatch/`, { method: "POST", body, signal: AbortSignal.timeout(TIMEOUT_MS * 2) });
    if (!res.ok) throw new Error(`vPIC answered ${res.status}`);
    const json = (await res.json()) as { Results?: Record<string, unknown>[] };
    const results = json.Results ?? [];
    let ok = 0;
    for (const [i, t] of todo.entries()) {
      const r = results[i];
      await store(t.vin, t.year, r ? pick(r) : null);
      if (r) ok++;
    }
    return ok;
  } catch {
    for (const t of todo) await store(t.vin, t.year, null);
    return 0;
  }
}
