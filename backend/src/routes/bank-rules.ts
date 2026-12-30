/** Household rules for the bank inbox, mounted at `/api/bank/rules`. */
import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { db } from "../db/client";
import { bankRules, categories } from "../db/schema";
import { automateInbox } from "../lib/bank-automate";
import { newId } from "../lib/id";
import { publish } from "../lib/realtime";

export const bankRuleRoutes = new Hono();

const view = (row: typeof bankRules.$inferSelect) => ({
	id: row.id,
	pattern: row.pattern,
	type: row.type,
	action: row.action,
	category: row.categoryId,
	tag: row.tagId,
});

bankRuleRoutes.get("/", async (c) => {
	const rows = await db
		.select()
		.from(bankRules)
		.orderBy(desc(bankRules.createdAt));
	return c.json(rows.map(view));
});

/**
 * Creates a rule (or changes the one with the same pattern and type) and
 * applies it to what already waits in the inbox.
 */
bankRuleRoutes.post("/", async (c) => {
	const body = await c.req.json<{
		pattern?: string;
		type?: string;
		action?: string;
		category?: string | null;
		tag?: string | null;
	}>();
	const pattern = body.pattern?.replace(/\s+/g, " ").trim() ?? "";
	if (pattern.length < 3)
		return c.json({ error: "the text must have at least 3 characters" }, 400);
	if (body.type !== "expense" && body.type !== "earning")
		return c.json({ error: "type must be expense or earning" }, 400);
	if (body.action !== "import" && body.action !== "dismiss")
		return c.json({ error: "action must be import or dismiss" }, 400);
	if (body.action === "import") {
		const [category] = await db
			.select({ type: categories.type })
			.from(categories)
			.where(eq(categories.id, body.category ?? ""));
		if (category?.type !== body.type)
			return c.json({ error: "a category of the same type is required" }, 400);
	}
	const values = {
		pattern,
		type: body.type as "expense" | "earning",
		action: body.action,
		categoryId: body.action === "import" ? (body.category ?? null) : null,
		tagId: body.action === "import" ? body.tag || null : null,
	};
	const existing = (await db.select().from(bankRules)).find(
		(r) =>
			r.type === values.type &&
			r.pattern.toLowerCase() === pattern.toLowerCase(),
	);
	const [row] = existing
		? await db
				.update(bankRules)
				.set(values)
				.where(eq(bankRules.id, existing.id))
				.returning()
		: await db
				.insert(bankRules)
				.values({ id: newId(), ...values })
				.returning();
	const applied = await automateInbox();
	publish("bank", "update", c.req.header("X-Client-Id"));
	return c.json(
		{ ...view(row), applied: applied.imported + applied.dismissed },
		201,
	);
});

/** What the rule already did stays; only future movements are affected. */
bankRuleRoutes.delete("/:id", async (c) => {
	const [row] = await db
		.delete(bankRules)
		.where(eq(bankRules.id, c.req.param("id")))
		.returning();
	if (!row) return c.json({ error: "not found" }, 404);
	publish("bank", "update", c.req.header("X-Client-Id"));
	return c.json({ ok: true });
});
