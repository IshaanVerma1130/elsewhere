ALTER TABLE "book_images" ALTER COLUMN "bytes" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "book_images" ADD COLUMN "storage_key" text;