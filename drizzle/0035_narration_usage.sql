CREATE TABLE "narration_usage" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"chunk_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"voice_id" text NOT NULL,
	"duration_ms" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "narration_usage" ADD CONSTRAINT "narration_usage_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "narration_usage_key_uq" ON "narration_usage" USING btree ("user_id","chunk_id","provider_id","voice_id");--> statement-breakpoint
CREATE INDEX "narration_usage_user_created_idx" ON "narration_usage" USING btree ("user_id","created_at");