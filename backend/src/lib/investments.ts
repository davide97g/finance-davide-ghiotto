/**
 * Investment maths, free of the database so it can be tested alone: what a
 * position is worth, how much the current mix has moved in the past, and a
 * Monte Carlo projection of where it could go.
 *
 * The projection is an illustration, not a forecast: the expected return is
 * the user's assumption (default 6% a year), only the spread comes from the
 * holdings' own history.
 */

export interface Position {
	quantity: number;
	avgPrice: number | null;
	/** Euros per share: the quote, else the manual price. */
	priceEur: number | null;
	previousEur: number | null;
}

const round = (n: number) => Math.round(n * 100) / 100;

export const valuate = (p: Position) => {
	const value = p.priceEur === null ? null : round(p.quantity * p.priceEur);
	const cost = p.avgPrice === null ? null : round(p.quantity * p.avgPrice);
	const gain = value !== null && cost !== null ? round(value - cost) : null;
	const day =
		p.priceEur !== null && p.previousEur !== null
			? round(p.quantity * (p.priceEur - p.previousEur))
			: null;
	return {
		value,
		cost,
		gain,
		gainPct: gain !== null && cost ? gain / cost : null,
		day,
	};
};

export interface History {
	/** Today's value of the position: its weight in the mix. */
	weight: number;
	/** Month-end closes in euros, oldest first. */
	closes: { month: string; close: number }[];
}

/**
 * Annualised volatility and return of today's mix over the months every
 * position has a price for (the youngest fund sets the window).
 */
export const mixStats = (
	histories: History[],
): { volatility: number; pastReturn: number; months: number } | null => {
	const usable = histories.filter((h) => h.weight > 0 && h.closes.length > 1);
	if (!usable.length) return null;
	const total = usable.reduce((s, h) => s + h.weight, 0);
	const maps = usable.map(
		(h) => new Map(h.closes.map((c) => [c.month, c.close])),
	);
	const months = [...maps[0].keys()]
		.filter((m) => maps.every((map) => map.has(m)))
		.sort();
	if (months.length < 13) return null;
	const returns: number[] = [];
	for (let i = 1; i < months.length; i++) {
		let r = 0;
		usable.forEach((h, k) => {
			const a = maps[k].get(months[i - 1]) as number;
			const b = maps[k].get(months[i]) as number;
			r += (h.weight / total) * (b / a - 1);
		});
		returns.push(r);
	}
	const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
	const variance =
		returns.reduce((s, r) => s + (r - mean) ** 2, 0) / (returns.length - 1);
	const growth = returns.reduce((g, r) => g * (1 + r), 1);
	return {
		volatility: Math.sqrt(variance) * Math.sqrt(12),
		pastReturn: growth ** (12 / returns.length) - 1,
		months: returns.length,
	};
};

/** Deterministic PRNG, so the same inputs draw the same chart. */
const mulberry32 = (seed: number) => () => {
	seed = (seed + 0x6d2b79f5) | 0;
	let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
	t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const normal = (random: () => number) => {
	const u = Math.max(random(), 1e-12);
	return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
};

export interface ProjectionInput {
	start: number;
	/** Added at the end of every month. */
	monthly: number;
	/** Expected yearly return, e.g. 0.06. */
	rate: number;
	/** Yearly volatility, e.g. 0.16. */
	volatility: number;
	months: number;
	/** Yearly inflation to express results in today's euros; 0 = nominal. */
	inflation?: number;
	paths?: number;
	seed?: number;
}

export interface ProjectionPoint {
	/** Months from now. */
	offset: number;
	p10: number;
	p25: number;
	p50: number;
	p75: number;
	p90: number;
	/** Start plus every contribution so far. */
	contributed: number;
}

const percentile = (sorted: Float64Array, q: number) => {
	const index = (sorted.length - 1) * q;
	const lo = Math.floor(index);
	const hi = Math.ceil(index);
	return sorted[lo] + (sorted[hi] - sorted[lo]) * (index - lo);
};

/**
 * Log-normal monthly returns whose mean compounds to `rate` a year. Returns
 * one point per month (offset 0 = today) and, for `reach`, the share of
 * paths at or above an amount at a given month.
 */
export const project = (input: ProjectionInput) => {
	const paths = input.paths ?? 2000;
	const months = Math.max(1, Math.round(input.months));
	const sigma = input.volatility / Math.sqrt(12);
	const mu = Math.log(1 + input.rate) / 12 - (sigma * sigma) / 2;
	const random = mulberry32(input.seed ?? 42);
	const values = new Float64Array(paths * months);
	for (let p = 0; p < paths; p++) {
		let v = input.start;
		for (let m = 0; m < months; m++) {
			v = v * Math.exp(mu + sigma * normal(random)) + input.monthly;
			values[m * paths + p] = v;
		}
	}
	const deflate = (m: number) => (1 + (input.inflation ?? 0)) ** (m / 12);
	const points: ProjectionPoint[] = [
		{
			offset: 0,
			p10: round(input.start),
			p25: round(input.start),
			p50: round(input.start),
			p75: round(input.start),
			p90: round(input.start),
			contributed: round(input.start),
		},
	];
	for (let m = 0; m < months; m++) {
		const slice = values.slice(m * paths, (m + 1) * paths).sort();
		const d = deflate(m + 1);
		points.push({
			offset: m + 1,
			p10: round(percentile(slice, 0.1) / d),
			p25: round(percentile(slice, 0.25) / d),
			p50: round(percentile(slice, 0.5) / d),
			p75: round(percentile(slice, 0.75) / d),
			p90: round(percentile(slice, 0.9) / d),
			contributed: round(input.start + input.monthly * (m + 1)),
		});
	}
	/** Share of paths worth at least `amount` (today's euros) after `offset` months. */
	const reach = (amount: number, offset: number) => {
		if (offset <= 0) return input.start >= amount ? 1 : 0;
		const m = Math.min(offset, months) - 1;
		const target = amount * deflate(m + 1);
		let hits = 0;
		for (let p = 0; p < paths; p++) if (values[m * paths + p] >= target) hits++;
		return hits / paths;
	};
	return { points, reach };
};
