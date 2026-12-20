/**
 * The investments routes of the dev sample backend (`demo.ts`): a few ETFs
 * at two brokers, canned listings, and a deterministic stand-in for the
 * server's Monte Carlo projection. Writes live in memory.
 */
import type { Holding, Listing, Portfolio, Projection } from "./investments";

const pad = (n: number) => String(n).padStart(2, "0");
const round = (n: number) => Math.round(n * 100) / 100;

/** Canned quotes: symbol → listing, with the ISIN it trades under. */
const LISTINGS: (Listing & { isin: string; previous: number })[] = [
	{
		isin: "IE00B3XXRP09",
		symbol: "VUSA.AS",
		name: "Vanguard S&P 500 UCITS ETF USD Dis",
		exchange: "Amsterdam",
		type: "ETF",
		price: 129.349,
		currency: "EUR",
		priceEur: 129.349,
		previous: 128.61,
	},
	{
		isin: "IE00B3XXRP09",
		symbol: "VUSA.L",
		name: "Vanguard S&P 500 UCITS ETF USD Dis",
		exchange: "London",
		type: "ETF",
		price: 10852,
		currency: "GBp",
		priceEur: 129.21,
		previous: 128.4,
	},
	{
		isin: "IE00B3XXRP09",
		symbol: "VUSD.L",
		name: "Vanguard S&P 500 UCITS ETF USD Dis",
		exchange: "London",
		type: "ETF",
		price: 151.62,
		currency: "USD",
		priceEur: 129.3,
		previous: 128.5,
	},
	{
		isin: "IE00B53SZB19",
		symbol: "SXRV.DE",
		name: "iShares NASDAQ 100 UCITS ETF USD (Acc)",
		exchange: "XETRA",
		type: "ETF",
		price: 1490.4,
		currency: "EUR",
		priceEur: 1490.4,
		previous: 1502.95,
	},
	{
		isin: "IE00B53SZB19",
		symbol: "CNDX.L",
		name: "iShares NASDAQ 100 UCITS ETF USD (Acc)",
		exchange: "London",
		type: "ETF",
		price: 1747.12,
		currency: "USD",
		priceEur: 1489.9,
		previous: 1500.1,
	},
	{
		isin: "IE00BK5BQT80",
		symbol: "VWCE.DE",
		name: "Vanguard FTSE All-World UCITS ETF USD (Acc)",
		exchange: "XETRA",
		type: "ETF",
		price: 169.28,
		currency: "EUR",
		priceEur: 169.28,
		previous: 168.74,
	},
	{
		isin: "IE00BK5BQT80",
		symbol: "VWRA.L",
		name: "Vanguard FTSE All-World UCITS ETF USD (Acc)",
		exchange: "London",
		type: "ETF",
		price: 198.5,
		currency: "USD",
		priceEur: 169.27,
		previous: 168.7,
	},
	{
		isin: "IE00B4L5Y983",
		symbol: "EUNL.DE",
		name: "iShares Core MSCI World UCITS ETF USD (Acc)",
		exchange: "XETRA",
		type: "ETF",
		price: 108.66,
		currency: "EUR",
		priceEur: 108.66,
		previous: 108.2,
	},
	{
		isin: "US0378331005",
		symbol: "AAPL",
		name: "Apple Inc.",
		exchange: "NASDAQ",
		type: "Equity",
		price: 271.4,
		currency: "USD",
		priceEur: 231.45,
		previous: 233.1,
	},
];

interface DemoHolding {
	id: string;
	ownerId: string | null;
	broker: string;
	name: string;
	isin: string | null;
	symbol: string | null;
	quantity: number;
	avgPrice: number | null;
	manualPrice: number | null;
}

let holdings: DemoHolding[] = [
	{
		id: "h1",
		ownerId: null,
		broker: "Degiro",
		name: "Vanguard S&P 500 UCITS ETF USD Dis",
		isin: "IE00B3XXRP09",
		symbol: "VUSA.AS",
		quantity: 200,
		avgPrice: 72.1434,
		manualPrice: null,
	},
	{
		id: "h2",
		ownerId: null,
		broker: "Degiro",
		name: "iShares NASDAQ 100 UCITS ETF USD (Acc)",
		isin: "IE00B53SZB19",
		symbol: "SXRV.DE",
		quantity: 5,
		avgPrice: 636.122,
		manualPrice: null,
	},
	{
		id: "h3",
		ownerId: null,
		broker: "Trade Republic",
		name: "iShares NASDAQ 100 UCITS ETF USD (Acc)",
		isin: "IE00B53SZB19",
		symbol: "SXRV.DE",
		quantity: 2.558728,
		avgPrice: 1185.22,
		manualPrice: null,
	},
	{
		id: "h4",
		ownerId: null,
		broker: "Trade Republic",
		name: "Vanguard FTSE All-World UCITS ETF USD (Acc)",
		isin: "IE00BK5BQT80",
		symbol: "VWCE.DE",
		quantity: 25.810977,
		avgPrice: 141.03,
		manualPrice: null,
	},
];

/** Prices "fetched" at 17:35 today (or yesterday before then). */
const priceAt = (() => {
	const d = new Date();
	d.setHours(17, 35, 0, 0);
	if (d.getTime() > Date.now()) d.setDate(d.getDate() - 1);
	return d.toISOString();
})();

const quoteOf = (symbol: string | null) =>
	symbol ? LISTINGS.find((l) => l.symbol === symbol) : undefined;

function serialize(h: DemoHolding): Holding {
	const quote = quoteOf(h.symbol);
	const priceEur = quote?.priceEur ?? h.manualPrice ?? null;
	const value = priceEur === null ? null : round(h.quantity * priceEur);
	const cost = h.avgPrice === null ? null : round(h.quantity * h.avgPrice);
	const gain = value !== null && cost !== null ? round(value - cost) : null;
	return {
		...h,
		price: quote?.price ?? null,
		priceCurrency: quote?.currency ?? null,
		priceEur,
		priceAt: quote ? priceAt : null,
		priceSource: quote ? "quote" : h.manualPrice !== null ? "manual" : "none",
		value,
		cost,
		gain,
		gainPct: gain !== null && cost ? gain / cost : null,
		day:
			quote && quote.priceEur !== null
				? round(
						h.quantity *
							(quote.priceEur -
								quote.previous * (quote.priceEur / (quote.price ?? 1))),
					)
				: null,
	};
}

export function demoPortfolio(): Portfolio {
	const items = holdings
		.map(serialize)
		.sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
	let value = 0;
	let cost = 0;
	let costKnown = 0;
	let day = 0;
	const brokers = new Map<string, { value: number; cost: number }>();
	for (const h of items) {
		value += h.value ?? 0;
		day += h.day ?? 0;
		if (h.cost !== null && h.value !== null) {
			cost += h.cost;
			costKnown += h.value;
		}
		const b = brokers.get(h.broker) ?? { value: 0, cost: 0 };
		b.value += h.value ?? 0;
		b.cost += h.cost ?? 0;
		brokers.set(h.broker, b);
	}
	const gain = costKnown - cost;
	return {
		asOf: items.some((h) => h.priceAt) ? priceAt : null,
		totals: {
			value: round(value),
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
}

export const demoInvestmentsTotal = () => demoPortfolio().totals.value;

/** Standard normal CDF (Abramowitz–Stegun). */
function phi(x: number) {
	const t = 1 / (1 + 0.2316419 * Math.abs(x));
	const d = 0.3989423 * Math.exp((-x * x) / 2);
	const p =
		d *
		t *
		(0.3193815 +
			t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
	return x > 0 ? 1 - p : p;
}

const addMonths = (month: string, n: number) => {
	const [y, m] = month.split("-").map(Number);
	const i = y * 12 + (m - 1) + n;
	return `${Math.floor(i / 12)}-${pad((i % 12) + 1)}`;
};

/**
 * Median: today's value compounding at `rate` plus the monthly additions;
 * bands: median × exp(±z·σ·√t). Deflated like the server's.
 */
export function demoProjection(
	q: URLSearchParams,
	goal: Record<string, unknown>,
	cash: number,
): Projection {
	const num = (key: string, fallback: number) => {
		const v = Number(q.get(key));
		return q.get(key) !== null && Number.isFinite(v) ? v : fallback;
	};
	const monthly = Math.max(0, num("monthly", 0));
	const rate = num("rate", 0.06);
	const years = Math.round(Math.min(Math.max(num("years", 20), 1), 40));
	const inflation = num("inflation", 0);
	const sigma = 0.15;
	const start = demoInvestmentsTotal();
	const now = new Date();
	const current = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
	const growth = (1 + rate) ** (1 / 12);
	const z10 = 1.2816;
	const z25 = 0.6745;
	const points: Projection["points"] = [];
	let median = start;
	for (let offset = 0; offset <= years * 12; offset++) {
		if (offset > 0) median = median * growth + monthly;
		const t = offset / 12;
		const spread = sigma * Math.sqrt(t);
		const d = (1 + inflation) ** t;
		const at = (z: number) => round((median * Math.exp(z * spread)) / d);
		points.push({
			offset,
			month: addMonths(current, offset),
			p10: at(-z10),
			p25: at(-z25),
			p50: round(median / d),
			p75: at(z25),
			p90: at(z10),
			contributed: round(start + monthly * offset),
		});
	}

	let goalOut: Projection["goal"] = null;
	const amount = Number(goal.amount);
	if (amount > 0) {
		const needed = amount - cash;
		const hit = points.find((p) => p.p50 >= needed);
		let probability: number | null = null;
		if (typeof goal.date === "string") {
			const [gy, gm] = goal.date.split("-").map(Number);
			const offset = Math.min(
				gy * 12 + gm - (now.getFullYear() * 12 + now.getMonth() + 1),
				years * 12,
			);
			const p = points[Math.max(offset, 0)];
			const spread = sigma * Math.sqrt(Math.max(p.offset, 1) / 12);
			probability =
				needed <= 0 ? 1 : phi(Math.log(p.p50 / needed) / spread || 0);
		}
		goalOut = {
			amount,
			date: typeof goal.date === "string" ? goal.date : null,
			label: typeof goal.label === "string" ? goal.label : null,
			cash: round(cash),
			medianMonth: hit ? hit.month : null,
			probability,
		};
	}

	return {
		start: round(start),
		monthly,
		rate,
		years,
		inflation,
		volatility: sigma,
		volatilitySource: "history",
		historyMonths: 120,
		pastReturn: 0.112,
		points,
		goal: goalOut,
	};
}

let prefs: Record<string, unknown> | null = null;

/** Answers `/investments*` and `/settings/investing`; undefined for any other path. */
export function demoInvestments(
	method: string,
	path: string,
	q: URLSearchParams,
	b: Record<string, unknown>,
	goal: Record<string, unknown>,
	cash: number,
): unknown {
	if (path === "/settings/investing") {
		if (method === "PUT") prefs = b;
		return prefs;
	}
	if (path === "/investments" && method === "GET") return demoPortfolio();
	if (path === "/investments/refresh")
		return {
			updated: holdings.filter((h) => h.symbol).length,
			...demoPortfolio(),
		};
	if (path === "/investments/lookup") {
		const text = (q.get("q") ?? "").trim().toLowerCase();
		if (text.length < 2) return { results: [] };
		return {
			results: LISTINGS.filter(
				(l) =>
					l.isin.toLowerCase() === text ||
					l.symbol.toLowerCase().startsWith(text) ||
					l.name.toLowerCase().includes(text),
			).map(({ isin: _isin, previous: _previous, ...l }) => l),
		};
	}
	if (path === "/investments/projection") return demoProjection(q, goal, cash);
	const fields = (body: Record<string, unknown>) => {
		const out: Partial<DemoHolding> = {};
		for (const key of [
			"broker",
			"name",
			"isin",
			"symbol",
			"quantity",
			"avgPrice",
			"manualPrice",
			"ownerId",
		] as const)
			if (key in body) (out as Record<string, unknown>)[key] = body[key];
		return out;
	};
	if (path === "/investments" && method === "POST") {
		const row: DemoHolding = {
			id: `h${Date.now()}`,
			ownerId: null,
			broker: "",
			name: "",
			isin: null,
			symbol: null,
			quantity: 0,
			avgPrice: null,
			manualPrice: null,
			...fields(b),
		};
		holdings = [...holdings, row];
		return serialize(row);
	}
	const one = path.match(/^\/investments\/([^/]+)$/);
	if (one && method === "PUT") {
		holdings = holdings.map((h) =>
			h.id === one[1] ? { ...h, ...fields(b) } : h,
		);
		const row = holdings.find((h) => h.id === one[1]);
		return row ? serialize(row) : {};
	}
	if (one && method === "DELETE") {
		holdings = holdings.filter((h) => h.id !== one[1]);
		return { ok: true };
	}
	return undefined;
}
