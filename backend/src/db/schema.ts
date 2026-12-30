/**
 * Postgres schema mirroring the Firestore collections the app used to read
 * directly. Ids stay `text` and keep their original Firestore values so the
 * references already stored in prod data (transaction.category, .tag,
 * .recurringId) survive the import untouched.
 */
import { relations } from "drizzle-orm";
import {
	bigint,
	boolean,
	customType,
	date,
	index,
	integer,
	jsonb,
	numeric,
	pgEnum,
	pgTable,
	primaryKey,
	text,
	timestamp,
	unique,
} from "drizzle-orm/pg-core";

/** Matches the `"expense" | "earning"` union used across the frontend models. */
export const entryType = pgEnum("entry_type", ["expense", "earning"]);

export const users = pgTable("users", {
	id: text("id").primaryKey(),
	email: text("email").notNull().unique(),
	/** Argon2id hash produced by Bun.password. */
	passwordHash: text("password_hash").notNull(),
	displayName: text("display_name"),
	photoUrl: text("photo_url"),
	isAdmin: boolean("is_admin").notNull().default(false),
	createdAt: timestamp("created_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

export const categories = pgTable("categories", {
	id: text("id").primaryKey(),
	name: text("name").notNull(),
	type: entryType("type").notNull(),
	color: text("color"),
	description: text("description"),
	excludeFromBudget: boolean("exclude_from_budget").notNull().default(false),
});

export const tags = pgTable("tags", {
	id: text("id").primaryKey(),
	name: text("name").notNull(),
	color: text("color"),
	description: text("description"),
});

export const recurring = pgTable("recurring", {
	id: text("id").primaryKey(),
	description: text("description").notNull(),
	amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
	categoryId: text("category_id")
		.notNull()
		.references(() => categories.id, { onDelete: "restrict" }),
	type: entryType("type").notNull(),
	tagId: text("tag_id").references(() => tags.id, { onDelete: "set null" }),
	/** Clamped to the month length when the transaction is generated. */
	dayOfMonth: integer("day_of_month").notNull(),
	active: boolean("active").notNull().default(true),
	/** Last generated period as `YYYY-MM`. */
	lastPeriod: text("last_period").notNull(),
	/** Who pays it; null = shared. Copied onto every generated transaction. */
	paidBy: text("paid_by").references(() => users.id, { onDelete: "set null" }),
	/** Unix milliseconds, as the frontend model stores it. */
	createdAt: bigint("created_at", { mode: "number" }),
});

export const transactions = pgTable(
	"transactions",
	{
		id: text("id").primaryKey(),
		date: date("date").notNull(),
		/** English month name, kept denormalised because the UI filters on it. */
		month: text("month").notNull(),
		year: text("year").notNull(),
		amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
		description: text("description").notNull().default(""),
		categoryId: text("category_id")
			.notNull()
			.references(() => categories.id, { onDelete: "restrict" }),
		type: entryType("type").notNull(),
		tagId: text("tag_id").references(() => tags.id, { onDelete: "set null" }),
		recurringId: text("recurring_id").references(() => recurring.id, {
			onDelete: "set null",
		}),
		/** Who paid; null = shared account, or logged before this existed. */
		paidBy: text("paid_by").references(() => users.id, {
			onDelete: "set null",
		}),
		/**
		 * One payment over several categories is several rows with the same
		 * `splitId`, so every total by category keeps working unchanged.
		 */
		splitId: text("split_id"),
		createdAt: bigint("created_at", { mode: "number" }),
	},
	(table) => [
		index("transactions_period_idx").on(table.year, table.month),
		index("transactions_date_idx").on(table.date),
		index("transactions_category_idx").on(table.categoryId),
		index("transactions_type_idx").on(table.type),
		index("transactions_split_idx").on(table.splitId),
	],
);

export const stats = pgTable(
	"stats",
	{
		id: text("id").primaryKey(),
		month: text("month").notNull(),
		year: text("year").notNull(),
		total: numeric("total", { precision: 14, scale: 2 }).notNull(),
		type: entryType("type").notNull(),
		/** ISO string written by the frontend when the month was frozen. */
		lastUpdate: text("last_update").notNull(),
	},
	(table) => [
		unique("stats_period_type_key").on(table.year, table.month, table.type),
		index("stats_year_idx").on(table.year),
	],
);

/** One row per category inside a frozen month, replacing the nested array. */
export const statsCategories = pgTable(
	"stats_categories",
	{
		statsId: text("stats_id")
			.notNull()
			.references(() => stats.id, { onDelete: "cascade" }),
		categoryId: text("category_id").notNull(),
		total: numeric("total", { precision: 14, scale: 2 }).notNull(),
	},
	(table) => [primaryKey({ columns: [table.statsId, table.categoryId] })],
);

export const groceries = pgTable("groceries", {
	id: text("id").primaryKey(),
	label: text("label").notNull(),
	checked: boolean("checked").notNull().default(false),
	category: text("category"),
	note: text("note"),
	/** `/api/<list>/photo/<id>?v=<ms>`; the image is in `item_photos`. */
	photoUrl: text("photo_url"),
});

export const todos = pgTable("todos", {
	id: text("id").primaryKey(),
	label: text("label").notNull(),
	checked: boolean("checked").notNull().default(false),
	note: text("note"),
	photoUrl: text("photo_url"),
});

/**
 * Long-lived bearer tokens for other services (e.g. autocratico), so they never
 * hold a password. Only the SHA-256 of the token is stored; `scope` limits what
 * it may do (see `requireAuth`).
 */
export const tokenScope = pgEnum("token_scope", ["read", "write"]);

export const apiTokens = pgTable("api_tokens", {
	id: text("id").primaryKey(),
	name: text("name").notNull(),
	tokenHash: text("token_hash").notNull().unique(),
	scope: tokenScope("scope").notNull(),
	createdAt: timestamp("created_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
	lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
	revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

/**
 * Read-only bank feeds through Enable Banking (PSD2 account information).
 *
 * A session is one consent given in the bank's own app; it lapses after at
 * most 180 days and is then renewed with a new session. Accounts outlive
 * sessions: they are keyed by Enable Banking's `identification_hash`, which
 * stays the same across consents, while `uid` is the per-session handle.
 */
export const bankSessions = pgTable("bank_sessions", {
	/** Enable Banking `session_id`. */
	id: text("id").primaryKey(),
	aspspName: text("aspsp_name").notNull(),
	aspspCountry: text("aspsp_country").notNull(),
	/** Enable Banking session status: AUTHORIZED, EXPIRED, REVOKED, ... */
	status: text("status").notNull(),
	validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

export const bankAccounts = pgTable("bank_accounts", {
	id: text("id").primaryKey(),
	identificationHash: text("identification_hash").notNull().unique(),
	/** Account handle inside the current session. */
	uid: text("uid").notNull(),
	sessionId: text("session_id").references(() => bankSessions.id, {
		onDelete: "set null",
	}),
	aspspName: text("aspsp_name").notNull(),
	name: text("name"),
	iban: text("iban"),
	currency: text("currency"),
	/** Whose account it is; null = shared. Becomes `paidBy` of its imports. */
	ownerId: text("owner_id").references(() => users.id, {
		onDelete: "set null",
	}),
	/** Disabled accounts are kept but no longer synced. */
	enabled: boolean("enabled").notNull().default(true),
	balance: numeric("balance", { precision: 14, scale: 2 }),
	/** `balance` in euros (ECB rate of the sync day); null while no rate is known. */
	balanceEur: numeric("balance_eur", { precision: 14, scale: 2 }),
	balanceAt: timestamp("balance_at", { withTimezone: true }),
	lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
	lastSyncError: text("last_sync_error"),
	createdAt: timestamp("created_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

/** `new` waits in the inbox; `imported` became (or matched) a transaction. */
export const bankTransactionStatus = pgEnum("bank_transaction_status", [
	"new",
	"imported",
	"dismissed",
]);

/**
 * Booked movements as the bank reports them. They never become transactions
 * on their own: transfers between own accounts and entries already typed in
 * by hand would count twice, so each one is imported, matched or dismissed
 * from the inbox.
 */
export const bankTransactions = pgTable(
	"bank_transactions",
	{
		id: text("id").primaryKey(),
		accountId: text("account_id")
			.notNull()
			.references(() => bankAccounts.id, { onDelete: "cascade" }),
		/** `entry_reference` when the bank sends one, else a content hash. */
		externalId: text("external_id").notNull(),
		date: date("date").notNull(),
		/** Always positive; the sign lives in `type`. */
		amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
		currency: text("currency").notNull(),
		/**
		 * `amount` in euros: the bank's own EUR amount when it reports one, else
		 * the ECB rate of the booking day. Null until a rate is known.
		 */
		amountEur: numeric("amount_eur", { precision: 12, scale: 2 }),
		type: entryType("type").notNull(),
		counterparty: text("counterparty"),
		description: text("description").notNull().default(""),
		status: bankTransactionStatus("status").notNull().default("new"),
		transactionId: text("transaction_id").references(() => transactions.id, {
			onDelete: "set null",
		}),
		/**
		 * How the transaction link was made: `import`, `manual`, `auto` (the
		 * matcher), `rule` (a bank rule handled it), `transfer` (dismissed as a
		 * move between own accounts), or `unlinked` once a person undid any of
		 * those, so nothing automatic touches that movement again.
		 */
		matchedBy: text("matched_by"),
		raw: jsonb("raw").notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		unique("bank_transactions_account_external_key").on(
			table.accountId,
			table.externalId,
		),
		index("bank_transactions_status_idx").on(table.status),
		index("bank_transactions_date_idx").on(table.date),
	],
);

/**
 * "Esselunga is groceries": new movements whose payee or text contains
 * `pattern` are imported with a category, or dismissed, without a tap.
 */
export const bankRules = pgTable("bank_rules", {
	id: text("id").primaryKey(),
	pattern: text("pattern").notNull(),
	type: entryType("type").notNull(),
	/** `import` (needs a category) or `dismiss`. */
	action: text("action").notNull(),
	categoryId: text("category_id").references(() => categories.id, {
		onDelete: "cascade",
	}),
	tagId: text("tag_id").references(() => tags.id, { onDelete: "set null" }),
	createdAt: timestamp("created_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

/**
 * One balance per account per day (the last sync of the day wins), written
 * after each bank sync. The net worth chart reads its month-end values from
 * here; months before the first snapshot are estimated (`lib/networth.ts`).
 */
export const balanceSnapshots = pgTable(
	"balance_snapshots",
	{
		accountId: text("account_id")
			.notNull()
			.references(() => bankAccounts.id, { onDelete: "cascade" }),
		date: date("date").notNull(),
		balance: numeric("balance", { precision: 14, scale: 2 }).notNull(),
		currency: text("currency"),
		/** `balance` in euros; null while no rate is known (left out of totals). */
		balanceEur: numeric("balance_eur", { precision: 14, scale: 2 }),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [primaryKey({ columns: [table.accountId, table.date] })],
);

/** Singleton documents the app kept under Firestore's `settings` collection. */
export const settings = pgTable("settings", {
	key: text("key").primaryKey(),
	value: jsonb("value").notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

export const statsRelations = relations(stats, ({ many }) => ({
	categorySummary: many(statsCategories),
}));

export const statsCategoriesRelations = relations(
	statsCategories,
	({ one }) => ({
		stats: one(stats, {
			fields: [statsCategories.statsId],
			references: [stats.id],
		}),
	}),
);

/**
 * iPhones that accept push notifications. `prefs` is per device: which kinds
 * it wants and the "large expense" threshold.
 */
export const pushDevices = pgTable("push_devices", {
	token: text("token").primaryKey(),
	uid: text("uid")
		.notNull()
		.references(() => users.id, { onDelete: "cascade" }),
	/** `sandbox` for development builds, `production` for TestFlight/App Store. */
	environment: text("environment").notNull(),
	prefs: jsonb("prefs").notNull().default({}),
	createdAt: timestamp("created_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

/** One row per notification already sent, so a timer never repeats one. */
export const notificationsSent = pgTable("notifications_sent", {
	key: text("key").primaryKey(),
	sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Investments typed in by hand (no broker API): one row per position per
 * broker. Prices come from a public quote feed (`lib/prices.ts`) by `symbol`,
 * converted to euros; `manualPrice` (EUR) stands in when there is no symbol
 * or the feed fails.
 */
export const holdings = pgTable("holdings", {
	id: text("id").primaryKey(),
	/** Whose position it is; null = the household's. */
	ownerId: text("owner_id").references(() => users.id, {
		onDelete: "set null",
	}),
	broker: text("broker").notNull(),
	name: text("name").notNull(),
	isin: text("isin"),
	/** Quote symbol, e.g. `VUSA.AS`. */
	symbol: text("symbol"),
	quantity: numeric("quantity", { precision: 20, scale: 8 }).notNull(),
	/** Average buy price per share in euros (fees included where the broker does). */
	avgPrice: numeric("avg_price", { precision: 18, scale: 6 }),
	manualPrice: numeric("manual_price", { precision: 18, scale: 6 }),
	/** Last quote, in `priceCurrency`. */
	price: numeric("price", { precision: 18, scale: 6 }),
	priceCurrency: text("price_currency"),
	priceEur: numeric("price_eur", { precision: 18, scale: 6 }),
	/** The close before `price`, in euros, for the day's change. */
	previousEur: numeric("previous_eur", { precision: 18, scale: 6 }),
	priceAt: timestamp("price_at", { withTimezone: true }),
	createdAt: timestamp("created_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

/** Total value of the holdings once a day, for net worth over time. */
export const investmentSnapshots = pgTable("investment_snapshots", {
	date: date("date").primaryKey(),
	value: numeric("value", { precision: 14, scale: 2 }).notNull(),
	cost: numeric("cost", { precision: 14, scale: 2 }),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
	dataType: () => "bytea",
});

/**
 * Profile photos, one per user: a square JPEG/PNG/WebP the app has already
 * cropped and shrunk (≈512 px). Kept in Postgres so the nightly dump backs
 * it up; `users.photo_url` points at `/api/profile/photo/:uid?v=…`.
 */
export const userPhotos = pgTable("user_photos", {
	userId: text("user_id")
		.primaryKey()
		.references(() => users.id, { onDelete: "cascade" }),
	data: bytea("data").notNull(),
	mime: text("mime").notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});

/**
 * Photos of grocery and to-do items, one per item, shrunk by the client.
 * Ids are random across both lists, so one table serves the two; the item
 * routes delete the photo with its item.
 */
export const itemPhotos = pgTable("item_photos", {
	itemId: text("item_id").primaryKey(),
	data: bytea("data").notNull(),
	mime: text("mime").notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});
