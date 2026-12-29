CREATE TABLE "item_photos" (
	"item_id" text PRIMARY KEY NOT NULL,
	"data" bytea NOT NULL,
	"mime" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "groceries" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "groceries" ADD COLUMN "photo_url" text;--> statement-breakpoint
ALTER TABLE "todos" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "todos" ADD COLUMN "photo_url" text;