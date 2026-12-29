ALTER TABLE "order_items" ADD COLUMN "position" integer;--> statement-breakpoint
-- Cart order was not kept until now, so existing orders are numbered by name.
UPDATE "order_items" SET "position" = "numbered"."position"
FROM (
  SELECT "id", row_number() OVER (PARTITION BY "order_id" ORDER BY "name", "id") - 1 AS "position"
  FROM "order_items"
) AS "numbered"
WHERE "order_items"."id" = "numbered"."id";--> statement-breakpoint
ALTER TABLE "order_items" ALTER COLUMN "position" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_position_unique" UNIQUE("order_id","position");
