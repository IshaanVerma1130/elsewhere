CREATE TABLE "storage_reservations" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"book_id" text NOT NULL,
	"kind" text NOT NULL,
	"bytes" bigint NOT NULL,
	"device_id" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "storage_reservations_book_id_unique" UNIQUE("book_id")
);
--> statement-breakpoint
ALTER TABLE "audio_renditions" ADD COLUMN "size_bytes" integer;--> statement-breakpoint
ALTER TABLE "audio_renditions" ADD COLUMN "reservation_id" text;--> statement-breakpoint
ALTER TABLE "books" ADD COLUMN "audio_home" text;--> statement-breakpoint
ALTER TABLE "books" ADD COLUMN "audio_device_id" text;--> statement-breakpoint
ALTER TABLE "books" ADD COLUMN "audio_device_label" text;--> statement-breakpoint
ALTER TABLE "storage_reservations" ADD CONSTRAINT "storage_reservations_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "storage_reservations" ADD CONSTRAINT "storage_reservations_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audio_renditions" ADD CONSTRAINT "audio_renditions_reservation_id_storage_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."storage_reservations"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
UPDATE books SET audio_home = 'device'
WHERE audio_home IS NULL
  AND EXISTS (SELECT 1 FROM chunks c JOIN audio_renditions r ON r.chunk_id = c.id WHERE c.book_id = books.id);