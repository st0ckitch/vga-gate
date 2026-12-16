CREATE TABLE "bid_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bid_request_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_id" uuid,
	"actor_name" text,
	"from_status" text,
	"to_status" text NOT NULL,
	"note" text,
	"data" jsonb
);
--> statement-breakpoint
CREATE TABLE "bid_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lot_id" uuid NOT NULL,
	"requester_id" uuid NOT NULL,
	"client_id" uuid,
	"office_id" uuid,
	"max_amount" numeric(18, 4) NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"bid_type" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"note" text,
	"parent_id" uuid,
	"account_id" uuid,
	"bidder_id" uuid,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"auto_approved" boolean DEFAULT false NOT NULL,
	"limit_override_reason" text,
	"limit_override_by" uuid,
	"overdue_override_reason" text,
	"title_confirmed_by" uuid,
	"staff_note" text,
	"reject_reason" text,
	"placed_amount" numeric(18, 4),
	"placed_at" timestamp with time zone,
	"final_price" numeric(18, 4),
	"over_limit" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bid_request_id" uuid NOT NULL,
	"lot_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"requester_id" uuid NOT NULL,
	"client_id" uuid,
	"office_id" uuid,
	"amount" numeric(18, 4) NOT NULL,
	"auction_fees" numeric(18, 4),
	"currency" text DEFAULT 'USD' NOT NULL,
	"sale_date" date NOT NULL,
	"payment_deadline" date NOT NULL,
	"paid_at" timestamp with time zone,
	"paid_by" uuid,
	"stage" text DEFAULT 'won' NOT NULL,
	"container_number" text,
	"shipping_line" text,
	"tracking_link" text,
	"title_received_at" timestamp with time zone,
	"quote_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_bid_request_id_unique" UNIQUE("bid_request_id")
);
--> statement-breakpoint
ALTER TABLE "user_limit" ADD COLUMN "default_account_id" uuid;--> statement-breakpoint
ALTER TABLE "user_limit" ADD COLUMN "default_bidder_id" uuid;--> statement-breakpoint
ALTER TABLE "bid_event" ADD CONSTRAINT "bid_event_bid_request_id_bid_request_id_fk" FOREIGN KEY ("bid_request_id") REFERENCES "public"."bid_request"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_request" ADD CONSTRAINT "bid_request_lot_id_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."lot"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_request" ADD CONSTRAINT "bid_request_requester_id_user_id_fk" FOREIGN KEY ("requester_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_request" ADD CONSTRAINT "bid_request_client_id_user_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_request" ADD CONSTRAINT "bid_request_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_request" ADD CONSTRAINT "bid_request_account_id_auction_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."auction_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_request" ADD CONSTRAINT "bid_request_bidder_id_user_id_fk" FOREIGN KEY ("bidder_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_request" ADD CONSTRAINT "bid_request_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_request" ADD CONSTRAINT "bid_request_limit_override_by_user_id_fk" FOREIGN KEY ("limit_override_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_request" ADD CONSTRAINT "bid_request_title_confirmed_by_user_id_fk" FOREIGN KEY ("title_confirmed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_bid_request_id_bid_request_id_fk" FOREIGN KEY ("bid_request_id") REFERENCES "public"."bid_request"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_lot_id_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."lot"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_account_id_auction_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."auction_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_requester_id_user_id_fk" FOREIGN KEY ("requester_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_client_id_user_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_office_id_office_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."office"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_paid_by_user_id_fk" FOREIGN KEY ("paid_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bid_event_request_idx" ON "bid_event" USING btree ("bid_request_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "bid_request_one_live_per_lot" ON "bid_request" USING btree ("lot_id") WHERE status in ('approved', 'placed', 'awaiting_seller');--> statement-breakpoint
CREATE INDEX "bid_request_requester_idx" ON "bid_request" USING btree ("requester_id","status");--> statement-breakpoint
CREATE INDEX "bid_request_office_idx" ON "bid_request" USING btree ("office_id","status");--> statement-breakpoint
CREATE INDEX "bid_request_bidder_idx" ON "bid_request" USING btree ("bidder_id","status");--> statement-breakpoint
CREATE INDEX "bid_request_lot_idx" ON "bid_request" USING btree ("lot_id");--> statement-breakpoint
CREATE INDEX "purchase_account_idx" ON "purchase" USING btree ("account_id","paid_at");--> statement-breakpoint
CREATE INDEX "purchase_requester_idx" ON "purchase" USING btree ("requester_id","paid_at");--> statement-breakpoint
CREATE INDEX "purchase_client_idx" ON "purchase" USING btree ("client_id");