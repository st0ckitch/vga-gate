import { and, asc, desc, eq, gte, inArray, lte, ne, type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import { isValidTimeZone, parseDate, parseTime, zonedToUtc } from "@/lib/dates";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { logAction } from "../audit/log";
import { db } from "../db/client";
import { AUCTIONS, importBatch, lot, lotSnapshot, savedSearch, yard } from "../db/schema";
import { type Actor, policy } from "../policy";
import { emptyToNull, parse, uuid } from "./common";

export const PAGE_SIZE = 50;

/** Filters arrive as plain strings (from the address bar or a saved search). */
export const lotFilters = z
  .object({
    q: z.string().trim().max(40),
    auction: z.enum(AUCTIONS),
    make: z.string().trim().max(60),
    model: z.string().trim().max(60),
    yearFrom: z.coerce.number().int().min(1900).max(2100),
    yearTo: z.coerce.number().int().min(1900).max(2100),
    odoFrom: z.coerce.number().int().min(0),
    odoTo: z.coerce.number().int().min(0),
    damage: z.string().trim().max(60),
    titleType: z.string().trim().max(60),
    state: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
    yard: z.string().trim().max(100),
    saleFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    saleTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    fuel: z.string().trim().max(40),
    drive: z.string().trim().max(40),
    keys: z.enum(["yes", "no"]),
    runAndDrive: z.string().trim().max(40),
    priceFrom: z.coerce.number().min(0),
    priceTo: z.coerce.number().min(0),
    listed: z.enum(["yes", "no", "all"]),
  })
  .partial();
export type LotFilters = z.infer<typeof lotFilters>;

/** Drops empty and invalid entries instead of failing: a bad filter in a link should not break the page. */
export function readFilters(input: Record<string, string | string[] | undefined>): LotFilters {
  const out: Record<string, unknown> = {};
  for (const [k, schema] of Object.entries(lotFilters.shape)) {
    const raw = input[k];
    const v = Array.isArray(raw) ? raw[0] : raw;
    if (v === undefined || v === "") continue;
    const r = schema.safeParse(v);
    if (r.success && r.data !== undefined && r.data !== "") out[k] = r.data;
  }
  return out as LotFilters;
}

const ci = (col: AnyPgColumn, v: string) => eq(col, v.toUpperCase());
const like = (col: AnyPgColumn, v: string) => sql`${col} ilike ${"%" + v.replace(/[%_\\]/g, "\\$&") + "%"}`;

export function lotWhere(f: LotFilters): SQL[] {
  const w: SQL[] = [];
  if (f.q) {
    const q = f.q.toUpperCase();
    // three exact index lookups; written as a union so the planner starts from them and not from the sale-time index
    w.push(sql`${lot.id} in (select id from lot where lot_number = ${f.q} union all select id from lot where vin = ${q} union all select id from lot where item_id = ${f.q})`);
  }
  if (f.auction) w.push(eq(lot.auction, f.auction));
  if (f.make) w.push(ci(lot.make, f.make));
  if (f.model) w.push(ci(lot.model, f.model));
  if (f.yearFrom) w.push(gte(lot.year, f.yearFrom));
  if (f.yearTo) w.push(lte(lot.year, f.yearTo));
  if (f.odoFrom !== undefined) w.push(gte(lot.odometer, f.odoFrom));
  if (f.odoTo !== undefined) w.push(lte(lot.odometer, f.odoTo));
  if (f.damage) w.push(like(lot.primaryDamage, f.damage));
  if (f.titleType) w.push(like(lot.titleType, f.titleType));
  if (f.state) w.push(eq(lot.state, f.state));
  if (f.yard) w.push(like(lot.yardName, f.yard));
  if (f.saleFrom) w.push(gte(lot.saleAt, new Date(f.saleFrom + "T00:00:00Z")));
  if (f.saleTo) w.push(lte(lot.saleAt, new Date(f.saleTo + "T23:59:59Z")));
  if (f.fuel) w.push(ci(lot.fuel, f.fuel));
  if (f.drive) w.push(like(lot.drive, f.drive));
  if (f.keys) w.push(eq(lot.keys, f.keys === "yes"));
  if (f.runAndDrive) w.push(like(lot.runAndDrive, f.runAndDrive));
  if (f.priceFrom !== undefined) w.push(gte(lot.highBid, String(f.priceFrom)));
  if (f.priceTo !== undefined) w.push(lte(lot.highBid, String(f.priceTo)));
  if (f.listed !== "all") w.push(eq(lot.listed, f.listed !== "no"));
  return w;
}

const listColumns = {
  id: lot.id,
  auction: lot.auction,
  lotNumber: lot.lotNumber,
  vin: lot.vin,
  year: lot.year,
  make: lot.make,
  model: lot.model,
  state: lot.state,
  yardName: lot.yardName,
  odometer: lot.odometer,
  primaryDamage: lot.primaryDamage,
  titleType: lot.titleType,
  saleAt: lot.saleAt,
  saleTimeZone: lot.saleTimeZone,
  highBid: lot.highBid,
  buyNow: lot.buyNow,
  listed: lot.listed,
};
export type LotListRow = { [K in keyof typeof listColumns]: (typeof lot.$inferSelect)[K] };

/**
 * One page, ordered by sale time. No total count: counting 400,000 rows on every search is what makes lists slow.
 * `after` is the cursor from the previous page ("saleAtIso|id").
 */
export async function searchLots(actor: Actor, f: LotFilters, after?: string): Promise<{ rows: LotListRow[]; next: string | null }> {
  if (!policy.seeLots(actor)) throw new ForbiddenError();
  const w = lotWhere(f);
  if (after) {
    const [at, id] = after.split("|");
    if (at && id && uuid.safeParse(id).success && !Number.isNaN(Date.parse(at))) {
      w.push(sql`(${lot.saleAt}, ${lot.id}) > (${new Date(at).toISOString()}::timestamptz, ${id}::uuid)`);
    }
  }
  // lots without a sale time come last and are not paged through the cursor
  if (!after) {
    const rows = await db
      .select(listColumns)
      .from(lot)
      .where(and(...w, sql`${lot.saleAt} is not null`))
      .orderBy(asc(lot.saleAt), asc(lot.id))
      .limit(PAGE_SIZE + 1);
    if (rows.length > PAGE_SIZE) return page(rows);
    const rest = await db
      .select(listColumns)
      .from(lot)
      .where(and(...w, sql`${lot.saleAt} is null`))
      .orderBy(desc(lot.createdAt))
      .limit(PAGE_SIZE - rows.length);
    return { rows: [...rows, ...rest], next: null };
  }
  const rows = await db
    .select(listColumns)
    .from(lot)
    .where(and(...w, sql`${lot.saleAt} is not null`))
    .orderBy(asc(lot.saleAt), asc(lot.id))
    .limit(PAGE_SIZE + 1);
  return page(rows);
}

function page(rows: LotListRow[]) {
  if (rows.length <= PAGE_SIZE) return { rows, next: null };
  const shown = rows.slice(0, PAGE_SIZE);
  const last = shown.at(-1)!;
  return { rows: shown, next: `${last.saleAt!.toISOString()}|${last.id}` };
}

type LotRow = typeof lot.$inferSelect;
/** Fields nobody outside staff may receive. */
const STAFF_ONLY = ["notes", "seller", "sellerMinimum", "createdBy", "firstBatchId", "lastBatchId"] as const;
export type LotForClient = Omit<LotRow, (typeof STAFF_ONLY)[number]>;

export type HistoryEntry = {
  lotId: string;
  auction: string;
  lotNumber: string;
  saleAt: Date | null;
  saleStatus: string | null;
  highBid: string | null;
  listed: boolean;
  current: boolean;
};

export async function getLot(actor: Actor, id: string) {
  if (!policy.seeLots(actor) || !uuid.safeParse(id).success) throw new NotFoundError();
  const [row] = await db.select().from(lot).where(eq(lot.id, id));
  if (!row) throw new NotFoundError();
  const staff = policy.seeLotStaffFields(actor);
  let view: LotRow | LotForClient = row;
  if (!staff) {
    const copy: Record<string, unknown> = { ...row };
    for (const k of STAFF_ONLY) delete copy[k];
    view = copy as LotForClient;
  }
  return { staff, lot: view, history: await lotHistory(row), snapshots: await lotSnapshots(row.id) };
}

async function lotSnapshots(lotId: string) {
  return db.select().from(lotSnapshot).where(eq(lotSnapshot.lotId, lotId)).orderBy(desc(lotSnapshot.at)).limit(50);
}

/**
 * "From our own records": every listing of the same VIN we have ever imported or typed in.
 * A VIN with hidden characters (*) cannot be matched, so it has no history.
 */
export async function lotHistory(row: Pick<LotRow, "id" | "vin">): Promise<{ listings: HistoryEntry[]; lastHighBid: string | null } | null> {
  if (!row.vin || row.vin.includes("*") || row.vin.length !== 17) return null;
  const rows = await db
    .select({ lotId: lot.id, auction: lot.auction, lotNumber: lot.lotNumber, saleAt: lot.saleAt, saleStatus: lot.saleStatus, highBid: lot.highBid, listed: lot.listed, createdAt: lot.createdAt })
    .from(lot)
    .where(eq(lot.vin, row.vin))
    .orderBy(asc(sql`coalesce(${lot.saleAt}, ${lot.createdAt})`))
    .limit(100);
  // a sale date that moved on the same lot number is a relisting too: take those from the snapshots
  const ids = rows.map((r) => r.lotId);
  const snaps = await db
    .select({ lotId: lotSnapshot.lotId, saleAt: lotSnapshot.saleAt, saleStatus: lotSnapshot.saleStatus, highBid: lotSnapshot.highBid, at: lotSnapshot.at })
    .from(lotSnapshot)
    .where(inArray(lotSnapshot.lotId, ids))
    .orderBy(asc(lotSnapshot.at));
  const listings: HistoryEntry[] = [];
  for (const r of rows) {
    const own = snaps.filter((s) => s.lotId === r.lotId);
    const dates = new Map<string, (typeof own)[number]>();
    for (const s of own) dates.set(s.saleAt ? s.saleAt.toISOString() : "none", s);
    const earlier = [...dates.values()].filter((s) => (s.saleAt?.getTime() ?? 0) !== (r.saleAt?.getTime() ?? 0));
    for (const s of earlier) {
      listings.push({ lotId: r.lotId, auction: r.auction, lotNumber: r.lotNumber, saleAt: s.saleAt, saleStatus: s.saleStatus, highBid: s.highBid, listed: false, current: false });
    }
    listings.push({ lotId: r.lotId, auction: r.auction, lotNumber: r.lotNumber, saleAt: r.saleAt, saleStatus: r.saleStatus, highBid: r.highBid, listed: r.listed, current: r.lotId === row.id });
  }
  listings.sort((a, b) => (a.saleAt?.getTime() ?? Infinity) - (b.saleAt?.getTime() ?? Infinity));
  const lastHighBid = [...listings].reverse().find((l) => l.highBid !== null && Number(l.highBid) > 0)?.highBid ?? null;
  return { listings, lastHighBid };
}

// ---------------------------------------------------------------------------
// manual lots
// ---------------------------------------------------------------------------

const text = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max).nullable());
const upperText = (max: number) => z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim().toUpperCase() : null), z.string().max(max).nullable());
const intOrNull = (min: number, max: number) => z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().int().min(min).max(max).nullable());

const manualInput = z.object({
  auction: z.enum(AUCTIONS),
  lotNumber: z.string().trim().regex(/^[A-Za-z0-9-]{1,40}$/),
  itemId: text(40),
  link: z.preprocess(emptyToNull, z.string().trim().url().max(500).startsWith("https://").nullable()),
  vin: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim().toUpperCase() : null), z.string().regex(/^[A-Z0-9*]{5,17}$/).nullable()),
  year: intOrNull(1900, 2100),
  make: upperText(60),
  model: upperText(60),
  engineCc: intOrNull(0, 12000),
  fuel: upperText(40),
  steering: z.preprocess(emptyToNull, z.enum(["lhd", "rhd", "converted"]).nullable()),
  titleType: text(100),
  state: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim().toUpperCase() : null), z.string().regex(/^[A-Z]{2}$/).nullable()),
  yardName: text(100),
  saleDate: z.preprocess(emptyToNull, z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable()),
  saleTime: z.preprocess(emptyToNull, z.string().regex(/^\d{1,2}:\d{2}$/).nullable()),
  saleTimeZone: z.preprocess(emptyToNull, z.string().max(64).nullable()),
  primaryDamage: text(100),
  odometer: intOrNull(0, 9_999_999),
  notes: text(2000),
});

export async function saveManualLot(actor: Actor, id: string | null, input: unknown) {
  if (!policy.manageLots(actor)) throw new ForbiddenError();
  const v = parse(manualInput, input);
  let saleAt: Date | null = null;
  let saleTimeText: string | null = null;
  if (v.saleDate) {
    const zone = v.saleTimeZone ?? "America/New_York";
    if (!isValidTimeZone(zone)) throw new AppError("invalid", { field: "saleTimeZone" });
    if (!v.saleTimeZone) throw new AppError("invalid", { field: "saleTimeZone" });
    const d = parseDate(v.saleDate, "ymd")!;
    const t = v.saleTime ? parseTime(v.saleTime) : ([0, 0] as [number, number]);
    if (!d || !t) throw new AppError("invalid", { field: "saleDate" });
    saleAt = zonedToUtc(d[0], d[1], d[2], t[0], t[1], zone);
    saleTimeText = `${v.saleDate} ${v.saleTime ?? ""} ${zone}`.replace(/\s+/g, " ");
  }
  const { saleDate: _d, saleTime: _t, ...rest } = v;
  void _d;
  void _t;
  const values = { ...rest, saleAt, saleTimeText, saleTimeZone: saleAt ? v.saleTimeZone : null, updatedAt: new Date() };

  return db.transaction(async (tx) => {
    let yardId: string | null = null;
    if (v.yardName) {
      const [y] = await tx
        .insert(yard)
        .values({ auction: v.auction, name: v.yardName, state: v.state })
        .onConflictDoUpdate({ target: [yard.auction, yard.name], set: { name: v.yardName } })
        .returning({ id: yard.id });
      yardId = y!.id;
    }
    if (id === null) {
      const [dupe] = await tx.select({ id: lot.id }).from(lot).where(and(eq(lot.auction, v.auction), eq(lot.lotNumber, v.lotNumber)));
      if (dupe) throw new AppError("lotExists");
      const [row] = await tx
        .insert(lot)
        .values({ ...values, yardId, source: "manual", createdBy: actor.userId })
        .returning({ id: lot.id });
      await tx.insert(lotSnapshot).values({ lotId: row!.id, saleAt, highBid: null, buyNow: null, saleStatus: null });
      await logAction(tx, actor, { action: "lot.created", entityType: "lot", entityId: row!.id, newValues: { auction: v.auction, lotNumber: v.lotNumber, vin: v.vin } });
      return row!.id;
    }
    const [before] = await tx.select().from(lot).where(eq(lot.id, parse(uuid, id))).for("update");
    if (!before) throw new NotFoundError();
    const [clash] = await tx
      .select({ id: lot.id })
      .from(lot)
      .where(and(eq(lot.auction, v.auction), eq(lot.lotNumber, v.lotNumber), ne(lot.id, id)));
    if (clash) throw new AppError("lotExists");
    await tx.update(lot).set({ ...values, yardId }).where(eq(lot.id, id));
    if ((before.saleAt?.getTime() ?? null) !== (saleAt?.getTime() ?? null)) {
      await tx.insert(lotSnapshot).values({ lotId: id, saleAt, highBid: before.highBid, buyNow: before.buyNow, saleStatus: before.saleStatus });
    }
    await logAction(tx, actor, { action: "lot.changed", entityType: "lot", entityId: id, newValues: { auction: v.auction, lotNumber: v.lotNumber } });
    return id;
  });
}

// ---------------------------------------------------------------------------
// saved searches
// ---------------------------------------------------------------------------

export async function listSavedSearches(actor: Actor) {
  return db.select().from(savedSearch).where(eq(savedSearch.userId, actor.userId)).orderBy(asc(savedSearch.name));
}

export async function saveSearch(actor: Actor, input: { name: unknown; filters: Record<string, string | undefined>; alert: boolean }) {
  if (!policy.seeLots(actor)) throw new ForbiddenError();
  const name = parse(z.string().trim().min(1).max(80), input.name);
  const f = readFilters(input.filters);
  if (Object.keys(f).length === 0) throw new AppError("emptySearch");
  const filters = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, String(v)]));
  const count = await db.$count(savedSearch, eq(savedSearch.userId, actor.userId));
  if (count >= 50) throw new AppError("tooMany");
  await db.insert(savedSearch).values({ userId: actor.userId, name, filters, alert: input.alert });
}

export async function deleteSavedSearch(actor: Actor, id: string) {
  // the user id in the WHERE is the permission check: someone else's search is simply not found
  await db.delete(savedSearch).where(and(eq(savedSearch.id, parse(uuid, id)), eq(savedSearch.userId, actor.userId)));
}

/** When was the newest finished Copart import? Used for the "older than 24 hours" reminder. */
export async function importFreshness(now = new Date()) {
  const [last] = await db
    .select({ finishedAt: importBatch.finishedAt })
    .from(importBatch)
    .where(and(eq(importBatch.status, "done"), eq(importBatch.source, "copart_member_file")))
    .orderBy(desc(importBatch.finishedAt))
    .limit(1);
  if (!last?.finishedAt) return { lastAt: null, stale: true, hours: null };
  const hours = (now.getTime() - last.finishedAt.getTime()) / 3600000;
  return { lastAt: last.finishedAt, stale: hours > 24, hours: Math.floor(hours) };
}
