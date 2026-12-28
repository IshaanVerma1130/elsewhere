ALTER TABLE "user_settings" ADD COLUMN "reading_margins" text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "reading_justify" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "reading_bold" boolean DEFAULT false NOT NULL;