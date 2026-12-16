import { boolean, date, index, integer, jsonb, numeric, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import type { CustomsRule } from "../../costs/customs";
import type { Step } from "../../costs/fees";
import { user } from "./auth";
import { lot } from "./lots";
import { clientProfile } from "./people";

const money = (name: string) => numeric(name, { precision: 18, scale: 4 });

/**
 * A step table the owner copies from the auction's member fee page. kind "fee" is a charge
 * (several tables can apply to one bid: buyer fee, gate fee ...). kind "bid_step" holds the auction's bid increments.
 * A new version is a new row with a later start date. Rows are never edited.
 */
export const feeTable = pgTable(
  "fee_table",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind", { enum: ["fee", "bid_step"] }).notNull().default("fee"),
    auction: text("auction").notNull(),
    /** what the charge is called, for example "Buyer fee" */
    name: text("name").notNull(),
    /** empty string = every tier */
    feeTier: text("fee_tier").notNull().default(""),
    /** empty string = every payment method */
    paymentMethod: text("payment_method").notNull().default(""),
    /** pre_bid, live, or empty for both */
    bidType: text("bid_type").notNull().default(""),
    currency: text("currency").notNull().default("USD"),
    startsOn: date("starts_on").notNull(),
    createdBy: uuid("created_by").references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("fee_table_version").on(t.kind, t.auction, t.name, t.feeTier, t.paymentMethod, t.bidType, t.startsOn)],
);

export const feeStep = pgTable(
  "fee_step",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tableId: uuid("table_id")
      .notNull()
      .references(() => feeTable.id, { onDelete: "cascade" }),
    fromAmount: money("from_amount").notNull(),
    /** null = and above */
    toAmount: money("to_amount"),
    fixedAmount: money("fixed_amount"),
    percent: numeric("percent", { precision: 9, scale: 4 }),
  },
  (t) => [index("fee_step_table_idx").on(t.tableId)],
);
export type FeeStepRow = typeof feeStep.$inferSelect;
export const stepOf = (r: Pick<FeeStepRow, "fromAmount" | "toAmount" | "fixedAmount" | "percent">): Step => ({ from: r.fromAmount, to: r.toAmount, fixed: r.fixedAmount, percent: r.percent });

export const priceList = pgTable("price_list", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  currency: text("currency").notNull().default("USD"),
  /** set for a partner's own list (5.14) */
  partnerId: uuid("partner_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const priceListVersion = pgTable(
  "price_list_version",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    priceListId: uuid("price_list_id")
      .notNull()
      .references(() => priceList.id),
    startsOn: date("starts_on").notNull(),
    /** service fee: fixed part and percentage of the bid. null = not set */
    serviceFeeFixed: money("service_fee_fixed"),
    serviceFeePercent: numeric("service_fee_percent", { precision: 9, scale: 4 }),
    note: text("note"),
    createdBy: uuid("created_by").references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("price_list_version_start").on(t.priceListId, t.startsOn)],
);

/** leg "us": yard or state to a US port or warehouse. leg "sea": that port to the destination port. */
export const routePrice = pgTable(
  "route_price",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    versionId: uuid("version_id")
      .notNull()
      .references(() => priceListVersion.id, { onDelete: "cascade" }),
    leg: text("leg", { enum: ["us", "sea"] }).notNull(),
    /** us: state code. sea: empty */
    fromState: text("from_state").notNull().default(""),
    /** us: yard name, or empty for "every yard in the state" */
    fromYard: text("from_yard").notNull().default(""),
    /** us: the US port or warehouse. sea: the US port */
    viaPort: text("via_port").notNull(),
    /** sea: destination port, for example Poti */
    toPort: text("to_port").notNull().default(""),
    /** what we pay. Staff only */
    cost: money("cost"),
    /** what the client pays */
    price: money("price").notNull(),
    days: integer("days"),
  },
  (t) => [index("route_price_version_idx").on(t.versionId, t.leg, t.fromState)],
);

export const EXTRA_MODES = ["always", "hybrid_electric", "optional"] as const;
export const extraCharge = pgTable(
  "extra_charge",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    versionId: uuid("version_id")
      .notNull()
      .references(() => priceListVersion.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    label: text("label").notNull(),
    /** always: every car. hybrid_electric: hybrid and electric cargo. optional: ticked in the calculator */
    mode: text("mode", { enum: EXTRA_MODES }).notNull(),
    cost: money("cost"),
    price: money("price").notNull(),
  },
  (t) => [unique("extra_charge_code").on(t.versionId, t.code)],
);

export const customsProfile = pgTable(
  "customs_profile",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    country: text("country").notNull(),
    name: text("name").notNull(),
    currency: text("currency").notNull(),
    startsOn: date("starts_on").notNull(),
    /** null = UNCONFIRMED. Shown with that label until the owner confirms */
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    confirmedBy: uuid("confirmed_by").references(() => user.id),
    createdBy: uuid("created_by").references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("customs_profile_version").on(t.country, t.startsOn)],
);

export const customsRule = pgTable(
  "customs_rule",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => customsProfile.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    rule: jsonb("rule").$type<CustomsRule>().notNull(),
  },
  (t) => [index("customs_rule_profile_idx").on(t.profileId, t.position)],
);

export const EXPORTABLE = ["yes", "no", "ask"] as const;
export const titleRule = pgTable(
  "title_rule",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    state: text("state").notNull(),
    /** upper case, single spaces */
    titleType: text("title_type").notNull(),
    exportable: text("exportable", { enum: EXPORTABLE }).notNull(),
    extraCost: money("extra_cost"),
    extraDays: integer("extra_days"),
    note: text("note"),
    startsOn: date("starts_on").notNull(),
    createdBy: uuid("created_by").references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("title_rule_version").on(t.state, t.titleType, t.startsOn)],
);

export const exchangeRate = pgTable(
  "exchange_rate",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    day: date("day").notNull(),
    base: text("base").notNull(),
    quote: text("quote").notNull(),
    /** units of `quote` for one unit of `base` */
    rate: numeric("rate", { precision: 18, scale: 6 }).notNull(),
    /** nbg = National Bank of Georgia official rate. manual wins over nbg for the same day */
    source: text("source", { enum: ["nbg", "manual"] }).notNull(),
    createdBy: uuid("created_by").references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("exchange_rate_day").on(t.day, t.base, t.quote, t.source)],
);

/** One line of a cost breakdown, as stored. Amounts are text so nothing is lost. */
export type StoredLine = {
  key: string;
  label: string;
  /** null = not set */
  amount: string | null;
  currency: string;
  /** what we pay. Never sent to a client */
  cost: string | null;
  /** which table version produced the line */
  source: string | null;
  detail?: string;
};

/** A quote is a frozen copy: later price changes do not touch it. */
export const quote = pgTable(
  "quote",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    lotId: uuid("lot_id").references(() => lot.id),
    clientId: uuid("client_id").references(() => clientProfile.userId),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => user.id),
    bid: money("bid").notNull(),
    inputs: jsonb("inputs").$type<Record<string, string | number | boolean | null | string[]>>().notNull(),
    lines: jsonb("lines").$type<StoredLine[]>().notNull(),
    /** in USD */
    total: money("total").notNull(),
    totalCost: money("total_cost"),
    incomplete: boolean("incomplete").notNull(),
    warnings: jsonb("warnings").$type<string[]>().notNull(),
    // the versions it was made with
    priceListVersionId: uuid("price_list_version_id").references(() => priceListVersion.id),
    customsProfileId: uuid("customs_profile_id").references(() => customsProfile.id),
    feeTableIds: jsonb("fee_table_ids").$type<string[]>().notNull(),
    exchangeRate: numeric("exchange_rate", { precision: 18, scale: 6 }),
    exchangeRateDay: date("exchange_rate_day"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("quote_lot_idx").on(t.lotId), index("quote_client_idx").on(t.clientId)],
);
