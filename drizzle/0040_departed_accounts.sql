CREATE TABLE "departed_account" (
	"identity_hash" text PRIMARY KEY NOT NULL,
	"window_start" timestamp NOT NULL,
	"used_ms" bigint NOT NULL,
	"deleted_at" timestamp DEFAULT now() NOT NULL
);
