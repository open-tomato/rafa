CREATE TABLE "hub_index_builds" (
	"name" text PRIMARY KEY NOT NULL,
	"build_schema" text NOT NULL,
	"made_at" text NOT NULL,
	"rows" integer NOT NULL,
	"marks" text NOT NULL,
	"embedding_model" text,
	"embedding_hash" text,
	"embedding_dimension" integer,
	"embedding_precision" text,
	"collapse_version" integer NOT NULL,
	"specs_digest" text NOT NULL,
	CONSTRAINT "hub_index_builds_one_schema" UNIQUE("build_schema"),
	CONSTRAINT "hub_index_builds_name" CHECK ("hub_index_builds"."name" <> ''),
	CONSTRAINT "hub_index_builds_schema" CHECK ("hub_index_builds"."build_schema" LIKE 'index\_%'),
	CONSTRAINT "hub_index_builds_rows" CHECK ("hub_index_builds"."rows" >= 0),
	CONSTRAINT "hub_index_builds_marks" CHECK (jsonb_typeof("hub_index_builds"."marks"::jsonb) = 'object'),
	CONSTRAINT "hub_index_builds_dimension" CHECK ("hub_index_builds"."embedding_dimension" > 0),
	CONSTRAINT "hub_index_builds_precision" CHECK ("hub_index_builds"."embedding_precision" IN ('half', 'full')),
	CONSTRAINT "hub_index_builds_embedding" CHECK (num_nulls(
      "hub_index_builds"."embedding_model",
      "hub_index_builds"."embedding_hash",
      "hub_index_builds"."embedding_dimension",
      "hub_index_builds"."embedding_precision"
    ) IN (0, 4)),
	CONSTRAINT "hub_index_builds_collapse" CHECK ("hub_index_builds"."collapse_version" > 0),
	CONSTRAINT "hub_index_builds_specs" CHECK ("hub_index_builds"."specs_digest" <> '')
);
