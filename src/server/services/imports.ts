import { parse as csvParse } from "csv-parse";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { from as copyFrom } from "pg-copy-streams";
import { z } from "zod";
import { isValidTimeZone } from "@/lib/dates";
import { AppError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { logAction } from "../audit/log";
import { db, pool } from "../db/client";
import { AUCTIONS, type ColumnMapping, importBatch, importError, importMapping, lot, savedSearch } from "../db/schema";
import { requireEnabled } from "../lot-sources";
import { IMPORT_FIELDS, suggestColumns } from "../lot-sources/fields";
import { parseRow, STAGED_COLUMNS, type StagedLot, validateMapping } from "../lot-sources/parse";
import { type Actor, policy } from "../policy";
import { parse, uuid } from "./common";
import { lotWhere, readFilters } from "./lots";
import { notify } from "./notifications";

export const UPLOAD_DIR = () => process.env.UPLOAD_DIR ?? join(process.cwd(), "var", "uploads");
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024 * 1024;
const SAMPLE_ROWS = 20;
export const MAX_PENDING_UPLOADS = 3;

const headerHash = (header: string[]) => createHash("sha256").update(header.map((h) => h.trim().toLowerCase()).join("\u0001")).digest("hex");

function sniffDelimiter(firstLine: string): string {
  const counts = [",", ";", "\t", "|"].map((d) => [d, firstLine.split(d).length] as const);
  return counts.sort((a, b) => b[1] - a[1])[0]![0];
}

async function readHead(path: string): Promise<{ delimiter: string; header: string[]; rows: string[][] }> {
  const fh = await open(path, "r");
  const buf = Buffer.alloc(256 * 1024);
  const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
  await fh.close();
  const head = buf.subarray(0, bytesRead);
  // a spreadsheet saved as text has no zero bytes; anything else is not a CSV file
  if (head.includes(0)) throw new AppError("notCsv");
  const text = head.toString("utf8").replace(/^﻿/, "");
  const delimiter = sniffDelimiter(text.split(/\r?\n/, 1)[0] ?? "");
  const rows: string[][] = await new Promise((resolve, reject) => {
    const out: string[][] = [];
    const p = csvParse(text, { delimiter, relax_column_count: true, relax_quotes: true, to_line: SAMPLE_ROWS + 1, skip_empty_lines: true });
    p.on("data", (r: string[]) => out.push(r));
    // the sample is cut off mid-line: an error at the end is expected, keep what was read
    p.on("error", () => resolve(out));
    p.on("end", () => resolve(out));
    p.on("close", () => resolve(out));
    void reject;
  });
  const [header, ...sample] = rows;
  if (!header || header.length < 2) throw new AppError("notCsv");
  return { delimiter, header: header.map((h) => h.trim()), rows: sample.slice(0, SAMPLE_ROWS) };
}

/**
 * Step 1 of the wizard. The body is streamed to disk and hashed on the way: the file is never held in memory.
 * The same file (same SHA-256) is refused once it has been imported.
 */
export async function receiveUpload(actor: Actor, fileName: string, body: ReadableStream<Uint8Array>) {
  if (!policy.importLots(actor)) throw new ForbiddenError();
  requireEnabled("copart_member_file");
  const name = fileName.replace(/[^\w.\- ()]/g, "_").slice(-120) || "upload.csv";
  if (!/\.(csv|txt)$/i.test(name)) throw new AppError("notCsv");
  // a file that was uploaded and never imported takes disk space: at most a few may wait per person
  const waiting = await db.select({ id: importBatch.id, storedPath: importBatch.storedPath }).from(importBatch).where(and(eq(importBatch.uploadedBy, actor.userId), eq(importBatch.status, "uploaded"))).orderBy(desc(importBatch.createdAt));
  for (const old of waiting.slice(MAX_PENDING_UPLOADS - 1)) {
    if (old.storedPath) await rm(old.storedPath, { force: true });
    await db.delete(importBatch).where(and(eq(importBatch.id, old.id), eq(importBatch.status, "uploaded")));
  }
  const dir = join(UPLOAD_DIR(), "imports");
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${randomUUID()}.csv`);
  const hash = createHash("sha256");
  let size = 0;
  try {
    await pipeline(
      Readable.fromWeb(body as never),
      new Transform({
        transform(chunk: Buffer, _enc, cb) {
          size += chunk.length;
          if (size > MAX_IMPORT_BYTES) return cb(new AppError("fileTooLarge"));
          hash.update(chunk);
          cb(null, chunk);
        },
      }),
      createWriteStream(path),
    );
    if (size === 0) throw new AppError("notCsv");
    const sha256 = hash.digest("hex");
    const [dupe] = await db
      .select({ id: importBatch.id })
      .from(importBatch)
      .where(and(eq(importBatch.sha256, sha256), inArray(importBatch.status, ["queued", "importing", "done"])));
    if (dupe) throw new AppError("sameFile");
    const head = await readHead(path);
    const [saved] = await db.select().from(importMapping).where(eq(importMapping.headerHash, headerHash(head.header)));
    const mapping: ColumnMapping = saved?.mapping ?? { columns: suggestColumns(head.header), dateFormat: "auto", defaultTimeZone: "America/Chicago", auction: "copart_us" };
    const [row] = await db
      .insert(importBatch)
      .values({ source: "copart_member_file", fileName: name, sha256, sizeBytes: size, storedPath: path, delimiter: head.delimiter, header: head.header, sampleRows: head.rows, mapping, uploadedBy: actor.userId })
      .returning({ id: importBatch.id });
    return { id: row!.id, mappingRemembered: !!saved };
  } catch (e) {
    await rm(path, { force: true });
    throw e;
  }
}

export async function listImports(actor: Actor) {
  if (!policy.importLots(actor)) throw new ForbiddenError();
  return db.select().from(importBatch).orderBy(desc(importBatch.createdAt)).limit(50);
}

export async function getImport(actor: Actor, id: string) {
  if (!policy.importLots(actor) || !uuid.safeParse(id).success) throw new NotFoundError();
  const [b] = await db.select().from(importBatch).where(eq(importBatch.id, id));
  if (!b) throw new NotFoundError();
  const preview = b.mapping ? b.sampleRows.map((r) => parseRow(r, b.mapping!)) : [];
  return { batch: b, preview };
}

const mappingInput = z.object({
  columns: z.record(z.string(), z.number().int().min(0).nullable()),
  dateFormat: z.enum(["auto", "mdy", "dmy", "ymd"]),
  defaultTimeZone: z.string().refine(isValidTimeZone),
  auction: z.enum(AUCTIONS),
});

/** Step 2: store the column matching (also remembered for the next file with the same header). */
export async function saveMapping(actor: Actor, id: string, input: unknown) {
  if (!policy.importLots(actor)) throw new ForbiddenError();
  const m = parse(mappingInput, input) as ColumnMapping;
  const [b] = await db.select().from(importBatch).where(eq(importBatch.id, parse(uuid, id)));
  if (!b) throw new NotFoundError();
  if (b.status !== "uploaded") throw new AppError("importStarted");
  for (const f of IMPORT_FIELDS) m.columns[f.key] ??= null;
  const bad = validateMapping(m, b.header.length);
  if (bad) throw new AppError("invalid", { field: bad });
  await db.update(importBatch).set({ mapping: m }).where(eq(importBatch.id, id));
  await db
    .insert(importMapping)
    .values({ headerHash: headerHash(b.header), source: b.source, mapping: m })
    .onConflictDoUpdate({ target: importMapping.headerHash, set: { mapping: m, updatedAt: new Date() } });
}

/** Step 3: mark as queued. The caller hands the id to the job queue. */
export async function queueImport(actor: Actor, id: string) {
  if (!policy.importLots(actor)) throw new ForbiddenError();
  return db.transaction(async (tx) => {
    const [b] = await tx.select().from(importBatch).where(eq(importBatch.id, parse(uuid, id))).for("update");
    if (!b) throw new NotFoundError();
    if (b.status !== "uploaded") throw new AppError("importStarted");
    if (!b.mapping || validateMapping(b.mapping, b.header.length)) throw new AppError("invalid", { field: "mapping" });
    const [dupe] = await tx
      .select({ id: importBatch.id })
      .from(importBatch)
      .where(and(eq(importBatch.sha256, b.sha256), inArray(importBatch.status, ["queued", "importing", "done"])));
    if (dupe) throw new AppError("sameFile");
    await tx.update(importBatch).set({ status: "queued" }).where(eq(importBatch.id, id));
    await logAction(tx, actor, { action: "import.started", entityType: "import_batch", entityId: id, newValues: { fileName: b.fileName, sizeBytes: b.sizeBytes } });
    return id;
  });
}

// ---------------------------------------------------------------------------
// the import itself (runs in the worker)
// ---------------------------------------------------------------------------

const copyValue = (v: unknown): string => {
  if (v === null || v === undefined) return "\\N";
  if (typeof v === "boolean") return v ? "t" : "f";
  return String(v).replace(/\\/g, "\\\\").replace(/\t/g, "\\t").replace(/\n/g, "\\n").replace(/\r/g, "\\r");
};

const LOT_COLS = STAGED_COLUMNS.filter((c) => c !== "lot_number");

export type ImportResult = { rowsTotal: number; rowsBad: number; lotsNew: number; lotsUpdated: number; lotsDelisted: number; snapshots: number; durationMs: number; alerts: number };

/**
 * Streams the file into the staging table, then moves everything into `lot` in one statement.
 * Memory use does not grow with the file: rows flow file -> parser -> COPY, with back-pressure.
 * Bad rows are written to import_error and never stop the import.
 */
export async function runImport(batchId: string): Promise<ImportResult> {
  const started = Date.now();
  const [b] = await db.select().from(importBatch).where(eq(importBatch.id, batchId));
  if (!b || !b.mapping || !b.storedPath) throw new Error("import batch is not ready");
  if (b.status !== "queued") throw new Error(`import batch is ${b.status}`);
  await db.update(importBatch).set({ status: "importing" }).where(eq(importBatch.id, batchId));
  const mapping = b.mapping;
  const auction = mapping.auction;
  let rowsTotal = 0;
  let rowsBad = 0;

  const client = await pool.connect();
  try {
    await stat(b.storedPath);
    await client.query("delete from import_staging where batch_id = $1", [batchId]);
    await db.delete(importError).where(eq(importError.batchId, batchId));

    let errors: { batchId: string; rowNo: number; reason: string; raw: string[] }[] = [];
    const flushErrors = async () => {
      if (errors.length === 0) return;
      const chunk = errors;
      errors = [];
      await db.insert(importError).values(chunk);
    };

    const toCopy = new Transform({
      objectMode: true,
      transform(row: string[], _enc, cb) {
        rowsTotal++;
        const r = parseRow(row, mapping);
        if (!r.ok) {
          rowsBad++;
          errors.push({ batchId, rowNo: rowsTotal + 1, reason: r.reason, raw: row.slice(0, 60).map((c) => c.slice(0, 200)) });
          if (errors.length >= 500) return void flushErrors().then(() => cb(), cb);
          return cb();
        }
        const l: StagedLot = r.lot;
        cb(null, [batchId, rowsTotal + 1, auction, ...STAGED_COLUMNS.map((c) => copyValue(l[c]))].join("\t") + "\n");
      },
    });

    const copy = client.query(copyFrom(`COPY import_staging (batch_id, row_no, auction, ${STAGED_COLUMNS.join(", ")}) FROM STDIN`));
    await pipeline(
      createReadStream(b.storedPath),
      csvParse({ delimiter: b.delimiter, bom: true, relax_column_count: true, relax_quotes: true, skip_empty_lines: true, from_line: 2 }),
      toCopy,
      copy,
    );
    await flushErrors();

    // ---- one step: staging -> lot, with snapshots and "no longer listed" ----
    await client.query("begin");
    // a lot number that appears twice in the file: the last row wins, the others are reported
    const dupes = await client.query(
      `insert into import_error (batch_id, row_no, reason)
       select batch_id, row_no, 'lot number appears again later in the file' from (
         select batch_id, row_no, row_number() over (partition by lot_number order by row_no desc) as rn
         from import_staging where batch_id = $1) x where rn > 1`,
      [batchId],
    );
    rowsBad += dupes.rowCount ?? 0;
    await client.query(
      `insert into yard (auction, name, state)
       select distinct on (yard_name) auction, yard_name, state from import_staging
       where batch_id = $1 and yard_name is not null order by yard_name, row_no desc
       on conflict (auction, name) do nothing`,
      [batchId],
    );
    const set = [...LOT_COLS, "currency"].filter((c, i, a) => a.indexOf(c) === i).map((c) => (c === "currency" ? `currency = coalesce(excluded.currency, lot.currency)` : `${c} = excluded.${c}`));
    const up = await client.query(
      `with s as (
         select distinct on (lot_number) * from import_staging where batch_id = $1 order by lot_number, row_no desc
       ), old as (
         select l.id, l.sale_at, l.high_bid, l.buy_now, l.sale_status
         from lot l join s on l.auction = s.auction and l.lot_number = s.lot_number
       ), up as (
         insert into lot (auction, lot_number, ${LOT_COLS.filter((c) => c !== "currency").join(", ")}, currency, yard_id, source, listed, delisted_at, first_batch_id, last_batch_id, updated_at)
         select s.auction, s.lot_number, ${LOT_COLS.filter((c) => c !== "currency").map((c) => "s." + c).join(", ")}, coalesce(s.currency, 'USD'),
                (select y.id from yard y where y.auction = s.auction and y.name = s.yard_name), 'copart_member_file', true, null, $1, $1, now()
         from s
         on conflict (auction, lot_number) do update set
           ${set.join(", ")}, yard_id = excluded.yard_id, source = 'copart_member_file', listed = true, delisted_at = null,
           last_batch_id = excluded.last_batch_id, updated_at = now()
         returning id, (xmax = 0) as inserted, sale_at, high_bid, buy_now, sale_status
       ), snap as (
         insert into lot_snapshot (lot_id, batch_id, sale_at, high_bid, buy_now, sale_status)
         select up.id, $1, up.sale_at, up.high_bid, up.buy_now, up.sale_status
         from up left join old on old.id = up.id
         where old.id is null
            or (old.sale_at, old.high_bid, old.buy_now, old.sale_status) is distinct from (up.sale_at, up.high_bid, up.buy_now, up.sale_status)
         returning 1
       )
       select count(*) filter (where inserted)::int as new, count(*) filter (where not inserted)::int as updated, (select count(*)::int from snap) as snaps from up`,
      [batchId],
    );
    const { new: lotsNew, updated: lotsUpdated, snaps: snapshots } = up.rows[0] as { new: number; updated: number; snaps: number };
    // only the newest file decides what is still listed
    const newer = await client.query(
      `select 1 from import_batch where status = 'done' and source = 'copart_member_file' and mapping->>'auction' = $2 and created_at > (select created_at from import_batch where id = $1) limit 1`,
      [batchId, auction],
    );
    let lotsDelisted = 0;
    if (newer.rowCount === 0 && lotsNew + lotsUpdated > 0) {
      const del = await client.query(
        `update lot set listed = false, delisted_at = now(), updated_at = now()
         where auction = $2 and source = 'copart_member_file' and listed and last_batch_id is distinct from $1`,
        [batchId, auction],
      );
      lotsDelisted = del.rowCount ?? 0;
    }
    await client.query("delete from import_staging where batch_id = $1", [batchId]);
    const durationMs = Date.now() - started;
    await client.query(
      `update import_batch set status = 'done', rows_total = $2, rows_bad = $3, lots_new = $4, lots_updated = $5, lots_delisted = $6, snapshots = $7, duration_ms = $8, finished_at = now(), error = null where id = $1`,
      [batchId, rowsTotal, rowsBad, lotsNew, lotsUpdated, lotsDelisted, snapshots, durationMs],
    );
    await client.query("commit");

    const alerts = await alertSavedSearches(batchId).catch(() => 0);
    return { rowsTotal, rowsBad, lotsNew, lotsUpdated, lotsDelisted, snapshots, durationMs, alerts };
  } catch (e) {
    await client.query("rollback").catch(() => {});
    await client.query("delete from import_staging where batch_id = $1", [batchId]).catch(() => {});
    await db
      .update(importBatch)
      .set({ status: "failed", error: e instanceof Error ? e.message.slice(0, 500) : "import failed", finishedAt: new Date(), durationMs: Date.now() - started })
      .where(eq(importBatch.id, batchId));
    throw e;
  } finally {
    client.release();
  }
}

/** One alert per saved search that has at least one match among the lots this import brought in. */
export async function alertSavedSearches(batchId: string): Promise<number> {
  const searches = await db.select().from(savedSearch).where(eq(savedSearch.alert, true));
  let sent = 0;
  for (const s of searches) {
    const where = lotWhere(readFilters(s.filters));
    const [r] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(lot)
      .where(and(eq(lot.firstBatchId, batchId), ...where));
    if (!r || r.n === 0) continue;
    const qs = new URLSearchParams(s.filters).toString();
    await notify(db, [{ userId: s.userId, type: "savedSearchMatch", data: { name: s.name, count: r.n }, link: `/lots?${qs}`, dedupeKey: `search:${s.id}:${batchId}` }]);
    sent++;
  }
  return sent;
}

export async function importErrorsCsv(actor: Actor, id: string): Promise<string> {
  if (!policy.importLots(actor) || !uuid.safeParse(id).success) throw new NotFoundError();
  const rows = await db.select().from(importError).where(eq(importError.batchId, id)).orderBy(importError.rowNo).limit(200000);
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  // a leading = + - @ would be run as a formula by a spreadsheet program
  const safe = (v: string) => (/^[=+\-@\t\r]/.test(v) ? "'" + v : v);
  return ["row,reason,original values", ...rows.map((r) => [r.rowNo, esc(r.reason), ...(r.raw ?? []).map((c) => esc(safe(c)))].join(","))].join("\r\n");
}

/** Uploads that were never imported are removed after a day, file and row. Run by the daily job. */
export async function pruneStaleUploads(now = new Date()): Promise<number> {
  const old = await db.select({ id: importBatch.id, storedPath: importBatch.storedPath }).from(importBatch).where(and(eq(importBatch.status, "uploaded"), lt(importBatch.createdAt, new Date(now.getTime() - 24 * 3600000))));
  for (const b of old) {
    if (b.storedPath) await rm(b.storedPath, { force: true });
    await db.delete(importBatch).where(and(eq(importBatch.id, b.id), eq(importBatch.status, "uploaded")));
  }
  return old.length;
}
