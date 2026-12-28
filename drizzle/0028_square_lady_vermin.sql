CREATE TABLE "want_to_read" (
	"user_id" text NOT NULL,
	"gutenberg_id" integer NOT NULL,
	"title" text NOT NULL,
	"author" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "want_to_read_user_id_gutenberg_id_pk" PRIMARY KEY("user_id","gutenberg_id")
);
--> statement-breakpoint
ALTER TABLE "books" ADD COLUMN "gutenberg_id" integer;--> statement-breakpoint
ALTER TABLE "want_to_read" ADD CONSTRAINT "want_to_read_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "books_user_gutenberg_idx" ON "books" USING btree ("user_id","gutenberg_id");