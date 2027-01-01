CREATE TABLE "consultations" (
	"seq" bigint PRIMARY KEY NOT NULL,
	"reader" text NOT NULL,
	"session_id" text NOT NULL,
	"task_line" text,
	"asked_at" text NOT NULL,
	"question_hash" text NOT NULL,
	"scope" text NOT NULL,
	"mode_asked" text NOT NULL,
	"mode_answered" text,
	"build" text,
	"degraded" text,
	"hits" text NOT NULL,
	"withheld" bigint NOT NULL,
	"flagged" bigint NOT NULL,
	"outcome" text NOT NULL,
	"refusal" text,
	"origin_store" text,
	"origin_seq" bigint,
	CONSTRAINT "consultations_by_question" UNIQUE NULLS NOT DISTINCT("reader","session_id","asked_at","question_hash","origin_store")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "consultations_by_origin" ON "consultations" USING btree ("origin_store","origin_seq") WHERE "consultations"."origin_store" IS NOT NULL;