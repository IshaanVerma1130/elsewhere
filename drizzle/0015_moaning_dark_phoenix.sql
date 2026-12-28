ALTER TABLE "user_settings" ADD COLUMN "reading_size" text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "reading_face" text DEFAULT 'literata' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "reading_leading" text DEFAULT 'standard' NOT NULL;