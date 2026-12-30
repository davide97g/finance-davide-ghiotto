/**
 * Bank feeds: connect a bank through Enable Banking, see balances, and work
 * the inbox of booked movements into transactions.
 *
 * Connecting is a redirect round trip: `POST /auth` returns the bank's
 * consent page, the bank sends the person back to `/bank/callback` in the
 * app, and the app hands the `code` to `POST /sessions`. `state` is signed
 * here, so a code can only come back from a flow this server started.
 */
import {
	and,
	asc,
	desc,
	eq,
	gte,
	ilike,
	inArray,
	isNotNull,
	isNull,
	lte,
	or,
	sql,
} from "drizzle-orm";
import { Hono } from "hono";
import { sign, verify } from "hono/jwt";
import { db } from "../db/client";
import {
	bankAccounts,
	bankSessions,
	bankTransactions,
	categories,
	transactions,
	users,
} from "../db/schema";
import { daysBefore, monthName } from "../lib/bank-map";
import { lockLinks } from "../lib/bank-match";
import { collapseSplits } from "../lib/bank-pair";
import { saveSession, syncBanks } from "../lib/bank-sync";
import {
	type Aspsp,
	EnableBanking,
	EnableBankingError,
	isConfigured,
	type PsuContext,
} from "../lib/enablebanking";
import { originalAmount } from "../lib/fx";
import { newId } from "../lib/id";
import { publish } from "../lib/realtime";
import { toTransaction } from "../lib/serialize";
import { bankRuleRoutes } from "./bank-rules";

export const bankRoutes = new Hono();

/** PSD2 caps a consent at 180 days; some banks allow less. */
const MAX_CONSENT_SECONDS = 180 * 24 * 60 * 60;
const STATE_TTL_SECONDS = 30 * 60;
/** Bank movement vs. a hand-typed transaction: same amount, dates this close. */
const MATCH_WINDOW_DAYS = 4;

const secret = () => {
	const value = process.env.SESSION_SECRET;
	if (!value) throw new Error("SESSION_SECRET is not set");
	return value;
};

const redirectUrl = () => {
	if (process.env.BANK_REDIRECT_URL) return process.env.BANK_REDIRECT_URL;
	const origin = (process.env.CORS_ORIGINS ?? "http://localhost:8080")
		.split(",")[0]
		.trim();
	return `${origin}/bank/callback`;
};

const psuFrom = (header: (name: string) => string | undefined): PsuContext => ({
	ip:
		header("CF-Connecting-IP") ??
		header("X-Forwarded-For")?.split(",")[0].trim() ??
		header("X-Real-IP"),
	userAgent: header("User-Agent"),
});

type Movement = typeof bankTransactions.$inferSelect;

/** Euros for totals and matching; null while a foreign rate is unknown. */
const eurOf = (tx: Movement) =>
	tx.amountEur !== null
		? Number(tx.amountEur)
		: tx.currency === "EUR"
			? Number(tx.amount)
			: null;

/** Amount fields every movement payload carries. */
const amounts = (tx: Movement) => ({
	amount: Number(tx.amount),
	currency: tx.currency,
	amountEur: eurOf(tx),
	/** What was paid in another currency ("$12.00"), when it was. */
	original: originalAmount(tx),
});

const failure = (error: unknown) => {
	if (error instanceof EnableBankingError)
		return { error: "bank provider error", detail: error.body.slice(0, 500) };
	return { error: error instanceof Error ? error.message : String(error) };
};

bankRoutes.use("*", async (c, next) => {
	if (!isConfigured())
		return c.json({ error: "Enable Banking is not configured" }, 503);
	await next();
});

bankRoutes.route("/rules", bankRuleRoutes);

/** Linked consents and accounts, for the Bank page header. */
bankRoutes.get("/status", async (c) => {
	const [sessions, accounts, inbox] = await Promise.all([
		db.select().from(bankSessions).orderBy(desc(bankSessions.createdAt)),
		db.select().from(bankAccounts).orderBy(asc(bankAccounts.aspspName)),
		db
			.select({ id: bankTransactions.id })
			.from(bankTransactions)
			.where(eq(bankTransactions.status, "new")),
	]);
	return c.json({
		redirectUrl: redirectUrl(),
		inbox: inbox.length,
		sessions: sessions.map((s) => ({
			id: s.id,
			aspspName: s.aspspName,
			aspspCountry: s.aspspCountry,
			status: s.status,
			validUntil: s.validUntil.toISOString(),
		})),
		accounts: accounts.map((a) => ({
			id: a.id,
			sessionId: a.sessionId,
			aspspName: a.aspspName,
			name: a.name,
			iban: a.iban,
			currency: a.currency,
			enabled: a.enabled,
			ownerId: a.ownerId,
			balance: a.balance === null ? null : Number(a.balance),
			balanceEur:
				a.balanceEur !== null
					? Number(a.balanceEur)
					: a.balance !== null && (a.currency ?? "EUR") === "EUR"
						? Number(a.balance)
						: null,
			balanceAt: a.balanceAt?.toISOString() ?? null,
			lastSyncAt: a.lastSyncAt?.toISOString() ?? null,
			lastSyncError: a.lastSyncError,
		})),
	});
});

const aspspCache = new Map<string, { at: number; aspsps: Aspsp[] }>();

bankRoutes.get("/aspsps", async (c) => {
	const country = (c.req.query("country") ?? "IT").toUpperCase();
	if (!/^[A-Z]{2}$/.test(country))
		return c.json({ error: "country must be ISO 3166 alpha-2" }, 400);
	try {
		let cached = aspspCache.get(country);
		if (!cached || Date.now() - cached.at > 24 * 60 * 60 * 1000) {
			cached = { at: Date.now(), aspsps: await EnableBanking.aspsps(country) };
			aspspCache.set(country, cached);
		}
		return c.json(
			cached.aspsps.map((a) => ({
				name: a.name,
				country: a.country,
				logo: a.logo,
				beta: a.beta,
				maxConsentDays: Math.floor(
					Math.min(a.maximum_consent_validity, MAX_CONSENT_SECONDS) / 86_400,
				),
			})),
		);
	} catch (error) {
		return c.json(failure(error), 502);
	}
});

/** Starts a consent; the app sends the person to the returned `url`. */
bankRoutes.post("/auth", async (c) => {
	const body = await c.req.json<{ aspsp: string; country: string }>();
	if (!body.aspsp || !body.country)
		return c.json({ error: "aspsp and country are required" }, 400);
	try {
		const aspsps = await EnableBanking.aspsps(body.country.toUpperCase());
		const aspsp = aspsps.find((a) => a.name === body.aspsp);
		if (!aspsp) return c.json({ error: "unknown bank" }, 404);

		const seconds = Math.min(
			aspsp.maximum_consent_validity,
			MAX_CONSENT_SECONDS,
		);
		const state = await sign(
			{
				purpose: "bank-auth",
				exp: Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS,
			},
			secret(),
		);
		const result = await EnableBanking.startAuth({
			aspsp: { name: aspsp.name, country: aspsp.country },
			// A minute of slack: the bank rejects a date past its maximum.
			validUntil: new Date(Date.now() + (seconds - 60) * 1000),
			redirectUrl: redirectUrl(),
			state,
		});
		return c.json({ url: result.url });
	} catch (error) {
		return c.json(failure(error), 502);
	}
});

/** Completes a consent with the `code` the bank redirected back with. */
bankRoutes.post("/sessions", async (c) => {
	const body = await c.req.json<{ code: string; state: string }>();
	if (!body.code || !body.state)
		return c.json({ error: "code and state are required" }, 400);
	try {
		const state = await verify(body.state, secret(), "HS256");
		if (state.purpose !== "bank-auth") throw new Error("wrong purpose");
	} catch {
		return c.json({ error: "invalid or expired state, start again" }, 400);
	}

	try {
		const session = await EnableBanking.createSession(body.code);
		await saveSession(session);
		// Right after consent the bank allows the longest history: use it now.
		void syncBanks({ psu: psuFrom((name) => c.req.header(name)) }).catch(
			(error) => console.error("bank: first sync failed", error),
		);
		return c.json(
			{
				aspspName: session.aspsp.name,
				accounts: session.accounts.length,
				validUntil: session.access.valid_until,
			},
			201,
		);
	} catch (error) {
		return c.json(failure(error), 502);
	}
});

/** Revokes a consent at the bank; accounts and their history are kept. */
bankRoutes.delete("/sessions/:id", async (c) => {
	const id = c.req.param("id");
	try {
		await EnableBanking.deleteSession(id);
	} catch (error) {
		// Already gone at the bank: still forget it here.
		if (!(error instanceof EnableBankingError && error.status === 404))
			return c.json(failure(error), 502);
	}
	await db
		.update(bankSessions)
		.set({ status: "REVOKED" })
		.where(eq(bankSessions.id, id));
	await db
		.update(bankAccounts)
		.set({ sessionId: null })
		.where(eq(bankAccounts.sessionId, id));
	publish("bank", "delete");
	return c.json({ ok: true });
});

bankRoutes.patch("/accounts/:id", async (c) => {
	const body = await c.req.json<{
		enabled?: boolean;
		ownerId?: string | null;
	}>();
	if (body.enabled !== undefined && typeof body.enabled !== "boolean")
		return c.json({ error: "enabled must be a boolean" }, 400);
	if (body.enabled === undefined && body.ownerId === undefined)
		return c.json({ error: "nothing to change" }, 400);
	if (body.ownerId) {
		const [owner] = await db
			.select({ id: users.id })
			.from(users)
			.where(eq(users.id, body.ownerId));
		if (!owner) return c.json({ error: "unknown owner" }, 400);
	}
	const [row] = await db
		.update(bankAccounts)
		.set({
			...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
			...(body.ownerId !== undefined ? { ownerId: body.ownerId || null } : {}),
		})
		.where(eq(bankAccounts.id, c.req.param("id")))
		.returning();
	if (!row) return c.json({ error: "not found" }, 404);
	publish("bank", "update");
	return c.json({ ok: true });
});

/**
 * Sync now. The person is in the app, so the call carries their IP and does
 * not count against the bank's daily cap for unattended reads.
 */
bankRoutes.post("/sync", async (c) =>
	c.json(await syncBanks({ psu: psuFrom((name) => c.req.header(name)) })),
);

/**
 * The inbox. Each new movement comes with a category guess (the one used the
 * last time the same counterparty was imported) and, when a hand-typed
 * transaction looks like the same movement, that transaction as a match.
 */
bankRoutes.get("/transactions", async (c) => {
	const status = (c.req.query("status") ?? "new") as
		| "new"
		| "imported"
		| "dismissed";
	if (!["new", "imported", "dismissed"].includes(status))
		return c.json({ error: "bad status" }, 400);

	const rows = await db
		.select({
			tx: bankTransactions,
			aspspName: bankAccounts.aspspName,
			accountName: bankAccounts.name,
		})
		.from(bankTransactions)
		.innerJoin(bankAccounts, eq(bankAccounts.id, bankTransactions.accountId))
		.where(eq(bankTransactions.status, status))
		.orderBy(desc(bankTransactions.date), desc(bankTransactions.createdAt))
		.limit(status === "new" ? 1000 : 200);

	const key = (
		type: string,
		counterparty: string | null,
		description: string,
	) => `${type}|${(counterparty ?? description).toLowerCase()}`;

	// Category used last time for the same counterparty.
	const history = await db
		.select({
			type: bankTransactions.type,
			counterparty: bankTransactions.counterparty,
			description: bankTransactions.description,
			categoryId: transactions.categoryId,
		})
		.from(bankTransactions)
		.innerJoin(
			transactions,
			eq(transactions.id, bankTransactions.transactionId),
		)
		.where(eq(bankTransactions.status, "imported"))
		.orderBy(asc(bankTransactions.date));
	const guesses = new Map<string, string>();
	for (const h of history)
		guesses.set(key(h.type, h.counterparty, h.description), h.categoryId);

	// Hand-typed transactions that may be the same movement.
	const matches = new Map<string, ReturnType<typeof toTransaction>>();
	if (status === "new" && rows.length) {
		const dates = rows.map((r) => r.tx.date).sort();
		const from = daysBefore(
			MATCH_WINDOW_DAYS,
			new Date(`${dates[0]}T00:00:00Z`),
		);
		const to = daysBefore(
			-MATCH_WINDOW_DAYS,
			new Date(`${dates[dates.length - 1]}T00:00:00Z`),
		);
		const [candidates, linked] = await Promise.all([
			db
				.select()
				.from(transactions)
				.where(and(gte(transactions.date, from), lte(transactions.date, to))),
			db
				.select({ id: bankTransactions.transactionId })
				.from(bankTransactions)
				.where(isNotNull(bankTransactions.transactionId)),
		]);
		const taken = new Set(linked.map((l) => l.id));
		const payments = collapseSplits(
			candidates,
			new Set([...taken].filter((id) => id !== null)),
		);
		const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;
		for (const { tx } of rows) {
			let best: (typeof candidates)[number] | undefined;
			for (const candidate of payments) {
				if (taken.has(candidate.id)) continue;
				const eur = eurOf(tx);
				if (
					candidate.type !== tx.type ||
					eur === null ||
					Math.round(Number(candidate.amount) * 100) !== Math.round(eur * 100)
				)
					continue;
				const distance = Math.abs(day(candidate.date) - day(tx.date));
				if (distance > MATCH_WINDOW_DAYS) continue;
				if (!best || distance < Math.abs(day(best.date) - day(tx.date)))
					best = candidate;
			}
			if (best) {
				taken.add(best.id);
				matches.set(tx.id, toTransaction(best));
			}
		}
	}

	return c.json(
		rows.map(({ tx, aspspName, accountName }) => ({
			id: tx.id,
			accountId: tx.accountId,
			aspspName,
			accountName,
			date: tx.date,
			...amounts(tx),
			type: tx.type,
			counterparty: tx.counterparty,
			description: tx.description,
			status: tx.status,
			transactionId: tx.transactionId,
			matchedBy: tx.matchedBy,
			suggestedCategory:
				guesses.get(key(tx.type, tx.counterparty, tx.description)) ?? null,
			match: matches.get(tx.id) ?? null,
		})),
	);
});

/**
 * Every booked movement of one month, whatever its inbox status, with the
 * category of the transaction it became. Backs the "Movements" view, the
 * read-only picture of what really went through the accounts.
 */
bankRoutes.get("/movements", async (c) => {
	const { month, account, q } = c.req.query();
	const period = month ?? new Date().toISOString().slice(0, 7);
	if (!/^\d{4}-\d{2}$/.test(period))
		return c.json({ error: "month must be YYYY-MM" }, 400);
	const [year, monthNumber] = period.split("-").map(Number);
	const from = `${period}-01`;
	const to = new Date(Date.UTC(year, monthNumber, 0))
		.toISOString()
		.slice(0, 10);

	const rows = await db
		.select({
			tx: bankTransactions,
			aspspName: bankAccounts.aspspName,
			accountName: bankAccounts.name,
			iban: bankAccounts.iban,
			categoryId: transactions.categoryId,
		})
		.from(bankTransactions)
		.innerJoin(bankAccounts, eq(bankAccounts.id, bankTransactions.accountId))
		.leftJoin(transactions, eq(transactions.id, bankTransactions.transactionId))
		.where(
			and(
				gte(bankTransactions.date, from),
				lte(bankTransactions.date, to),
				account ? eq(bankTransactions.accountId, account) : undefined,
				q
					? or(
							ilike(bankTransactions.description, `%${q}%`),
							ilike(bankTransactions.counterparty, `%${q}%`),
						)
					: undefined,
			),
		)
		.orderBy(desc(bankTransactions.date), desc(bankTransactions.createdAt));

	const movements = rows.map(
		({ tx, aspspName, accountName, iban, categoryId }) => ({
			id: tx.id,
			accountId: tx.accountId,
			aspspName,
			accountName,
			iban,
			date: tx.date,
			...amounts(tx),
			type: tx.type,
			counterparty: tx.counterparty,
			description: tx.description,
			status: tx.status,
			transactionId: tx.transactionId,
			matchedBy: tx.matchedBy,
			category: categoryId ?? null,
		}),
	);
	// In euros; a foreign movement whose rate is not known yet is left out.
	const sum = (type: "expense" | "earning") =>
		Number(
			movements
				.filter((m) => m.type === type)
				.reduce((total, m) => total + (m.amountEur ?? 0), 0)
				.toFixed(2),
		);
	return c.json({
		month: period,
		totals: { in: sum("earning"), out: sum("expense") },
		movements,
	});
});

/** Locks a `new` movement for one import, so two taps cannot import it twice. */
const takeNew = async (
	tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
	id: string,
) => {
	const [row] = await tx
		.select()
		.from(bankTransactions)
		.where(eq(bankTransactions.id, id))
		.for("update");
	return row?.status === "new" ? row : null;
};

/** Creates a transaction from a movement. Body fields override the bank's. */
bankRoutes.post("/transactions/:id/import", async (c) => {
	const body = await c.req.json<{
		category: string;
		tag?: string | null;
		description?: string;
		amount?: number;
		date?: string;
	}>();
	if (!body.category) return c.json({ error: "category is required" }, 400);
	if (body.date && !/^\d{4}-\d{2}-\d{2}$/.test(body.date))
		return c.json({ error: "date must be YYYY-MM-DD" }, 400);
	const [category] = await db
		.select({ id: categories.id })
		.from(categories)
		.where(eq(categories.id, body.category));
	if (!category) return c.json({ error: "unknown category" }, 400);

	const created = await db.transaction(async (tx) => {
		await lockLinks(tx);
		const movement = await takeNew(tx, c.req.param("id"));
		if (!movement) return null;
		const date = body.date ?? movement.date;
		const eur = eurOf(movement);
		const [account] = await tx
			.select({ ownerId: bankAccounts.ownerId })
			.from(bankAccounts)
			.where(eq(bankAccounts.id, movement.accountId));
		const [row] = await tx
			.insert(transactions)
			.values({
				id: newId(),
				date,
				month: monthName(date),
				year: date.slice(0, 4),
				// The ledger is in euros: a foreign movement comes in converted.
				amount:
					body.amount !== undefined
						? Math.abs(body.amount).toFixed(2)
						: (eur ?? Number(movement.amount)).toFixed(2),
				description: body.description ?? movement.description,
				categoryId: body.category,
				type: movement.type,
				tagId: body.tag || null,
				paidBy: account?.ownerId ?? null,
				createdAt: Date.now(),
			})
			.returning();
		await tx
			.update(bankTransactions)
			.set({ status: "imported", transactionId: row.id, matchedBy: "import" })
			.where(eq(bankTransactions.id, movement.id));
		return row;
	});
	if (!created) return c.json({ error: "not found or already handled" }, 409);

	publish("transactions", "create", c.req.header("X-Client-Id"));
	publish("bank", "update", c.req.header("X-Client-Id"));
	return c.json(toTransaction(created), 201);
});

/**
 * Marks a movement as the bank side of a transaction typed in by hand.
 * Idempotent: linking again to the same transaction (an offline phone
 * replaying, or the matcher having got there first) answers ok.
 * `imported` marks a transaction made from this movement offline (the
 * phone's import without a connection: a create, then this link).
 */
bankRoutes.post("/transactions/:id/link", async (c) => {
	const body = await c.req.json<{
		transactionId: string;
		imported?: boolean;
	}>();
	if (!body.transactionId)
		return c.json({ error: "transactionId is required" }, 400);
	const linked = await db.transaction(async (tx) => {
		await lockLinks(tx);
		const [movement] = await tx
			.select()
			.from(bankTransactions)
			.where(eq(bankTransactions.id, c.req.param("id")))
			.for("update");
		if (!movement) return false;
		const again =
			movement.status === "imported" &&
			movement.transactionId === body.transactionId;
		if (movement.status !== "new" && !again) return false;
		const [target] = await tx
			.select({ id: transactions.id })
			.from(transactions)
			.where(eq(transactions.id, body.transactionId));
		if (!target) return false;
		await tx
			.update(bankTransactions)
			.set({
				status: "imported",
				transactionId: target.id,
				matchedBy:
					body.imported || (again && movement.matchedBy === "import")
						? "import"
						: "manual",
			})
			.where(eq(bankTransactions.id, movement.id));
		return true;
	});
	if (!linked) return c.json({ error: "not found or already handled" }, 409);
	publish("bank", "update", c.req.header("X-Client-Id"));
	return c.json({ ok: true });
});

/**
 * Undoes a link (typically an automatic match that got it wrong): the
 * movement goes back to the inbox and the matcher will not pair it again.
 * The transaction itself is kept.
 */
bankRoutes.post("/transactions/:id/unlink", async (c) => {
	const rows = await db.transaction(async (tx) => {
		await lockLinks(tx);
		return tx
			.update(bankTransactions)
			.set({ status: "new", transactionId: null, matchedBy: "unlinked" })
			.where(
				and(
					eq(bankTransactions.id, c.req.param("id")),
					eq(bankTransactions.status, "imported"),
				),
			)
			.returning({ id: bankTransactions.id });
	});
	if (!rows.length) {
		// Already back in the inbox (a replayed request): nothing to do.
		const [row] = await db
			.select({ status: bankTransactions.status })
			.from(bankTransactions)
			.where(eq(bankTransactions.id, c.req.param("id")));
		if (row?.status !== "new")
			return c.json({ error: "not found or not linked" }, 409);
	}
	publish("bank", "update", c.req.header("X-Client-Id"));
	return c.json({ ok: true });
});

/** Dismiss (transfers between own accounts, noise) or put back in the inbox. */
bankRoutes.post("/transactions/status", async (c) => {
	const body = await c.req.json<{
		ids: string[];
		status: "new" | "dismissed";
	}>();
	if (!Array.isArray(body.ids) || !body.ids.length)
		return c.json({ error: "ids are required" }, 400);
	if (body.status !== "new" && body.status !== "dismissed")
		return c.json({ error: "status must be new or dismissed" }, 400);
	const rows = await db
		.update(bankTransactions)
		.set({
			status: body.status,
			transactionId: null,
			// Restored after a rule or the transfer finder dismissed it: they must
			// not dismiss it again at the next sync.
			...(body.status === "new"
				? {
						matchedBy: sql`case when ${bankTransactions.matchedBy} in ('rule', 'transfer') then 'unlinked' else ${bankTransactions.matchedBy} end`,
					}
				: {}),
		})
		.where(
			and(
				inArray(bankTransactions.id, body.ids),
				body.status === "dismissed"
					? eq(bankTransactions.status, "new")
					: // An imported row comes back only once its transaction is deleted.
						or(
							eq(bankTransactions.status, "dismissed"),
							and(
								eq(bankTransactions.status, "imported"),
								isNull(bankTransactions.transactionId),
							),
						),
			),
		)
		.returning({ id: bankTransactions.id });
	publish("bank", "update", c.req.header("X-Client-Id"));
	return c.json({ updated: rows.length });
});
