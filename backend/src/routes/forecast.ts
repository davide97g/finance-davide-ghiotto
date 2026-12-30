/**
 * `GET /api/forecast`: what is safe to spend until the end of the month.
 * `/api/subscriptions`: charges that come back on their own, recognised from
 * the ledger and the bank. Maths in `lib/forecast.ts` and `lib/cadence.ts`.
 */
import { and, eq, isNotNull } from "drizzle-orm";
import { Hono } from "hono";
import { db } from "../db/client";
import { bankAccounts, categories, recurring, settings } from "../db/schema";
import { isConfigured } from "../lib/enablebanking";
import { daysInMonth, forecast, type Upcoming } from "../lib/forecast";
import { newId } from "../lib/id";
import { today as todayParts } from "../lib/periods";
import { publish } from "../lib/realtime";
import { runRecurring } from "../lib/recurring";
import { coveredBy, loadRecurring } from "../lib/recurring-events";
import { toRecurring } from "../lib/serialize";

export const forecastRoutes = new Hono();
export const subscriptionRoutes = new Hono();

const pad = (n: number) => `${n}`.padStart(2, "0");
const todayIso = () => {
	const { year, month, day } = todayParts();
	return `${year}-${pad(month)}-${pad(day)}`;
};
const setting = async (key: string) =>
	(await db.select().from(settings).where(eq(settings.key, key)))[0]?.value as
		| Record<string, unknown>
		| undefined;

/** Keys the household said are not subscriptions. */
const ignoredKeys = async () => {
	const keys = (await setting("subscriptions"))?.ignored;
	return new Set(Array.isArray(keys) ? (keys as string[]) : []);
};

forecastRoutes.get("/", async (c) => {
	const today = todayIso();
	const month = today.slice(0, 7);
	const [{ ledger, keys, detected }, templates, cats, budgets, ignored, banks] =
		await Promise.all([
			loadRecurring(today),
			db.select().from(recurring),
			db.select().from(categories),
			setting("budgets"),
			ignoredKeys(),
			isConfigured()
				? db
						.select()
						.from(bankAccounts)
						.where(
							and(
								eq(bankAccounts.enabled, true),
								isNotNull(bankAccounts.balance),
							),
						)
				: [],
		]);
	const excluded = new Set(
		cats.filter((cat) => cat.excludeFromBudget).map((cat) => cat.id),
	);
	const counted = ledger.filter((t) => !excluded.has(t.categoryId));
	const sum = (rows: typeof ledger, type: string) =>
		rows
			.filter((t) => t.type === type)
			.reduce((total, t) => total + Number(t.amount), 0);
	const thisMonth = counted.filter((t) => t.date.startsWith(month));

	const upcoming: Upcoming[] = [];
	const lastDay = daysInMonth(today);
	for (const t of templates) {
		if (!t.active || t.lastPeriod >= month || excluded.has(t.categoryId))
			continue;
		upcoming.push({
			label: t.description,
			date: `${month}-${pad(Math.min(t.dayOfMonth, lastDay))}`,
			amount: Number(t.amount),
			type: t.type,
			categoryId: t.categoryId,
			source: "template",
		});
	}
	const recognised = detected.filter((d) => !ignored.has(d.key));
	for (const d of recognised) {
		if (coveredBy(d, templates)) continue;
		if (d.categoryId && excluded.has(d.categoryId)) continue;
		if (!d.nextDate.startsWith(month)) continue;
		upcoming.push({
			label: d.label,
			// Late but still expected: any day now.
			date: d.nextDate < today ? today : d.nextDate,
			amount: d.amount,
			type: d.type,
			categoryId: d.categoryId,
			source: "detected",
		});
	}

	// Everyday spending per day over the last three full months with data.
	const billKeys = new Set(recognised.map((d) => d.key));
	let everyday = 0;
	let days = 0;
	for (let back = 1; back <= 3; back++) {
		const [y, m] = month.split("-").map(Number);
		const start = new Date(Date.UTC(y, m - 1 - back, 1))
			.toISOString()
			.slice(0, 10);
		const rows = counted.filter((t) => t.date.startsWith(start.slice(0, 7)));
		if (!rows.length) continue;
		days += daysInMonth(start);
		everyday += sum(
			rows.filter((t) => !t.recurringId && !billKeys.has(keys.get(t.id) ?? "")),
			"expense",
		);
	}

	const limit = Number(
		(budgets?.limits as Record<string, number> | undefined)?.total,
	);
	const balances = banks.flatMap((a) =>
		a.balanceEur !== null
			? [Number(a.balanceEur)]
			: (a.currency ?? "EUR") === "EUR"
				? [Number(a.balance)]
				: [],
	);
	return c.json(
		forecast({
			today,
			income: sum(thisMonth, "earning"),
			spent: sum(thisMonth, "expense"),
			upcoming,
			budget: limit > 0 ? limit : null,
			dailyUsual: days ? everyday / days : 0,
			cash: balances.length ? balances.reduce((a, b) => a + b, 0) : null,
		}),
	);
});

const listSubscriptions = async () => {
	const [{ detected }, templates, ignored] = await Promise.all([
		loadRecurring(todayIso()),
		db.select().from(recurring),
		ignoredKeys(),
	]);
	return detected
		.filter((d) => d.type === "expense")
		.map(({ recurringId, ...d }) => ({
			...d,
			yearly: Math.round(((d.amount * 12) / d.everyMonths) * 100) / 100,
			/** The template that logs it, when there is one. */
			templateId: coveredBy({ key: d.key, recurringId }, templates)?.id ?? null,
			ignored: ignored.has(d.key),
		}));
};

subscriptionRoutes.get("/", async (c) => c.json(await listSubscriptions()));

/** "Not a subscription", or back again. */
subscriptionRoutes.post("/ignore", async (c) => {
	const body = await c.req.json<{ key?: string; ignored?: boolean }>();
	if (!body.key || typeof body.ignored !== "boolean")
		return c.json({ error: "key and ignored are required" }, 400);
	const keys = await ignoredKeys();
	if (body.ignored) keys.add(body.key);
	else keys.delete(body.key);
	const value = { ignored: [...keys] };
	await db
		.insert(settings)
		.values({ key: "subscriptions", value, updatedAt: new Date() })
		.onConflictDoUpdate({
			target: settings.key,
			set: { value, updatedAt: new Date() },
		});
	publish("settings", "update");
	return c.json({ ok: true });
});

/** Turns a recognised monthly charge into a recurring template. */
subscriptionRoutes.post("/track", async (c) => {
	const body = await c.req.json<{ key?: string; category?: string }>();
	const item = (await listSubscriptions()).find((s) => s.key === body.key);
	if (!item) return c.json({ error: "not found" }, 404);
	if (item.templateId) return c.json({ error: "already tracked" }, 409);
	if (item.everyMonths !== 1)
		return c.json({ error: "only monthly charges can repeat" }, 400);
	const categoryId = body.category ?? item.categoryId;
	const [category] = await db
		.select()
		.from(categories)
		.where(eq(categories.id, categoryId ?? ""));
	if (category?.type !== "expense")
		return c.json({ error: "an expense category is required" }, 400);
	const [row] = await db
		.insert(recurring)
		.values({
			id: newId(),
			description: item.label,
			amount: item.amount.toFixed(2),
			categoryId: category.id,
			type: "expense",
			dayOfMonth: Number(item.lastDate.slice(8, 10)),
			active: true,
			// Generation resumes from the month after the last charge.
			lastPeriod: item.lastDate.slice(0, 7),
			paidBy: item.paidBy,
			createdAt: Date.now(),
		})
		.returning();
	publish("recurring", "create");
	await runRecurring();
	return c.json(toRecurring(row), 201);
});
