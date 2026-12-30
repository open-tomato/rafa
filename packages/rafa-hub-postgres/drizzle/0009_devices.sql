CREATE TABLE "devices" (
	"seq" bigint PRIMARY KEY NOT NULL,
	"device_id" text NOT NULL,
	"name" text NOT NULL,
	"first_seen_at" text NOT NULL,
	"origin_store" text,
	"origin_seq" bigint,
	CONSTRAINT "devices_by_name" UNIQUE NULLS NOT DISTINCT("device_id","name","origin_store")
);
--> statement-breakpoint
CREATE TABLE "store_devices" (
	"seq" bigint PRIMARY KEY NOT NULL,
	"store_id" text NOT NULL,
	"device_id" text NOT NULL,
	"first_seen_at" text NOT NULL,
	"origin_store" text,
	"origin_seq" bigint,
	CONSTRAINT "store_devices_by_device" UNIQUE NULLS NOT DISTINCT("store_id","device_id","origin_store")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "devices_by_origin" ON "devices" USING btree ("origin_store","origin_seq") WHERE "devices"."origin_store" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "store_devices_by_origin" ON "store_devices" USING btree ("origin_store","origin_seq") WHERE "store_devices"."origin_store" IS NOT NULL;