import { sql } from "drizzle-orm";
import { boolean, date, index, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { auctionAccount } from "./accounts";
import { user } from "./auth";
import { lot } from "./lots";
import { office } from "./people";

const money = (name: string) => numeric(name, { precision: 18, scale: 4 });

export const BID_STATUSES = ["draft", "requested", "approved", "rejected", "cancelled", "expired", "placed", "awaiting_seller", "won", "lost"] as const;
export type BidStatus = (typeof BID_STATUSES)[number];
/** "Active": these count towards limits, and only one of them may exist per lot. */
export const LIVE_STATUSES = ["approved", "placed", "awaiting_seller"] as const satisfies readonly BidStatus[];

export const bidRequest = pgTable(
  "bid_request",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    lotId: uuid("lot_id")
      .notNull()
      .references(() => lot.id),
    requesterId: uuid("requester_id")
      .notNull()
      .references(() => user.id),
    /** the client the car is for, if any */
    clientId: uuid("client_id").references(() => user.id),
    /** decides which managers see and approve it. null = owner's own request */
    officeId: uuid("office_id").references(() => office.id),
    maxAmount: money("max_amount").notNull(),
    currency: text("currency").notNull().default("USD"),
    bidType: text("bid_type", { enum: ["pre_bid", "live"] }).notNull(),
    status: text("status", { enum: BID_STATUSES }).notNull().default("draft"),
    note: text("note"),
    /** the earlier request this one raises */
    parentId: uuid("parent_id"),
    // ---- approval ----
    accountId: uuid("account_id").references(() => auctionAccount.id),
    /** an authorised bidder of that account. Nobody can override this rule */
    bidderId: uuid("bidder_id").references(() => user.id),
    approvedBy: uuid("approved_by").references(() => user.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    autoApproved: boolean("auto_approved").notNull().default(false),
    /** written reason when a manager overrode a limit */
    limitOverrideReason: text("limit_override_reason"),
    limitOverrideBy: uuid("limit_override_by").references(() => user.id),
    /** written reason when the owner approved on an account with an overdue payment */
    overdueOverrideReason: text("overdue_override_reason"),
    titleConfirmedBy: uuid("title_confirmed_by").references(() => user.id),
    staffNote: text("staff_note"),
    rejectReason: text("reject_reason"),
    // ---- what really happened at the auction ----
    placedAmount: money("placed_amount"),
    placedAt: timestamp("placed_at", { withTimezone: true }),
    finalPrice: money("final_price"),
    /** placed amount or final price above the approved maximum: shown in red */
    overLimit: boolean("over_limit").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // One lot, one live bid: the company never bids against itself.
    uniqueIndex("bid_request_one_live_per_lot").on(t.lotId).where(sql`status in ('approved', 'placed', 'awaiting_seller')`),
    index("bid_request_requester_idx").on(t.requesterId, t.status),
    index("bid_request_office_idx").on(t.officeId, t.status),
    index("bid_request_bidder_idx").on(t.bidderId, t.status),
    index("bid_request_lot_idx").on(t.lotId),
  ],
);

export const bidEvent = pgTable(
  "bid_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bidRequestId: uuid("bid_request_id")
      .notNull()
      .references(() => bidRequest.id, { onDelete: "cascade" }),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    /** null = the system */
    actorId: uuid("actor_id"),
    actorName: text("actor_name"),
    fromStatus: text("from_status"),
    toStatus: text("to_status").notNull(),
    note: text("note"),
    data: jsonb("data").$type<Record<string, unknown>>(),
  },
  (t) => [index("bid_event_request_idx").on(t.bidRequestId, t.at)],
);

export const PURCHASE_STAGES = ["won", "paid_to_auction", "picked_up", "at_warehouse", "loaded", "at_sea", "arrived", "customs_cleared", "delivered"] as const;
export type PurchaseStage = (typeof PURCHASE_STAGES)[number];

export const purchase = pgTable(
  "purchase",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bidRequestId: uuid("bid_request_id")
      .notNull()
      .unique()
      .references(() => bidRequest.id),
    lotId: uuid("lot_id")
      .notNull()
      .references(() => lot.id),
    accountId: uuid("account_id")
      .notNull()
      .references(() => auctionAccount.id),
    /** whose limits it counts against */
    requesterId: uuid("requester_id")
      .notNull()
      .references(() => user.id),
    clientId: uuid("client_id").references(() => user.id),
    officeId: uuid("office_id").references(() => office.id),
    /** final price at the auction */
    amount: money("amount").notNull(),
    /** auction fees worked out from the fee tables when the car was won. null = not set */
    auctionFees: money("auction_fees"),
    currency: text("currency").notNull().default("USD"),
    saleDate: date("sale_date").notNull(),
    paymentDeadline: date("payment_deadline").notNull(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    paidBy: uuid("paid_by").references(() => user.id),
    stage: text("stage", { enum: PURCHASE_STAGES }).notNull().default("won"),
    containerNumber: text("container_number"),
    shippingLine: text("shipping_line"),
    trackingLink: text("tracking_link"),
    titleReceivedAt: timestamp("title_received_at", { withTimezone: true }),
    /** the estimate the purchase is compared with */
    quoteId: uuid("quote_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("purchase_account_idx").on(t.accountId, t.paidAt), index("purchase_requester_idx").on(t.requesterId, t.paidAt), index("purchase_client_idx").on(t.clientId)],
);
