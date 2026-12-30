CREATE TABLE "restocks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"manager_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rush_hours" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"started_by" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"planned_orders" integer NOT NULL,
	"sent_orders" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "rush_hours_sent_within_plan" CHECK ("rush_hours"."sent_orders" >= 0 AND "rush_hours"."sent_orders" <= "rush_hours"."planned_orders")
);
--> statement-breakpoint
ALTER TABLE "stock_movements" ADD COLUMN "restock_id" uuid;--> statement-breakpoint
ALTER TABLE "restocks" ADD CONSTRAINT "restocks_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "restocks" ADD CONSTRAINT "restocks_manager_id_users_id_fk" FOREIGN KEY ("manager_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rush_hours" ADD CONSTRAINT "rush_hours_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rush_hours" ADD CONSTRAINT "rush_hours_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rush_hours_store_idx" ON "rush_hours" USING btree ("store_id","ends_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_restock_id_restocks_id_fk" FOREIGN KEY ("restock_id") REFERENCES "public"."restocks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hourly_demand_store_hour_idx" ON "hourly_demand" USING btree ("store_id","hour");--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_restock_has_delivery" CHECK (("stock_movements"."reason" = 'RESTOCK') = ("stock_movements"."restock_id" IS NOT NULL));