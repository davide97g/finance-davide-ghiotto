CREATE TYPE "public"."bank_transaction_status" AS ENUM('new', 'imported', 'dismissed');--> statement-breakpoint
CREATE TABLE "bank_accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"identification_hash" text NOT NULL,
	"uid" text NOT NULL,
	"session_id" text,
	"aspsp_name" text NOT NULL,
	"name" text,
	"iban" text,
	"currency" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"balance" numeric(14, 2),
	"balance_at" timestamp with time zone,
	"last_sync_at" timestamp with time zone,
	"last_sync_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_accounts_identification_hash_unique" UNIQUE("identification_hash")
);
--> statement-breakpoint
CREATE TABLE "bank_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"aspsp_name" text NOT NULL,
	"aspsp_country" text NOT NULL,
	"status" text NOT NULL,
	"valid_until" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bank_transactions" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"external_id" text NOT NULL,
	"date" date NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"currency" text NOT NULL,
	"type" "entry_type" NOT NULL,
	"counterparty" text,
	"description" text DEFAULT '' NOT NULL,
	"status" "bank_transaction_status" DEFAULT 'new' NOT NULL,
	"transaction_id" text,
	"raw" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_transactions_account_external_key" UNIQUE("account_id","external_id")
);
--> statement-breakpoint
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_session_id_bank_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."bank_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_account_id_bank_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."bank_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD CONSTRAINT "bank_transactions_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_transactions_status_idx" ON "bank_transactions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "bank_transactions_date_idx" ON "bank_transactions" USING btree ("date");