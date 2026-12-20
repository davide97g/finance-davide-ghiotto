CREATE TABLE "holdings" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text,
	"broker" text NOT NULL,
	"name" text NOT NULL,
	"isin" text,
	"symbol" text,
	"quantity" numeric(20, 8) NOT NULL,
	"avg_price" numeric(18, 6),
	"manual_price" numeric(18, 6),
	"price" numeric(18, 6),
	"price_currency" text,
	"price_eur" numeric(18, 6),
	"previous_eur" numeric(18, 6),
	"price_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "investment_snapshots" (
	"date" date PRIMARY KEY NOT NULL,
	"value" numeric(14, 2) NOT NULL,
	"cost" numeric(14, 2),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "holdings" ADD CONSTRAINT "holdings_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;