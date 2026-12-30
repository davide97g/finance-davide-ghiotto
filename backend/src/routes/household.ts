/**
 * Who is in the household, and the optional settle-up between them.
 *
 * `settings/household` holds `{ settleUp, settledAt }`. With settle-up on,
 * expenses logged after `settledAt` that name a payer are split evenly;
 * shared ones (`paidBy` empty) and budget-excluded categories stay out.
 */
import { and, asc, eq, gt, isNotNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { db } from "../db/client";
import { categories, settings, transactions, users } from "../db/schema";
import type { SessionUser } from "../lib/auth";
import { publish } from "../lib/realtime";
import { settle } from "../lib/settle";

export const householdRoutes = new Hono<{ Variables: { user: SessionUser } }>();

const KEY = "household";
interface Prefs {
	settleUp: boolean;
	/** Unix ms. */
	settledAt: number;
}

const readPrefs = async (): Promise<Prefs> => {
	const [row] = await db.select().from(settings).where(eq(settings.key, KEY));
	const value = (row?.value ?? {}) as Partial<Prefs>;
	return {
		settleUp: value.settleUp === true,
		settledAt: Number(value.settledAt) || 0,
	};
};

const writePrefs = async (value: Prefs) => {
	await db
		.insert(settings)
		.values({ key: KEY, value, updatedAt: new Date() })
		.onConflictDoUpdate({
			target: settings.key,
			set: { value, updatedAt: new Date() },
		});
	publish("household", "update");
};

const view = async () => {
	const [people, prefs] = await Promise.all([
		db
			.select()
			.from(users)
			// The ledger is family-only: other accounts never see it (web `App.tsx`).
			.where(eq(users.isAdmin, true))
			.orderBy(asc(users.createdAt), asc(users.id)),
		readPrefs(),
	]);
	const members = people.map((u) => ({
		uid: u.id,
		name: u.displayName?.split(" ")[0] || u.email.split("@")[0],
		photoURL: u.photoUrl,
	}));
	if (!prefs.settleUp)
		return {
			members,
			settleUp: false,
			settledAt: null,
			paid: {},
			transfers: [],
		};

	const rows = await db
		.select({
			uid: transactions.paidBy,
			total: sql<string>`sum(${transactions.amount})`,
		})
		.from(transactions)
		.innerJoin(categories, eq(categories.id, transactions.categoryId))
		.where(
			and(
				eq(transactions.type, "expense"),
				eq(categories.excludeFromBudget, false),
				isNotNull(transactions.paidBy),
				gt(transactions.createdAt, prefs.settledAt),
			),
		)
		.groupBy(transactions.paidBy);
	const paid = new Map(members.map((m) => [m.uid, 0]));
	for (const row of rows) if (row.uid) paid.set(row.uid, Number(row.total));
	return {
		members,
		settleUp: true,
		settledAt: prefs.settledAt,
		paid: Object.fromEntries(paid),
		transfers: settle(paid),
	};
};

householdRoutes.get("/", async (c) => c.json(await view()));

/** Turning it on starts counting now, not from years of old expenses. */
householdRoutes.put("/", async (c) => {
	const body = await c.req.json<{ settleUp?: boolean }>();
	if (typeof body.settleUp !== "boolean")
		return c.json({ error: "settleUp must be a boolean" }, 400);
	const prefs = await readPrefs();
	if (prefs.settleUp !== body.settleUp)
		await writePrefs({
			settleUp: body.settleUp,
			settledAt: body.settleUp ? Date.now() : prefs.settledAt,
		});
	return c.json(await view());
});

/** "We're even": the count starts again from here. */
householdRoutes.post("/settle", async (c) => {
	const prefs = await readPrefs();
	if (!prefs.settleUp) return c.json({ error: "settle-up is off" }, 409);
	await writePrefs({ settleUp: true, settledAt: Date.now() });
	return c.json(await view());
});
