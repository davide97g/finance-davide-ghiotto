import { and, eq, gte, lte } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { db } from "../db/client";
import { transactions } from "../db/schema";
import type { SessionUser } from "../lib/auth";
import { matchAfterWrite } from "../lib/bank-match";
import { clientId, newId } from "../lib/id";
import { afterTransactionCreated } from "../lib/notify";
import { publish } from "../lib/realtime";
import { toTransaction } from "../lib/serialize";

export const transactionRoutes = new Hono();

interface TransactionBody {
	/** Create only: see `clientId`. */
	id?: string;
	date: string;
	month: string;
	year: string;
	amount: number;
	description?: string;
	category: string;
	type: "expense" | "earning";
	tag?: string | null;
	recurringId?: string | null;
	createdAt?: number;
	/** Absent: whoever is signed in (create) or unchanged (update). Null: shared. */
	paidBy?: string | null;
	/** Absent on update: unchanged. */
	splitId?: string | null;
}

const toRow = (body: TransactionBody, id: string) => ({
	id,
	date: body.date,
	month: body.month,
	year: body.year,
	amount: body.amount.toFixed(2),
	description: body.description ?? "",
	categoryId: body.category,
	type: body.type,
	tagId: body.tag || null,
	recurringId: body.recurringId || null,
	// The column is bigint: a fractional ms value (e.g. from a native client)
	// would make Postgres reject the row with a 500.
	createdAt: Math.round(body.createdAt ?? Date.now()),
	// Older app builds send neither key: an update must then keep what is stored.
	...(body.paidBy !== undefined ? { paidBy: body.paidBy || null } : {}),
	...(body.splitId !== undefined ? { splitId: body.splitId || null } : {}),
});

/** The signed-in person; API tokens (other services) pay for nobody. */
const personOf = (c: Context) => {
	const user = (c.var as { user?: SessionUser }).user;
	return user && !user.scope ? user.uid : null;
};

transactionRoutes.get("/", async (c) => {
	const { type, month, year, from, to } = c.req.query();
	const isoDate = /^\d{4}-\d{2}-\d{2}$/;
	if ((from && !isoDate.test(from)) || (to && !isoDate.test(to)))
		return c.json({ error: "from and to must be YYYY-MM-DD" }, 400);
	const filters = [
		type ? eq(transactions.type, type as "expense" | "earning") : undefined,
		month ? eq(transactions.month, month) : undefined,
		year ? eq(transactions.year, year) : undefined,
		// Inclusive date range, for clients that sync a window (autocratico).
		from ? gte(transactions.date, from) : undefined,
		to ? lte(transactions.date, to) : undefined,
	].filter(Boolean);

	const rows = await db
		.select()
		.from(transactions)
		.where(filters.length ? and(...filters) : undefined);
	return c.json(rows.map(toTransaction));
});

transactionRoutes.post("/", async (c) => {
	const body = await c.req.json<TransactionBody>();
	const [row] = await db
		.insert(transactions)
		.values({
			paidBy: personOf(c),
			...toRow(body, clientId(body.id) ?? newId()),
		})
		.onConflictDoNothing({ target: transactions.id })
		.returning();
	if (!row) {
		// Replayed: the first attempt got through. Answer as it did, once more.
		const [stored] = await db
			.select()
			.from(transactions)
			.where(eq(transactions.id, body.id as string));
		return stored
			? c.json(toTransaction(stored))
			: c.json({ error: "not found" }, 404);
	}
	publish("transactions", "create");
	matchAfterWrite([row.date]);
	// Push alerts (budget crossed, large expense); never delays or fails the write.
	const actor = (c.var as { user?: SessionUser }).user;
	void afterTransactionCreated(row, actor?.uid ?? "");
	return c.json(toTransaction(row), 201);
});

/** Bulk insert backing `DataBaseClient.Transaction.bulkAdd`. */
transactionRoutes.post("/bulk", async (c) => {
	const body = await c.req.json<TransactionBody[]>();
	if (!body.length) return c.json([]);

	const rows = await db
		.insert(transactions)
		.values(
			body.map((item) => ({ paidBy: personOf(c), ...toRow(item, newId()) })),
		)
		.returning();
	publish("transactions", "create");
	matchAfterWrite(rows.map((r) => r.date));
	return c.json(rows.map(toTransaction), 201);
});

transactionRoutes.put("/:id", async (c) => {
	const id = c.req.param("id");
	const body = await c.req.json<TransactionBody>();
	const { id: _ignored, ...values } = toRow(body, id);

	const [row] = await db
		.update(transactions)
		.set(values)
		.where(eq(transactions.id, id))
		.returning();
	if (!row) return c.json({ error: "not found" }, 404);

	publish("transactions", "update");
	matchAfterWrite([row.date]);
	return c.json(toTransaction(row));
});

transactionRoutes.delete("/:id", async (c) => {
	const [row] = await db
		.delete(transactions)
		.where(eq(transactions.id, c.req.param("id")))
		.returning();
	if (!row) return c.json({ error: "not found" }, 404);

	publish("transactions", "delete");
	return c.json({ ok: true });
});
