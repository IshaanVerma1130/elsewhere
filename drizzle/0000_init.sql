CREATE TABLE "audio_renditions" (
	"id" text PRIMARY KEY NOT NULL,
	"chunk_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"voice_id" text NOT NULL,
	"storage_key" text,
	"size_bytes" integer,
	"reservation_id" text,
	"duration_ms" integer NOT NULL,
	"word_timings" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "renditions_chunk_provider_voice_uq" UNIQUE("chunk_id","provider_id","voice_id")
);
--> statement-breakpoint
CREATE TABLE "book_images" (
	"id" text PRIMARY KEY NOT NULL,
	"book_id" text NOT NULL,
	"href" text NOT NULL,
	"media_type" text NOT NULL,
	"storage_key" text,
	"byte_length" integer NOT NULL,
	"is_cover" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "book_images_book_href_uq" UNIQUE("book_id","href")
);
--> statement-breakpoint
CREATE TABLE "bookmarks" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"book_id" text NOT NULL,
	"chunk_id" text NOT NULL,
	"start" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "books" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"title" text NOT NULL,
	"author" text,
	"source_filename" text NOT NULL,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"tts_provider_id" text,
	"voice_id" text,
	"job_id" text,
	"error_message" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"finished_at" timestamp,
	"audio_home" text,
	"audio_device_id" text,
	"audio_device_label" text,
	"gutenberg_id" integer,
	"content_hash" text,
	"cloth" text,
	"css" text,
	"format" text,
	"notice" text
);
--> statement-breakpoint
CREATE TABLE "chapters" (
	"id" text PRIMARY KEY NOT NULL,
	"book_id" text NOT NULL,
	"index" integer NOT NULL,
	"title" text NOT NULL,
	"char_start" integer NOT NULL,
	"char_end" integer NOT NULL,
	"depth" integer DEFAULT 0 NOT NULL,
	"blocks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"matter" text DEFAULT 'body' NOT NULL,
	"html" text,
	CONSTRAINT "chapters_book_index_uq" UNIQUE("book_id","index")
);
--> statement-breakpoint
CREATE TABLE "chunks" (
	"id" text PRIMARY KEY NOT NULL,
	"book_id" text NOT NULL,
	"chapter_id" text NOT NULL,
	"index" integer NOT NULL,
	"raw_text" text NOT NULL,
	"normalized_text" text,
	"normalizer_id" text,
	"word_count" integer NOT NULL,
	"char_start" integer NOT NULL,
	"char_end" integer NOT NULL,
	"sentence_offsets" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"narrated" boolean DEFAULT true NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error_message" text,
	CONSTRAINT "chunks_book_index_uq" UNIQUE("book_id","index")
);
--> statement-breakpoint
CREATE TABLE "highlights" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"book_id" text NOT NULL,
	"chunk_id" text NOT NULL,
	"start" integer NOT NULL,
	"end" integer NOT NULL,
	"colour" text DEFAULT 'yellow' NOT NULL,
	"style" text DEFAULT 'highlight' NOT NULL,
	"note" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "playback_positions" (
	"user_id" text NOT NULL,
	"book_id" text NOT NULL,
	"chunk_index" integer DEFAULT 0 NOT NULL,
	"offset_ms" integer DEFAULT 0 NOT NULL,
	"char_offset" integer,
	"chapter_title" text,
	"remaining_ms" integer,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "playback_positions_user_id_book_id_pk" PRIMARY KEY("user_id","book_id")
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"key" text NOT NULL,
	"bucket" bigint NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp NOT NULL,
	CONSTRAINT "rate_limits_key_bucket_pk" PRIMARY KEY("key","bucket")
);
--> statement-breakpoint
CREATE TABLE "session" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"expires" timestamp NOT NULL
);
--> statement-breakpoint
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
CREATE TABLE "user_settings" (
	"user_id" text PRIMARY KEY NOT NULL,
	"default_voice" text,
	"default_speed" text DEFAULT '1.0',
	"default_provider" text,
	"reading_size" text DEFAULT 'standard' NOT NULL,
	"reading_face" text DEFAULT 'literata' NOT NULL,
	"reading_leading" text DEFAULT 'standard' NOT NULL,
	"reading_word_highlight" boolean DEFAULT true NOT NULL,
	"reading_margins" text DEFAULT 'standard' NOT NULL,
	"reading_justify" boolean DEFAULT false NOT NULL,
	"reading_bold" boolean DEFAULT false NOT NULL,
	"reader_default_view" text,
	"tour_library_seen_at" timestamp,
	"tour_reader_seen_at" timestamp,
	"tour_themes_seen_at" timestamp,
	"tour_studio_seen_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"email" text NOT NULL,
	"password_hash" text,
	"is_admin" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "want_to_read" (
	"user_id" text NOT NULL,
	"gutenberg_id" integer NOT NULL,
	"title" text NOT NULL,
	"author" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "want_to_read_user_id_gutenberg_id_pk" PRIMARY KEY("user_id","gutenberg_id")
);
--> statement-breakpoint
ALTER TABLE "audio_renditions" ADD CONSTRAINT "audio_renditions_chunk_id_chunks_id_fk" FOREIGN KEY ("chunk_id") REFERENCES "public"."chunks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audio_renditions" ADD CONSTRAINT "audio_renditions_reservation_id_storage_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."storage_reservations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_images" ADD CONSTRAINT "book_images_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookmarks" ADD CONSTRAINT "bookmarks_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookmarks" ADD CONSTRAINT "bookmarks_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookmarks" ADD CONSTRAINT "bookmarks_chunk_id_chunks_id_fk" FOREIGN KEY ("chunk_id") REFERENCES "public"."chunks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "books" ADD CONSTRAINT "books_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chapters" ADD CONSTRAINT "chapters_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_chapter_id_chapters_id_fk" FOREIGN KEY ("chapter_id") REFERENCES "public"."chapters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "highlights" ADD CONSTRAINT "highlights_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "highlights" ADD CONSTRAINT "highlights_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "highlights" ADD CONSTRAINT "highlights_chunk_id_chunks_id_fk" FOREIGN KEY ("chunk_id") REFERENCES "public"."chunks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playback_positions" ADD CONSTRAINT "playback_positions_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playback_positions" ADD CONSTRAINT "playback_positions_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "storage_reservations" ADD CONSTRAINT "storage_reservations_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "storage_reservations" ADD CONSTRAINT "storage_reservations_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "want_to_read" ADD CONSTRAINT "want_to_read_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "renditions_storage_key_uq" ON "audio_renditions" USING btree ("storage_key") WHERE "audio_renditions"."storage_key" is not null;--> statement-breakpoint
CREATE INDEX "renditions_reservation_idx" ON "audio_renditions" USING btree ("reservation_id") WHERE "audio_renditions"."reservation_id" is not null;--> statement-breakpoint
CREATE INDEX "book_images_book_idx" ON "book_images" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "bookmarks_book_idx" ON "bookmarks" USING btree ("user_id","book_id");--> statement-breakpoint
CREATE INDEX "books_user_idx" ON "books" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "books_user_content_hash_uq" ON "books" USING btree ("user_id","content_hash");--> statement-breakpoint
CREATE INDEX "books_user_gutenberg_idx" ON "books" USING btree ("user_id","gutenberg_id");--> statement-breakpoint
CREATE INDEX "chapters_book_idx" ON "chapters" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "chunks_book_idx" ON "chunks" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "highlights_book_idx" ON "highlights" USING btree ("user_id","book_id");--> statement-breakpoint
CREATE INDEX "rate_limits_expiry_idx" ON "rate_limits" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "session_user_idx" ON "session" USING btree ("user_id");