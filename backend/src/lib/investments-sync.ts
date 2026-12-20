/**
 * Keeps holding prices fresh and records the daily portfolio value. Runs
 * every few hours, after a holding is added or changed, and on a read when
 * prices are older than `STALE_MS`.
 */
import { eq, sql } from "drizzle-orm";
import { db } from "../db/client";
import { holdings, investmentSnapshots } from "../db/schema";
import { valuate } from "./investments";
import { today } from "./periods";
import { fetchQuote, toEuros } from "./prices";
import { publish } from "./realtime";

export const STALE_MS = 6 * 60 * 60 * 1000;
const EVERY_MS = 3 * 60 * 60 * 1000;

const pad = (n: number) => `${n}`.padStart(2, "0");
export const todayIso = () => {
	const t = today();
	return `${t.year}-${pad(t.month)}-${pad(t.day)}`;
};

export type HoldingRow = typeof holdings.$inferSelect;

/** Euros per share used for the value: the quote, else the manual price. */
export const priceOf = (h: HoldingRow) =>
	h.priceEur !== null
		? Number(h.priceEur)
		: h.manualPrice !== null
			? Number(h.manualPrice)
			: null;

export const positionOf = (h: HoldingRow) => ({
	quantity: Number(h.quantity),
	avgPrice: h.avgPrice === null ? null : Number(h.avgPrice),
	priceEur: priceOf(h),
	previousEur:
		h.priceEur !== null && h.previousEur !== null
			? Number(h.previousEur)
			: null,
});

/** Fetches one holding's quote and stores it; false when the feed had none. */
export const refreshHolding = async (h: HoldingRow): Promise<boolean> => {
	if (!h.symbol) return false;
	const quote = await fetchQuote(h.symbol);
	if (!quote) return false;
	const day = quote.at.toISOString().slice(0, 10);
	const priceEur = await toEuros(quote.price, quote.currency, day);
	if (priceEur === null) return false;
	const previousEur =
		quote.previous === null
			? null
			: await toEuros(quote.previous, quote.currency, day);
	await db
		.update(holdings)
		.set({
			price: `${quote.price}`,
			priceCurrency: quote.currency,
			priceEur: priceEur.toFixed(6),
			previousEur: previousEur === null ? null : previousEur.toFixed(6),
			priceAt: quote.at,
			// When we last asked, not the quote's time (Friday's all weekend).
			updatedAt: new Date(),
		})
		.where(eq(holdings.id, h.id));
	return true;
};

/** Today's total, written once a day (overwritten by later runs that day). */
export const recordInvestmentSnapshot = async () => {
	const rows = await db.select().from(holdings);
	if (!rows.length) return;
	let value = 0;
	let cost = 0;
	for (const h of rows) {
		const v = valuate(positionOf(h));
		value += v.value ?? 0;
		cost += v.cost ?? 0;
	}
	const date = todayIso();
	await db
		.insert(investmentSnapshots)
		.values({ date, value: value.toFixed(2), cost: cost.toFixed(2) })
		.onConflictDoUpdate({
			target: investmentSnapshots.date,
			set: {
				value: value.toFixed(2),
				cost: cost.toFixed(2),
				updatedAt: new Date(),
			},
		});
};

let running: Promise<number> | null = null;

/** Refreshes every quoted holding; returns how many got a new price. */
export const refreshAll = (): Promise<number> => {
	if (running) return running;
	running = (async () => {
		const rows = await db.select().from(holdings);
		let updated = 0;
		for (const h of rows) if (await refreshHolding(h)) updated++;
		await recordInvestmentSnapshot();
		if (updated) publish("investments", "update");
		return updated;
	})()
		.catch((error) => {
			console.error("investments: refresh failed", error);
			return 0;
		})
		.finally(() => {
			running = null;
		});
	return running;
};

/** True when some quoted holding has no price or one older than `STALE_MS`. */
export const isStale = (rows: HoldingRow[]) =>
	rows.some(
		(h) =>
			h.symbol &&
			(!h.priceAt || Date.now() - h.updatedAt.getTime() > STALE_MS),
	);

export const startInvestmentScheduler = () => {
	if (process.env.INVESTMENTS_SCHEDULER === "off") return;
	setTimeout(() => void refreshAll(), 30_000);
	setInterval(() => void refreshAll(), EVERY_MS);
};

/** Investments' value at each month end, from the daily snapshots. */
export const monthEndInvestments = async (): Promise<Map<string, number>> => {
	const rows = await db
		.select({
			month: sql<string>`to_char(${investmentSnapshots.date}, 'YYYY-MM')`,
			date: investmentSnapshots.date,
			value: investmentSnapshots.value,
		})
		.from(investmentSnapshots);
	const latest = new Map<string, { date: string; value: number }>();
	for (const r of rows) {
		const seen = latest.get(r.month);
		if (!seen || r.date > seen.date)
			latest.set(r.month, { date: r.date, value: Number(r.value) });
	}
	return new Map([...latest].map(([m, v]) => [m, v.value]));
};
