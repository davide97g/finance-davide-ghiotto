/**
 * Investments typed in by hand, priced from a public quote feed.
 *
 * GET    /api/investments              holdings, totals, split by broker
 * POST   /api/investments              add a holding
 * PUT    /api/investments/:id          change one (any subset of fields)
 * DELETE /api/investments/:id
 * POST   /api/investments/refresh      fetch prices now
 * GET    /api/investments/lookup?q=    listings for an ISIN, ticker or name
 * GET    /api/investments/projection   Monte Carlo of the portfolio, see below
 *
 * Projection settings the household saves live in `settings/investing`
 * (`{ monthly, rate, years, inflation }`), read here when a query leaves
 * them out.
 */
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { db } from "../db/client";
import { holdings, settings, users } from "../db/schema";
import { newId } from "../lib/id";
import { mixStats, project, valuate } from "../lib/investments";
import {
	type HoldingRow,
	isStale,
	positionOf,
	priceOf,
	recordInvestmentSnapshot,
	refreshAll,
	refreshHolding,
	todayIso,
} from "../lib/investments-sync";
import { addMonths, periodOf } from "../lib/networth";
import { ISIN, lookup, monthlyHistory } from "../lib/prices";
import { publish } from "../lib/realtime";
import { cashSeries } from "./networth";

export const investmentRoutes = new Hono();

const round = (n: number) => Math.round(n * 100) / 100;

const serialize = (h: HoldingRow) => {
	const v = valuate(positionOf(h));
	return {
		id: h.id,
		ownerId: h.ownerId,
		broker: h.broker,
		name: h.name,
		isin: h.isin,
		symbol: h.symbol,
		quantity: Number(h.quantity),
		avgPrice: h.avgPrice === null ? null : Number(h.avgPrice),
		manualPrice: h.manualPrice === null ? null : Number(h.manualPrice),
		price: h.price === null ? null : Number(h.price),
		priceCurrency: h.priceCurrency,
		/** Euros per share actually used: the quote, else the manual price. */
		priceEur: priceOf(h),
		priceAt: h.priceAt?.toISOString() ?? null,
		/** "quote" | "manual" | "none" */
		priceSource:
			h.priceEur !== null
				? "quote"
				: h.manualPrice !== null
					? "manual"
					: "none",
		...v,
	};
};

const sortRows = (rows: HoldingRow[]) =>
	rows.sort(
		(a, b) =>
			(valuate(positionOf(b)).value ?? 0) - (valuate(positionOf(a)).value ?? 0),
	);

const portfolio = (rows: HoldingRow[]) => {
	const items = sortRows(rows).map(serialize);
	let value = 0;
	let cost = 0;
	let day = 0;
	let costKnown = 0;
	for (const h of items) {
		value += h.value ?? 0;
		day += h.day ?? 0;
		if (h.cost !== null && h.value !== null) {
			cost += h.cost;
			costKnown += h.value;
		}
	}
	const brokers = new Map<string, { value: number; cost: number }>();
	for (const h of items) {
		const b = brokers.get(h.broker) ?? { value: 0, cost: 0 };
		b.value += h.value ?? 0;
		b.cost += h.cost ?? 0;
		brokers.set(h.broker, b);
	}
	const gain = costKnown - cost;
	const asOf = items
		.map((h) => h.priceAt)
		.filter((d): d is string => !!d)
		.sort()
		.at(-1);
	return {
		asOf: asOf ?? null,
		totals: {
			value: round(value),
			/** Cost of the holdings with an average price. */
			cost: round(cost),
			gain: round(gain),
			gainPct: cost ? gain / cost : null,
			day: round(day),
			dayPct: value - day ? day / (value - day) : null,
		},
		brokers: [...brokers]
			.map(([broker, b]) => ({
				broker,
				value: round(b.value),
				cost: round(b.cost),
				gain: round(b.value - b.cost),
			}))
			.sort((a, b) => b.value - a.value),
		holdings: items,
	};
};

investmentRoutes.get("/", async (c) => {
	let rows = await db.select().from(holdings);
	if (isStale(rows)) {
		// Wait a little for fresh prices, else answer with the stored ones.
		await Promise.race([refreshAll(), new Promise((r) => setTimeout(r, 4000))]);
		rows = await db.select().from(holdings);
	}
	return c.json(portfolio(rows));
});

investmentRoutes.post("/refresh", async (c) => {
	const updated = await refreshAll();
	return c.json({ updated, ...portfolio(await db.select().from(holdings)) });
});

investmentRoutes.get("/lookup", async (c) => {
	const q = c.req.query("q") ?? "";
	return c.json({ results: await lookup(q) });
});

type Body = Partial<{
	broker: string;
	name: string;
	isin: string | null;
	symbol: string | null;
	quantity: number;
	avgPrice: number | null;
	manualPrice: number | null;
	ownerId: string | null;
}>;

const number = (v: unknown) =>
	typeof v === "number" && Number.isFinite(v) ? v : undefined;

/** Validated column values for the fields present in `body`. */
const columns = async (body: Body) => {
	const out: Partial<typeof holdings.$inferInsert> = {};
	const text = (v: unknown, max: number) =>
		typeof v === "string" && v.trim() && v.trim().length <= max
			? v.trim()
			: undefined;
	if ("broker" in body) {
		const v = text(body.broker, 60);
		if (!v) return "broker required";
		out.broker = v;
	}
	if ("name" in body) {
		const v = text(body.name, 120);
		if (!v) return "name required";
		out.name = v;
	}
	if ("isin" in body) {
		const v = body.isin ? body.isin.trim().toUpperCase() : null;
		if (v && !ISIN.test(v)) return "isin invalid";
		out.isin = v;
	}
	if ("symbol" in body) {
		const v = body.symbol ? body.symbol.trim().toUpperCase() : null;
		if (v && !/^[A-Z0-9.^=-]{1,20}$/.test(v)) return "symbol invalid";
		out.symbol = v;
	}
	if ("quantity" in body) {
		const v = number(body.quantity);
		if (v === undefined || v < 0) return "quantity invalid";
		out.quantity = `${v}`;
	}
	for (const key of ["avgPrice", "manualPrice"] as const)
		if (key in body) {
			if (body[key] === null) {
				out[key] = null;
				continue;
			}
			const v = number(body[key]);
			if (v === undefined || v < 0) return `${key} invalid`;
			out[key] = `${v}`;
		}
	if ("ownerId" in body) {
		if (body.ownerId) {
			const [u] = await db
				.select({ id: users.id })
				.from(users)
				.where(eq(users.id, body.ownerId));
			if (!u) return "owner unknown";
		}
		out.ownerId = body.ownerId || null;
	}
	return out;
};

investmentRoutes.post("/", async (c) => {
	const body = (await c.req.json().catch(() => null)) as Body | null;
	if (!body) return c.json({ error: "invalid body" }, 400);
	const values = await columns(body);
	if (typeof values === "string") return c.json({ error: values }, 400);
	if (!values.broker || !values.name || values.quantity === undefined)
		return c.json({ error: "broker, name and quantity required" }, 400);
	const [row] = await db
		.insert(holdings)
		.values({
			...(values as typeof holdings.$inferInsert),
			id: newId(),
		})
		.returning();
	await refreshHolding(row);
	await recordInvestmentSnapshot();
	publish("investments", "create", c.req.header("X-Client-Id"));
	const [fresh] = await db
		.select()
		.from(holdings)
		.where(eq(holdings.id, row.id));
	return c.json(serialize(fresh), 201);
});

investmentRoutes.put("/:id", async (c) => {
	const id = c.req.param("id");
	const body = (await c.req.json().catch(() => null)) as Body | null;
	if (!body) return c.json({ error: "invalid body" }, 400);
	const values = await columns(body);
	if (typeof values === "string") return c.json({ error: values }, 400);
	const symbolChanged = "symbol" in values;
	const [row] = await db
		.update(holdings)
		.set({
			...values,
			// A new symbol drops the old quote until the new one arrives.
			...(symbolChanged
				? { price: null, priceEur: null, previousEur: null, priceAt: null }
				: {}),
			updatedAt: new Date(),
		})
		.where(eq(holdings.id, id))
		.returning();
	if (!row) return c.json({ error: "not found" }, 404);
	if (symbolChanged || !row.priceAt) await refreshHolding(row);
	await recordInvestmentSnapshot();
	publish("investments", "update", c.req.header("X-Client-Id"));
	const [fresh] = await db.select().from(holdings).where(eq(holdings.id, id));
	return c.json(serialize(fresh));
});

investmentRoutes.delete("/:id", async (c) => {
	const [row] = await db
		.delete(holdings)
		.where(eq(holdings.id, c.req.param("id")))
		.returning();
	if (!row) return c.json({ error: "not found" }, 404);
	await recordInvestmentSnapshot();
	publish("investments", "delete", c.req.header("X-Client-Id"));
	return c.json({ ok: true });
});

/** Monthly closes per symbol, kept a day: they only feed the volatility. */
const historyCache = new Map<
	string,
	{ at: number; closes: { month: string; close: number }[] }
>();
const historyOf = async (symbol: string) => {
	const hit = historyCache.get(symbol);
	if (hit && Date.now() - hit.at < 24 * 60 * 60 * 1000) return hit.closes;
	const closes = await monthlyHistory(symbol);
	if (closes.length) historyCache.set(symbol, { at: Date.now(), closes });
	return closes;
};

const DEFAULTS = { monthly: 0, rate: 0.06, years: 20, inflation: 0 };
const DEFAULT_VOLATILITY = 0.15;

const clamp = (v: number, lo: number, hi: number) =>
	Math.min(Math.max(v, lo), hi);

/**
 * `GET /api/investments/projection?monthly=&rate=&years=&inflation=`
 *
 * Starts from today's portfolio value, adds `monthly` at each month end and
 * draws 2000 paths whose yearly mean return is `rate`; the spread is the
 * current mix's volatility over up to 10 years of month-end prices (15% when
 * there is too little history). With a savings goal, it also says when the
 * median path plus today's cash (held flat) reaches it, and how likely that
 * is by the goal's date.
 */
investmentRoutes.get("/projection", async (c) => {
	const [saved] = await db
		.select()
		.from(settings)
		.where(eq(settings.key, "investing"));
	const prefs = {
		...DEFAULTS,
		...((saved?.value as object) ?? {}),
	} as typeof DEFAULTS;
	const q = (key: keyof typeof DEFAULTS) => {
		const raw = c.req.query(key);
		const v = raw === undefined || raw === "" ? Number.NaN : Number(raw);
		return Number.isFinite(v) ? v : Number(prefs[key]);
	};
	const monthly = clamp(q("monthly"), 0, 1_000_000);
	const rate = clamp(q("rate"), -0.1, 0.2);
	const years = Math.round(clamp(q("years"), 1, 40));
	const inflation = clamp(q("inflation"), 0, 0.1);

	const rows = await db.select().from(holdings);
	const items = rows.map((h) => ({
		h,
		value: valuate(positionOf(h)).value ?? 0,
	}));
	const start = items.reduce((s, i) => s + i.value, 0);

	const histories = await Promise.all(
		items
			.filter((i) => i.h.symbol && i.value > 0)
			.map(async (i) => ({
				weight: i.value,
				closes: await historyOf(i.h.symbol as string),
			})),
	);
	// Positions without a quote history count as part of the mix's weight
	// only through those that have one.
	const stats = mixStats(histories);
	const volatility = stats
		? clamp(stats.volatility, 0.03, 0.6)
		: DEFAULT_VOLATILITY;

	const months = years * 12;
	const { points, reach } = project({
		start,
		monthly,
		rate,
		volatility,
		months,
		inflation,
	});
	const now = periodOf(todayIso());

	const [goalRow] = await db
		.select()
		.from(settings)
		.where(eq(settings.key, "goal"));
	const goalValue = goalRow?.value as
		| { amount?: number; date?: string; label?: string }
		| undefined;
	let goal = null;
	let cash: number | null = null;
	if (goalValue?.amount && goalValue.amount > 0) {
		cash = (await cashSeries(2)).current;
		const needed = goalValue.amount - cash;
		const hit = points.find((p) => p.p50 >= needed);
		let byDate: number | null = null;
		if (goalValue.date) {
			const [gy, gm] = goalValue.date.split("-").map(Number);
			const [ny, nm] = now.split("-").map(Number);
			const offset = gy * 12 + gm - (ny * 12 + nm);
			byDate = offset < 0 ? null : reach(needed, Math.min(offset, months));
		}
		goal = {
			amount: goalValue.amount,
			date: goalValue.date ?? null,
			label: goalValue.label ?? null,
			cash: round(cash),
			/** The month the median path (plus today's cash) gets there; null past the horizon. */
			medianMonth: hit ? addMonths(now, hit.offset) : null,
			/** Share of paths there by the goal's date (or the horizon, if sooner). */
			probability: byDate,
		};
	}

	return c.json({
		start: round(start),
		monthly,
		rate,
		years,
		inflation,
		volatility,
		volatilitySource: stats ? "history" : "default",
		historyMonths: stats?.months ?? 0,
		/** Yearly return of today's mix over that history: context, not a promise. */
		pastReturn: stats?.pastReturn ?? null,
		points: points.map((p) => ({ ...p, month: addMonths(now, p.offset) })),
		goal,
	});
});
