/**
 * Security prices from Yahoo Finance's public chart and search endpoints (no
 * key, unofficial: if they stop answering, holdings keep their last price and
 * `manualPrice` still works). Prices are converted to euros with the ECB
 * reference rates in `fx.ts`.
 */
import { ecbRate } from "./fx";

const CHART =
	process.env.QUOTES_CHART_URL ??
	"https://query1.finance.yahoo.com/v8/finance/chart";
const SEARCH =
	process.env.QUOTES_SEARCH_URL ??
	"https://query2.finance.yahoo.com/v1/finance/search";
const HEADERS = { "User-Agent": "Mozilla/5.0 (finance household app)" };

export interface Quote {
	symbol: string;
	/** In `currency`, pence already turned into pounds. */
	price: number;
	currency: string;
	/** The close before `price`, same currency; null when unknown. */
	previous: number | null;
	at: Date;
	name: string | null;
	exchange: string | null;
}

/** London quotes some lines in pence. */
export const normalizeCurrency = (
	value: number,
	currency: string,
): { value: number; currency: string } =>
	currency === "GBp" || currency === "GBX"
		? { value: value / 100, currency: "GBP" }
		: { value, currency: currency.toUpperCase() };

interface ChartResult {
	meta: {
		symbol: string;
		currency?: string;
		regularMarketPrice?: number;
		regularMarketTime?: number;
		chartPreviousClose?: number;
		longName?: string;
		shortName?: string;
		fullExchangeName?: string;
		exchangeName?: string;
	};
	timestamp?: number[];
	indicators: {
		quote: { close?: (number | null)[] }[];
		adjclose?: { adjclose?: (number | null)[] }[];
	};
}

const chart = async (
	symbol: string,
	range: string,
	interval: string,
): Promise<ChartResult | null> => {
	const url = `${CHART}/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`;
	const response = await fetch(url, {
		headers: HEADERS,
		signal: AbortSignal.timeout(15_000),
	});
	if (!response.ok) return null;
	const body = (await response.json()) as {
		chart?: { result?: ChartResult[] | null };
	};
	return body.chart?.result?.[0] ?? null;
};

/** Pure: a `Quote` out of a 5-day daily chart. */
export const quoteFromChart = (result: ChartResult): Quote | null => {
	const { meta } = result;
	if (!meta.currency || typeof meta.regularMarketPrice !== "number")
		return null;
	const price = normalizeCurrency(meta.regularMarketPrice, meta.currency);
	// The previous session: the last close dated before the latest price's
	// day. (The feed often leaves the running session's close empty, so
	// "the second to last close" would skip a day.)
	const at = meta.regularMarketTime ?? Date.now() / 1000;
	const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
	const closes = result.indicators.quote[0]?.close ?? [];
	let raw: number | undefined;
	(result.timestamp ?? []).forEach((t, i) => {
		const c = closes[i];
		if (typeof c === "number" && day(t) < day(at)) raw = c;
	});
	raw ??= meta.chartPreviousClose;
	const previous =
		typeof raw === "number"
			? normalizeCurrency(raw, meta.currency).value
			: null;
	return {
		symbol: meta.symbol,
		price: price.value,
		currency: price.currency,
		previous,
		at: new Date(at * 1000),
		name: meta.longName ?? meta.shortName ?? null,
		exchange: meta.fullExchangeName ?? meta.exchangeName ?? null,
	};
};

export const fetchQuote = async (symbol: string): Promise<Quote | null> => {
	try {
		const result = await chart(symbol, "5d", "1d");
		return result ? quoteFromChart(result) : null;
	} catch (error) {
		console.error(`prices: ${symbol} failed`, error);
		return null;
	}
};

/** Euros for one unit of `currency` on `day` (`YYYY-MM-DD`), or null. */
export const toEuros = async (
	value: number,
	currency: string,
	day: string,
): Promise<number | null> => {
	if (currency === "EUR") return value;
	const rate = await ecbRate(currency, day);
	return rate ? value / rate : null;
};

/** Month-end closes (dividends reinvested where the feed adjusts), in euros. */
export const monthlyHistory = async (
	symbol: string,
	years = 10,
): Promise<{ month: string; close: number }[]> => {
	const result = await chart(symbol, `${years}y`, "1mo").catch(() => null);
	if (!result?.timestamp || !result.meta.currency) return [];
	const closes =
		result.indicators.adjclose?.[0]?.adjclose ??
		result.indicators.quote[0]?.close ??
		[];
	const points: { month: string; close: number }[] = [];
	for (let i = 0; i < result.timestamp.length; i++) {
		const raw = closes[i];
		if (typeof raw !== "number") continue;
		const day = new Date(result.timestamp[i] * 1000).toISOString().slice(0, 10);
		const native = normalizeCurrency(raw, result.meta.currency);
		const euros = await toEuros(native.value, native.currency, day);
		if (euros !== null) points.push({ month: day.slice(0, 7), close: euros });
	}
	// The feed may repeat the running month; keep its latest value.
	const byMonth = new Map(points.map((p) => [p.month, p.close]));
	return [...byMonth.entries()].map(([month, close]) => ({ month, close }));
};

export interface Candidate {
	symbol: string;
	name: string;
	exchange: string | null;
	type: string | null;
	price: number | null;
	currency: string | null;
	priceEur: number | null;
}

/** Exchanges quoting in euros first, so the default pick needs no conversion. */
const EURO_EXCHANGES = new Set([
	"GER",
	"AMS",
	"MIL",
	"PAR",
	"BRU",
	"MCE",
	"VIE",
	"FRA",
	"DUS",
	"HAM",
	"MUN",
	"STU",
	"BER",
	"LIS",
	"DXE",
]);

interface SearchQuote {
	symbol?: string;
	exchange?: string;
	quoteType?: string;
	longname?: string;
	shortname?: string;
}

const search = async (q: string): Promise<SearchQuote[]> => {
	const url = `${SEARCH}?q=${encodeURIComponent(q)}&quotesCount=10&newsCount=0`;
	const response = await fetch(url, {
		headers: HEADERS,
		signal: AbortSignal.timeout(15_000),
	}).catch(() => null);
	if (!response?.ok) return [];
	const body = (await response.json()) as { quotes?: SearchQuote[] };
	return (body.quotes ?? []).filter((r) => r.symbol);
};

export const ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/;

/**
 * Listings for an ISIN, ticker or name, euro exchanges first, each with its
 * current price. An ISIN often finds a single foreign listing: its name is
 * searched again to find the others.
 */
export const lookup = async (query: string): Promise<Candidate[]> => {
	const q = query.trim();
	if (q.length < 2) return [];
	let found = await search(q);
	const first = found[0];
	if (ISIN.test(q.toUpperCase()) && first?.longname) {
		const more = await search(first.longname);
		const seen = new Set(found.map((r) => r.symbol));
		found = [...found, ...more.filter((r) => !seen.has(r.symbol))];
		// Same fund only: other share classes keep a different name.
		found = found.filter((r) => r.longname === first.longname);
	}
	found.sort(
		(a, b) =>
			Number(EURO_EXCHANGES.has(b.exchange ?? "")) -
			Number(EURO_EXCHANGES.has(a.exchange ?? "")),
	);
	const top = found.slice(0, 6);
	const today = new Date().toISOString().slice(0, 10);
	return Promise.all(
		top.map(async (r) => {
			const quote = await fetchQuote(r.symbol as string);
			return {
				symbol: r.symbol as string,
				name: r.longname ?? r.shortname ?? quote?.name ?? (r.symbol as string),
				exchange: quote?.exchange ?? r.exchange ?? null,
				type: r.quoteType ?? null,
				price: quote?.price ?? null,
				currency: quote?.currency ?? null,
				priceEur: quote
					? await toEuros(quote.price, quote.currency, today)
					: null,
			};
		}),
	);
};
