import { bigint, boolean, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { user } from "./auth";

export const LOT_SOURCES = ["copart_member_file", "manual", "licensed_feed"] as const;
export type LotSourceName = (typeof LOT_SOURCES)[number];

export const yard = pgTable(
  "yard",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    auction: text("auction").notNull(),
    name: text("name").notNull(),
    state: text("state"),
    /** IANA zone. null = not set: the sale's own zone is used instead */
    timeZone: text("time_zone"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("yard_unique").on(t.auction, t.name)],
);

const money = (name: string) => numeric(name, { precision: 18, scale: 4 });

export const lot = pgTable(
  "lot",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    auction: text("auction").notNull(),
    /** Copart lot number, IAAI stock number */
    lotNumber: text("lot_number").notNull(),
    /** IAAI: the separate item id from the page address */
    itemId: text("item_id"),
    /** link typed in by a person on the manual form */
    link: text("link"),
    /** may contain * for hidden characters. Indexed, not unique */
    vin: text("vin"),
    year: integer("year"),
    make: text("make"),
    model: text("model"),
    trim: text("trim"),
    bodyStyle: text("body_style"),
    color: text("color"),
    engineCc: integer("engine_cc"),
    engineText: text("engine_text"),
    fuel: text("fuel"),
    drive: text("drive"),
    transmission: text("transmission"),
    /** lhd, rhd, converted */
    steering: text("steering"),
    keys: boolean("keys"),
    runAndDrive: text("run_and_drive"),
    titleType: text("title_type"),
    titleState: text("title_state"),
    /** state the car is in */
    state: text("state"),
    yardId: uuid("yard_id").references(() => yard.id),
    yardName: text("yard_name"),
    odometer: integer("odometer"),
    primaryDamage: text("primary_damage"),
    secondaryDamage: text("secondary_damage"),
    /** UTC */
    saleAt: timestamp("sale_at", { withTimezone: true }),
    /** exactly as it was in the file or typed in */
    saleTimeText: text("sale_time_text"),
    saleTimeZone: text("sale_time_zone"),
    saleStatus: text("sale_status"),
    highBid: money("high_bid"),
    buyNow: money("buy_now"),
    estRetail: money("est_retail"),
    currency: text("currency").notNull().default("USD"),
    /** only filled when the member file has such a column */
    seller: text("seller"),
    sellerMinimum: money("seller_minimum"),
    /** staff only */
    notes: text("notes"),
    source: text("source", { enum: LOT_SOURCES }).notNull(),
    /** false = "no longer listed". Lots are never deleted */
    listed: boolean("listed").notNull().default(true),
    delistedAt: timestamp("delisted_at", { withTimezone: true }),
    firstBatchId: uuid("first_batch_id"),
    lastBatchId: uuid("last_batch_id"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("lot_auction_number").on(t.auction, t.lotNumber),
    index("lot_vin_idx").on(t.vin),
    index("lot_sale_idx").on(t.saleAt, t.id),
    index("lot_make_model_year_idx").on(t.make, t.model, t.year),
    index("lot_state_idx").on(t.state, t.saleAt),
    index("lot_item_idx").on(t.itemId),
    index("lot_number_idx").on(t.lotNumber),
    index("lot_first_batch_idx").on(t.firstBatchId),
    index("lot_last_batch_idx").on(t.auction, t.lastBatchId).where(sql`listed`),
  ],
);

/** Written only when sale date, high bid, buy-now price or sale status changes. */
export const lotSnapshot = pgTable(
  "lot_snapshot",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    lotId: uuid("lot_id")
      .notNull()
      .references(() => lot.id),
    batchId: uuid("batch_id"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    saleAt: timestamp("sale_at", { withTimezone: true }),
    highBid: money("high_bid"),
    buyNow: money("buy_now"),
    saleStatus: text("sale_status"),
  },
  (t) => [index("lot_snapshot_lot_idx").on(t.lotId, t.at)],
);

export type ColumnMapping = {
  /** canonical field -> column index in the file, or null */
  columns: Record<string, number | null>;
  dateFormat: "auto" | "mdy" | "dmy" | "ymd";
  /** used when the file has no time zone column, or the value is not recognised */
  defaultTimeZone: string;
  auction: string;
};

export const IMPORT_STATUSES = ["uploaded", "queued", "importing", "done", "failed"] as const;

export const importBatch = pgTable(
  "import_batch",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: text("source", { enum: LOT_SOURCES }).notNull(),
    fileName: text("file_name").notNull(),
    sha256: text("sha256").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    storedPath: text("stored_path"),
    delimiter: text("delimiter").notNull().default(","),
    header: jsonb("header").$type<string[]>().notNull(),
    sampleRows: jsonb("sample_rows").$type<string[][]>().notNull(),
    mapping: jsonb("mapping").$type<ColumnMapping>(),
    status: text("status", { enum: IMPORT_STATUSES }).notNull().default("uploaded"),
    rowsTotal: integer("rows_total"),
    rowsBad: integer("rows_bad"),
    lotsNew: integer("lots_new"),
    lotsUpdated: integer("lots_updated"),
    lotsDelisted: integer("lots_delisted"),
    snapshots: integer("snapshots"),
    durationMs: integer("duration_ms"),
    error: text("error"),
    uploadedBy: uuid("uploaded_by").references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("import_batch_sha_idx").on(t.sha256), index("import_batch_created_idx").on(t.createdAt)],
);

/** The column matching, remembered per file layout (hash of the header row). */
export const importMapping = pgTable("import_mapping", {
  headerHash: text("header_hash").primaryKey(),
  source: text("source").notNull(),
  mapping: jsonb("mapping").$type<ColumnMapping>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const importError = pgTable(
  "import_error",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => importBatch.id, { onDelete: "cascade" }),
    rowNo: integer("row_no").notNull(),
    reason: text("reason").notNull(),
    raw: jsonb("raw").$type<string[]>(),
  },
  (t) => [index("import_error_batch_idx").on(t.batchId, t.rowNo)],
);

export const vinDecode = pgTable(
  "vin_decode",
  {
    vin: text("vin").notNull(),
    modelYear: integer("model_year").notNull().default(0),
    status: text("status", { enum: ["ok", "failed"] }).notNull(),
    data: jsonb("data").$type<Record<string, string>>(),
    attempts: integer("attempts").notNull().default(1),
    nextRetryAt: timestamp("next_retry_at", { withTimezone: true }),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.vin, t.modelYear] })],
);

export const watch = pgTable(
  "watch",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    lotId: uuid("lot_id")
      .notNull()
      .references(() => lot.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** sale time the reminder was sent for, so a moved sale is reminded again */
    reminded24For: timestamp("reminded_24_for", { withTimezone: true }),
    reminded2For: timestamp("reminded_2_for", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.lotId] }), index("watch_lot_idx").on(t.lotId)],
);

export const savedSearch = pgTable("saved_search", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  filters: jsonb("filters").$type<Record<string, string>>().notNull(),
  alert: boolean("alert").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One row per alert for one person. The text is built from `type` and `data` in the reader's language.
 * Delivery by Telegram or email is recorded in sentAt (instant) or digestAt (daily summary).
 */
export const notification = pgTable(
  "notification",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    data: jsonb("data").$type<Record<string, string | number | null>>().notNull(),
    link: text("link"),
    /** stops the same alert being created twice */
    dedupeKey: text("dedupe_key").unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    readAt: timestamp("read_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    digestAt: timestamp("digest_at", { withTimezone: true }),
  },
  (t) => [index("notification_user_idx").on(t.userId, t.createdAt)],
);
