CREATE TABLE "customs_profile" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"country" text NOT NULL,
	"name" text NOT NULL,
	"currency" text NOT NULL,
	"starts_on" date NOT NULL,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customs_profile_version" UNIQUE("country","starts_on")
);
--> statement-breakpoint
CREATE TABLE "customs_rule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"rule" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "exchange_rate" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"day" date NOT NULL,
	"base" text NOT NULL,
	"quote" text NOT NULL,
	"rate" numeric(18, 6) NOT NULL,
	"source" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exchange_rate_day" UNIQUE("day","base","quote","source")
);
--> statement-breakpoint
CREATE TABLE "extra_charge" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"code" text NOT NULL,
	"label" text NOT NULL,
	"mode" text NOT NULL,
	"cost" numeric(18, 4),
	"price" numeric(18, 4) NOT NULL,
	CONSTRAINT "extra_charge_code" UNIQUE("version_id","code")
);
--> statement-breakpoint
CREATE TABLE "fee_step" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"table_id" uuid NOT NULL,
	"from_amount" numeric(18, 4) NOT NULL,
	"to_amount" numeric(18, 4),
	"fixed_amount" numeric(18, 4),
	"percent" numeric(9, 4)
);
--> statement-breakpoint
CREATE TABLE "fee_table" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text DEFAULT 'fee' NOT NULL,
	"auction" text NOT NULL,
	"name" text NOT NULL,
	"fee_tier" text DEFAULT '' NOT NULL,
	"payment_method" text DEFAULT '' NOT NULL,
	"bid_type" text DEFAULT '' NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"starts_on" date NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_table_version" UNIQUE("kind","auction","name","fee_tier","payment_method","bid_type","starts_on")
);
--> statement-breakpoint
CREATE TABLE "price_list" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"partner_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_list_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "price_list_version" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"price_list_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"service_fee_fixed" numeric(18, 4),
	"service_fee_percent" numeric(9, 4),
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_list_version_start" UNIQUE("price_list_id","starts_on")
);
--> statement-breakpoint
CREATE TABLE "quote" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lot_id" uuid,
	"client_id" uuid,
	"created_by" uuid NOT NULL,
	"bid" numeric(18, 4) NOT NULL,
	"inputs" jsonb NOT NULL,
	"lines" jsonb NOT NULL,
	"total" numeric(18, 4) NOT NULL,
	"total_cost" numeric(18, 4),
	"incomplete" boolean NOT NULL,
	"warnings" jsonb NOT NULL,
	"price_list_version_id" uuid,
	"customs_profile_id" uuid,
	"fee_table_ids" jsonb NOT NULL,
	"exchange_rate" numeric(18, 6),
	"exchange_rate_day" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "route_price" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"leg" text NOT NULL,
	"from_state" text DEFAULT '' NOT NULL,
	"from_yard" text DEFAULT '' NOT NULL,
	"via_port" text NOT NULL,
	"to_port" text DEFAULT '' NOT NULL,
	"cost" numeric(18, 4),
	"price" numeric(18, 4) NOT NULL,
	"days" integer
);
--> statement-breakpoint
CREATE TABLE "title_rule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"state" text NOT NULL,
	"title_type" text NOT NULL,
	"exportable" text NOT NULL,
	"extra_cost" numeric(18, 4),
	"extra_days" integer,
	"note" text,
	"starts_on" date NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "title_rule_version" UNIQUE("state","title_type","starts_on")
);
--> statement-breakpoint
ALTER TABLE "client_profile" ADD COLUMN "price_list_id" uuid;--> statement-breakpoint
ALTER TABLE "client_profile" ADD COLUMN "partner_id" uuid;--> statement-breakpoint
ALTER TABLE "customs_profile" ADD CONSTRAINT "customs_profile_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customs_profile" ADD CONSTRAINT "customs_profile_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customs_rule" ADD CONSTRAINT "customs_rule_profile_id_customs_profile_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."customs_profile"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_rate" ADD CONSTRAINT "exchange_rate_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extra_charge" ADD CONSTRAINT "extra_charge_version_id_price_list_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."price_list_version"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_step" ADD CONSTRAINT "fee_step_table_id_fee_table_id_fk" FOREIGN KEY ("table_id") REFERENCES "public"."fee_table"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_table" ADD CONSTRAINT "fee_table_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_list_version" ADD CONSTRAINT "price_list_version_price_list_id_price_list_id_fk" FOREIGN KEY ("price_list_id") REFERENCES "public"."price_list"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_list_version" ADD CONSTRAINT "price_list_version_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_lot_id_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."lot"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_client_id_client_profile_user_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."client_profile"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_price_list_version_id_price_list_version_id_fk" FOREIGN KEY ("price_list_version_id") REFERENCES "public"."price_list_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote" ADD CONSTRAINT "quote_customs_profile_id_customs_profile_id_fk" FOREIGN KEY ("customs_profile_id") REFERENCES "public"."customs_profile"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route_price" ADD CONSTRAINT "route_price_version_id_price_list_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."price_list_version"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_rule" ADD CONSTRAINT "title_rule_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customs_rule_profile_idx" ON "customs_rule" USING btree ("profile_id","position");--> statement-breakpoint
CREATE INDEX "fee_step_table_idx" ON "fee_step" USING btree ("table_id");--> statement-breakpoint
CREATE INDEX "quote_lot_idx" ON "quote" USING btree ("lot_id");--> statement-breakpoint
CREATE INDEX "quote_client_idx" ON "quote" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "route_price_version_idx" ON "route_price" USING btree ("version_id","leg","from_state");