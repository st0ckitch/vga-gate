import { boolean, date, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { office } from "./people";

export const AUCTIONS = ["copart_us", "iaai_us", "iaai_ca", "manheim", "other"] as const;
export type Auction = (typeof AUCTIONS)[number];
export const BID_TYPES = ["pre_bid", "live"] as const;

export const auctionAccount = pgTable("auction_account", {
  id: uuid("id").primaryKey().defaultRandom(),
  auction: text("auction", { enum: AUCTIONS }).notNull(),
  label: text("label").notNull(),
  /** AES-256-GCM, see src/lib/crypto.ts. Never logged */
  buyerNumberEnc: text("buyer_number_enc"),
  /** last two characters, for the masked display */
  buyerNumberHint: text("buyer_number_hint"),
  officeId: uuid("office_id")
    .notNull()
    .references(() => office.id),
  feeTier: text("fee_tier"),
  allowedStates: text("allowed_states").array(),
  licenceExpiry: date("licence_expiry"),
  paymentDeadlineDays: integer("payment_deadline_days"),
  freeStorageDays: integer("free_storage_days"),
  notes: text("notes"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const BIDDER_STATUSES = ["pending", "confirmed", "revoked"] as const;

export const authorisedBidder = pgTable(
  "authorised_bidder",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => auctionAccount.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id),
    /** date the auction approved this person */
    approvedOn: date("approved_on"),
    status: text("status", { enum: BIDDER_STATUSES }).notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("authorised_bidder_unique").on(t.accountId, t.userId)],
);
