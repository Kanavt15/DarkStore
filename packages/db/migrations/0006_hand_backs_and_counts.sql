CREATE TABLE "put_backs" (
	"order_id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp with time zone,
	"done_by" uuid,
	CONSTRAINT "put_backs_done_by_someone" CHECK (("put_backs"."done_at" IS NULL) = ("put_backs"."done_by" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "stock_counts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"manager_id" uuid NOT NULL,
	"counted" integer NOT NULL,
	"short_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_counts_not_negative" CHECK ("stock_counts"."counted" >= 0 AND "stock_counts"."short_by" >= 0)
);
--> statement-breakpoint
ALTER TABLE "inventory" ADD COLUMN "recount_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pick_batches" ADD COLUMN "order_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
-- Bags were numbered by the age of the orders on the trip.
UPDATE "pick_batches" SET "order_ids" = "trip"."order_ids"
FROM (
	SELECT "batch_id", array_agg("id" ORDER BY "paid_at", "id") AS "order_ids"
	FROM "orders" WHERE "batch_id" IS NOT NULL GROUP BY "batch_id"
) AS "trip"
WHERE "trip"."batch_id" = "pick_batches"."id";--> statement-breakpoint
ALTER TABLE "pick_batches" ADD COLUMN "replanned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pick_batches" ADD COLUMN "replanned_from" jsonb;--> statement-breakpoint
ALTER TABLE "put_backs" ADD CONSTRAINT "put_backs_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "put_backs" ADD CONSTRAINT "put_backs_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "put_backs" ADD CONSTRAINT "put_backs_done_by_users_id_fk" FOREIGN KEY ("done_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_manager_id_users_id_fk" FOREIGN KEY ("manager_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_inventory_fk" FOREIGN KEY ("store_id","product_id") REFERENCES "public"."inventory"("store_id","product_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "put_backs_open_idx" ON "put_backs" USING btree ("store_id","created_at") WHERE "put_backs"."done_at" IS NULL;--> statement-breakpoint
CREATE INDEX "stock_counts_product_idx" ON "stock_counts" USING btree ("store_id","product_id","created_at");