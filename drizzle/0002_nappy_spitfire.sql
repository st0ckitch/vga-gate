CREATE TABLE "import_batch" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"file_name" text NOT NULL,
	"sha256" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"stored_path" text,
	"delimiter" text DEFAULT ',' NOT NULL,
	"header" jsonb NOT NULL,
	"sample_rows" jsonb NOT NULL,
	"mapping" jsonb,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"rows_total" integer,
	"rows_bad" integer,
	"lots_new" integer,
	"lots_updated" integer,
	"lots_delisted" integer,
	"snapshots" integer,
	"duration_ms" integer,
	"error" text,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "import_error" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "import_error_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"batch_id" uuid NOT NULL,
	"row_no" integer NOT NULL,
	"reason" text NOT NULL,
	"raw" jsonb
);
--> statement-breakpoint
CREATE TABLE "import_mapping" (
	"header_hash" text PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"mapping" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"auction" text NOT NULL,
	"lot_number" text NOT NULL,
	"item_id" text,
	"link" text,
	"vin" text,
	"year" integer,
	"make" text,
	"model" text,
	"trim" text,
	"body_style" text,
	"color" text,
	"engine_cc" integer,
	"engine_text" text,
	"fuel" text,
	"drive" text,
	"transmission" text,
	"steering" text,
	"keys" boolean,
	"run_and_drive" text,
	"title_type" text,
	"title_state" text,
	"state" text,
	"yard_id" uuid,
	"yard_name" text,
	"odometer" integer,
	"primary_damage" text,
	"secondary_damage" text,
	"sale_at" timestamp with time zone,
	"sale_time_text" text,
	"sale_time_zone" text,
	"sale_status" text,
	"high_bid" numeric(18, 4),
	"buy_now" numeric(18, 4),
	"est_retail" numeric(18, 4),
	"currency" text DEFAULT 'USD' NOT NULL,
	"seller" text,
	"seller_minimum" numeric(18, 4),
	"notes" text,
	"source" text NOT NULL,
	"listed" boolean DEFAULT true NOT NULL,
	"delisted_at" timestamp with time zone,
	"first_batch_id" uuid,
	"last_batch_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lot_auction_number" UNIQUE("auction","lot_number")
);
--> statement-breakpoint
CREATE TABLE "lot_snapshot" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "lot_snapshot_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"lot_id" uuid NOT NULL,
	"batch_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"sale_at" timestamp with time zone,
	"high_bid" numeric(18, 4),
	"buy_now" numeric(18, 4),
	"sale_status" text
);
--> statement-breakpoint
CREATE TABLE "notification" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"data" jsonb NOT NULL,
	"link" text,
	"dedupe_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"digest_at" timestamp with time zone,
	CONSTRAINT "notification_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
CREATE TABLE "saved_search" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"filters" jsonb NOT NULL,
	"alert" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vin_decode" (
	"vin" text NOT NULL,
	"model_year" integer DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"data" jsonb,
	"attempts" integer DEFAULT 1 NOT NULL,
	"next_retry_at" timestamp with time zone,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vin_decode_vin_model_year_pk" PRIMARY KEY("vin","model_year")
);
--> statement-breakpoint
CREATE TABLE "watch" (
	"user_id" uuid NOT NULL,
	"lot_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reminded_24_for" timestamp with time zone,
	"reminded_2_for" timestamp with time zone,
	CONSTRAINT "watch_user_id_lot_id_pk" PRIMARY KEY("user_id","lot_id")
);
--> statement-breakpoint
CREATE TABLE "yard" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"auction" text NOT NULL,
	"name" text NOT NULL,
	"state" text,
	"time_zone" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "yard_unique" UNIQUE("auction","name")
);
--> statement-breakpoint
ALTER TABLE "import_batch" ADD CONSTRAINT "import_batch_uploaded_by_user_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_error" ADD CONSTRAINT "import_error_batch_id_import_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."import_batch"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lot" ADD CONSTRAINT "lot_yard_id_yard_id_fk" FOREIGN KEY ("yard_id") REFERENCES "public"."yard"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lot_snapshot" ADD CONSTRAINT "lot_snapshot_lot_id_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."lot"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_search" ADD CONSTRAINT "saved_search_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watch" ADD CONSTRAINT "watch_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watch" ADD CONSTRAINT "watch_lot_id_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."lot"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "import_batch_sha_idx" ON "import_batch" USING btree ("sha256");--> statement-breakpoint
CREATE INDEX "import_batch_created_idx" ON "import_batch" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "import_error_batch_idx" ON "import_error" USING btree ("batch_id","row_no");--> statement-breakpoint
CREATE INDEX "lot_vin_idx" ON "lot" USING btree ("vin");--> statement-breakpoint
CREATE INDEX "lot_sale_idx" ON "lot" USING btree ("sale_at","id");--> statement-breakpoint
CREATE INDEX "lot_make_model_year_idx" ON "lot" USING btree ("make","model","year");--> statement-breakpoint
CREATE INDEX "lot_state_idx" ON "lot" USING btree ("state","sale_at");--> statement-breakpoint
CREATE INDEX "lot_item_idx" ON "lot" USING btree ("auction","item_id");--> statement-breakpoint
CREATE INDEX "lot_first_batch_idx" ON "lot" USING btree ("first_batch_id");--> statement-breakpoint
CREATE INDEX "lot_last_batch_idx" ON "lot" USING btree ("auction","last_batch_id") WHERE listed;--> statement-breakpoint
CREATE INDEX "lot_snapshot_lot_idx" ON "lot_snapshot" USING btree ("lot_id","at");--> statement-breakpoint
CREATE INDEX "notification_user_idx" ON "notification" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "watch_lot_idx" ON "watch" USING btree ("lot_id");