CREATE TABLE "foundation_metadata" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "foundation_metadata_key_nonempty" CHECK (length("foundation_metadata"."key") > 0)
);
