import { boolean, date, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { lot } from "./lots";
import { office } from "./people";

/** 5.10. One row per distinct set of photos: the same photos are never sent twice. */
export const damageReport = pgTable(
  "damage_report",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id),
    lotId: uuid("lot_id").references(() => lot.id),
    /** SHA-256 over the sorted SHA-256 of every photo */
    photosHash: text("photos_hash").notNull().unique(),
    photoCount: integer("photo_count").notNull(),
    model: text("model").notNull(),
    result: jsonb("result").$type<Record<string, unknown>>().notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6 }).notNull(),
    day: date("day").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("damage_report_day_idx").on(t.day), index("damage_report_user_idx").on(t.userId, t.createdAt)],
);

/**
 * One row per call to the model, written BEFORE the call with a reserved cost, so that parallel calls cannot
 * pass the daily cap together. Afterwards the row gets the real cost; a failed call keeps the reserve.
 */
export const damageCall = pgTable(
  "damage_call",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id),
    day: date("day").notNull(),
    costUsd: numeric("cost_usd", { precision: 12, scale: 6 }).notNull(),
    status: text("status", { enum: ["reserved", "done", "failed"] }).notNull().default("reserved"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("damage_call_day_idx").on(t.day), index("damage_call_user_idx").on(t.userId, t.day)],
);

export const NOTIFY_MODES = ["instant", "daily", "off"] as const;
export type NotifyMode = (typeof NOTIFY_MODES)[number];

/** 5.11. A row only when the person changed the default for that alert type. */
export const notificationSetting = pgTable(
  "notification_setting",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    mode: text("mode", { enum: NOTIFY_MODES }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.type] })],
);

/** One-time code a person sends to the Telegram bot to connect their chat. */
export const telegramLink = pgTable("telegram_link", {
  code: text("code").primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const API_SCOPES = ["users:read", "lots:read", "bids:read", "bids:write", "purchases:read", "invoices:read"] as const;
export type ApiScope = (typeof API_SCOPES)[number];

/** 5.12. Only the SHA-256 of a key is stored. A key acts as one user and can never do more than that user. */
export const apiKey = pgTable("api_key", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  /** first characters, to recognise the key in a list */
  prefix: text("prefix").notNull(),
  keyHash: text("key_hash").notNull().unique(),
  scopes: text("scopes").array().notNull(),
  actsAs: uuid("acts_as")
    .notNull()
    .references(() => user.id),
  createdBy: uuid("created_by").references(() => user.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

/** Requests per key per minute. */
export const apiRate = pgTable(
  "api_rate",
  {
    keyId: uuid("key_id")
      .notNull()
      .references(() => apiKey.id, { onDelete: "cascade" }),
    minute: timestamp("minute", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.keyId, t.minute] })],
);

export const WEBHOOK_EVENTS = ["bid.approved", "bid.won", "purchase.stage_changed", "invoice.paid"] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export const webhook = pgTable("webhook", {
  id: uuid("id").primaryKey().defaultRandom(),
  url: text("url").notNull(),
  /** signing secret, encrypted like buyer numbers. Shown once when the webhook is created */
  secretEnc: text("secret_enc").notNull(),
  events: text("events").array().notNull(),
  active: boolean("active").notNull().default(true),
  createdBy: uuid("created_by").references(() => user.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const webhookDelivery = pgTable(
  "webhook_delivery",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    webhookId: uuid("webhook_id")
      .notNull()
      .references(() => webhook.id, { onDelete: "cascade" }),
    event: text("event").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: text("status", { enum: ["pending", "delivered", "failed"] }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    lastStatus: integer("last_status"),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  },
  (t) => [index("webhook_delivery_due_idx").on(t.status, t.nextAttemptAt)],
);

/** 5.14. A partner company manages its own clients inside the caps the owner sets here. */
export const partner = pgTable(
  "partner",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull().unique(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => office.id),
    /** null = not set, and a cap that is not set blocks */
    maxClients: integer("max_clients"),
    maxBidPerLotCap: numeric("max_bid_per_lot_cap", { precision: 18, scale: 4 }),
    maxExposureCap: numeric("max_exposure_cap", { precision: 18, scale: 4 }),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
);

/** The people who act for a partner. A person belongs to one partner at most. */
export const partnerUser = pgTable(
  "partner_user",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    partnerId: uuid("partner_id")
      .notNull()
      .references(() => partner.id),
  },
  (t) => [unique("partner_user_unique").on(t.userId, t.partnerId)],
);
