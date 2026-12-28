ALTER TABLE "books" ADD COLUMN "content_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX "books_user_content_hash_uq" ON "books" USING btree ("user_id","content_hash");