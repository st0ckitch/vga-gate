import { bigint, boolean, date, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { purchase } from "./bids";
import { office } from "./people";

const money = (name: string) => numeric(name, { precision: 18, scale: 4 });

/** Every stage change of a purchase: date, person, note. Files hang off it through `document`. */
export const purchaseEvent = pgTable(
  "purchase_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    purchaseId: uuid("purchase_id")
      .notNull()
      .references(() => purchase.id, { onDelete: "cascade" }),
    stage: text("stage").notNull(),
    /** the day it happened, as entered */
    happenedOn: date("happened_on").notNull(),
    note: text("note"),
    actorId: uuid("actor_id").references(() => user.id),
    actorName: text("actor_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("purchase_event_purchase_idx").on(t.purchaseId, t.createdAt)],
);

/** What a line of the purchase really cost, next to the estimate with the same key. Staff only. */
export const purchaseCost = pgTable(
  "purchase_cost",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    purchaseId: uuid("purchase_id")
      .notNull()
      .references(() => purchase.id, { onDelete: "cascade" }),
    /** the key of the estimate line it belongs to, or "other:<n>" */
    key: text("key").notNull(),
    label: text("label").notNull(),
    amount: money("amount").notNull(),
    currency: text("currency").notNull().default("USD"),
    note: text("note"),
    enteredBy: uuid("entered_by").references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("purchase_cost_key").on(t.purchaseId, t.key)],
);

export const DOCUMENT_OWNERS = ["purchase_event", "purchase", "payment", "damage_photo"] as const;

/** A stored file. The bytes live in private storage: this row is the only way to them. */
export const document = pgTable(
  "document",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerType: text("owner_type", { enum: DOCUMENT_OWNERS }).notNull(),
    ownerId: uuid("owner_id").notNull(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    sha256: text("sha256").notNull(),
    storageKey: text("storage_key").notNull().unique(),
    uploadedBy: uuid("uploaded_by").references(() => user.id),
    /** Stage files only: off unless the person uploading says the client may have the file */
    clientVisible: boolean("client_visible").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("document_owner_idx").on(t.ownerType, t.ownerId)],
);

/** One row per year, locked while a number is taken. A failed save rolls the row back, so there are no gaps. */
export const invoiceCounter = pgTable("invoice_counter", {
  year: integer("year").primaryKey(),
  last: integer("last").notNull().default(0),
});

export type CompanyDetails = { legalName: string; idNumber: string; address: string; bankDetails: string; vatStatus: string };

export const INVOICE_STATUSES = ["draft", "sent", "void"] as const;

/** Invoices are voided, never deleted: the number stays taken. */
export const invoice = pgTable(
  "invoice",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** for example 2027-0001 */
    number: text("number").notNull().unique(),
    year: integer("year").notNull(),
    seq: integer("seq").notNull(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => user.id),
    officeId: uuid("office_id").references(() => office.id),
    purchaseId: uuid("purchase_id").references(() => purchase.id),
    status: text("status", { enum: INVOICE_STATUSES }).notNull().default("draft"),
    language: text("language", { enum: ["en", "ka"] }).notNull().default("en"),
    currency: text("currency").notNull().default("USD"),
    issueDate: date("issue_date").notNull(),
    dueDate: date("due_date"),
    /** GEL for 1 USD on the issue date, saved on the invoice */
    exchangeRate: numeric("exchange_rate", { precision: 18, scale: 6 }),
    exchangeRateDay: date("exchange_rate_day"),
    /** the company's details as they were when the invoice was sent */
    seller: jsonb("seller").$type<CompanyDetails>(),
    buyer: jsonb("buyer").$type<{ name: string; company: string | null; email: string }>().notNull(),
    notes: text("notes"),
    total: money("total").notNull().default("0"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedBy: uuid("voided_by").references(() => user.id),
    voidReason: text("void_reason"),
    createdBy: uuid("created_by").references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("invoice_year_seq").on(t.year, t.seq), index("invoice_client_idx").on(t.clientId), index("invoice_office_idx").on(t.officeId, t.status)],
);

export const invoiceLine = pgTable(
  "invoice_line",
  {
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoice.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    description: text("description").notNull(),
    quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull().default("1"),
    unitPrice: money("unit_price").notNull(),
    /** quantity x unit price, rounded half up to two decimals */
    amount: numeric("amount", { precision: 18, scale: 2 }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.invoiceId, t.position] })],
);

export const payment = pgTable(
  "payment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoice.id),
    amount: numeric("amount", { precision: 18, scale: 2 }).notNull(),
    paidOn: date("paid_on").notNull(),
    method: text("method"),
    note: text("note"),
    recordedBy: uuid("recorded_by").references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("payment_invoice_idx").on(t.invoiceId)],
);
