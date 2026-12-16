DROP INDEX "lot_item_idx";--> statement-breakpoint
CREATE INDEX "lot_number_idx" ON "lot" USING btree ("lot_number");--> statement-breakpoint
CREATE INDEX "lot_item_idx" ON "lot" USING btree ("item_id");