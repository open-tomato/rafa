CREATE TABLE "calibrations" (
	"seq" bigint PRIMARY KEY NOT NULL,
	"id" text NOT NULL,
	"method" text NOT NULL,
	"method_version" bigint NOT NULL,
	"fact_kind" text NOT NULL,
	"regime" text NOT NULL,
	"epoch_from" text NOT NULL,
	"epoch_to" text NOT NULL,
	"measured_at" text NOT NULL,
	"true_positives" bigint NOT NULL,
	"false_positives" bigint NOT NULL,
	"false_negatives" bigint NOT NULL,
	"sample_size" bigint NOT NULL,
	"precision" double precision,
	"recall" double precision,
	"worst_mismatches" text NOT NULL,
	"origin_store" text,
	"origin_seq" bigint
);
--> statement-breakpoint
CREATE UNIQUE INDEX "calibrations_by_origin" ON "calibrations" USING btree ("origin_store","origin_seq") WHERE "calibrations"."origin_store" IS NOT NULL;