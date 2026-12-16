import { bigserial, index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * Append-only. The runtime database role has INSERT and SELECT only,
 * and a trigger rejects UPDATE, DELETE and TRUNCATE for every role.
 */
export const actionLog = pgTable(
  "action_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    /** null for the system */
    actorId: uuid("actor_id"),
    actorName: text("actor_name"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    /** office the change belongs to, used to scope what a manager can read */
    officeId: uuid("office_id"),
    oldValues: jsonb("old_values"),
    newValues: jsonb("new_values"),
    note: text("note"),
    ip: text("ip"),
  },
  (t) => [index("action_log_at_idx").on(t.at), index("action_log_entity_idx").on(t.entityType, t.entityId)],
);

export const setting = pgTable("setting", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Every email the app sends. Without SMTP settings this is the only place it goes. */
export const outbox = pgTable("outbox", {
  id: uuid("id").primaryKey().defaultRandom(),
  toEmail: text("to_email").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
