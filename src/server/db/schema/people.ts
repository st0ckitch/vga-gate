import { date, integer, jsonb, numeric, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";

export const ROLES = ["owner", "manager", "bidder", "accountant", "client", "partner"] as const;
export type Role = (typeof ROLES)[number];
export const STAFF_ROLES: readonly Role[] = ["owner", "manager", "bidder", "accountant"];

export const office = pgTable("office", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  timeZone: text("time_zone").notNull().default("Asia/Tbilisi"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const roleAssignment = pgTable(
  "role_assignment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role", { enum: ROLES }).notNull(),
    /** null only for the owner role, which covers every office */
    officeId: uuid("office_id").references(() => office.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("role_assignment_unique").on(t.userId, t.role, t.officeId).nullsNotDistinct()],
);

/**
 * One row per person. A null column means "not set", and a limit that is not set BLOCKS the action.
 * Money limits are in USD.
 */
export const userLimit = pgTable("user_limit", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  maxBidPerLot: numeric("max_bid_per_lot", { precision: 18, scale: 4 }),
  maxActiveBids: integer("max_active_bids"),
  maxUnpaidPurchases: integer("max_unpaid_purchases"),
  maxExposure: numeric("max_exposure", { precision: 18, scale: 4 }),
  allowedAuctions: text("allowed_auctions").array(),
  allowedStates: text("allowed_states").array(),
  bidTypes: text("bid_types").array(),
  autoApproveAmount: numeric("auto_approve_amount", { precision: 18, scale: 4 }).notNull().default("0"),
  validUntil: date("valid_until"),
  /** used by automatic approval. Without both, every request waits for a manager */
  defaultAccountId: uuid("default_account_id"),
  defaultBidderId: uuid("default_bidder_id"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type InvitedRole = { role: Role; officeId: string | null };

export const invitation = pgTable("invitation", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  roles: jsonb("roles").$type<InvitedRole[]>().notNull(),
  /** SHA-256 of the token. The token itself is only in the email */
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  /** set when a partner invited its own client */
  partnerId: uuid("partner_id"),
  invitedBy: uuid("invited_by")
    .notNull()
    .references(() => user.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const clientProfile = pgTable("client_profile", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  officeId: uuid("office_id")
    .notNull()
    .references(() => office.id),
  company: text("company"),
  phone: text("phone"),
  /** never sent to clients */
  staffNotes: text("staff_notes"),
  /** the one price list this client is quoted from (5.5) */
  priceListId: uuid("price_list_id"),
  /** set when the client belongs to a partner company (5.14) */
  partnerId: uuid("partner_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
