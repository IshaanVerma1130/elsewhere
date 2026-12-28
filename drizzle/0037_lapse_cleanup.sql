ALTER TABLE "subscriptions" ADD COLUMN "warned_0_at" timestamp;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "warned_7_at" timestamp;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "warned_13_at" timestamp;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "cleaned_at" timestamp;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "cleanup_summary" jsonb;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "cleanup_seen_at" timestamp;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "renewal_reminded_for" timestamp;