DROP INDEX "refunds_pending_idx";--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "unit" text NOT NULL;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
CREATE INDEX "refunds_pending_idx" ON "refunds" USING btree ("next_attempt_at") WHERE "refunds"."status" = 'PENDING';