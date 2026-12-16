-- Rows of the file being imported, already checked and typed. Unlogged: it is scratch space.
CREATE UNLOGGED TABLE import_staging (
  batch_id uuid NOT NULL,
  row_no integer NOT NULL,
  auction text NOT NULL,
  lot_number text NOT NULL,
  item_id text, vin text, year integer, make text, model text, trim text, body_style text, color text,
  engine_cc integer, engine_text text, fuel text, drive text, transmission text, keys boolean, run_and_drive text,
  title_type text, title_state text, state text, yard_name text, odometer integer,
  primary_damage text, secondary_damage text,
  sale_at timestamptz, sale_time_text text, sale_time_zone text, sale_status text,
  high_bid numeric(18,4), buy_now numeric(18,4), est_retail numeric(18,4), currency text,
  seller text, seller_minimum numeric(18,4)
);
--> statement-breakpoint
CREATE INDEX import_staging_batch_idx ON import_staging (batch_id, lot_number, row_no);
