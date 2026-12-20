/**
 * Euro reference rates from the ECB (free, no key), for bank movements and
 * balances in other currencies. Rates are "1 EUR = x CUR", one set per
 * TARGET working day; a weekend or holiday uses the last working day before.
 *
 * Kept in memory: the last 90 days are re-read at most every few hours, the
 * full history (a few MB) only when an older date is asked for. Converted
 * amounts are stored on the rows, so a restart costs one download.
 */
import type { BankTransaction } from "./enablebanking";

const RECENT_URL =
	process.env.ECB_RATES_URL ??
	"https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml";
const HISTORY_URL =
	process.env.ECB_HISTORY_URL ??
	"https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml";
const RECENT_TTL_MS = 6 * 60 * 60 * 1000;
const HISTORY_TTL_MS = 24 * 60 * 60 * 1000;
/** How far back a missing day may borrow a rate (long holiday weekends). */
const MAX_GAP_DAYS = 7;

/** `YYYY-MM-DD` -> currency -> rate, newest first in `days`. */
export interface RateTable {
	days: string[];
	rates: Map<string, Record<string, number>>;
}

/** Reads the ECB `eurofxref` XML (`<Cube time>` with `<Cube currency rate>`). */
export const parseEcb = (xml: string): RateTable => {
	const rates = new Map<string, Record<string, number>>();
	const dayPattern =
		/<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]\s*>([\s\S]*?)<\/Cube>/g;
	const ratePattern = /currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]/g;
	for (const [, day, body] of xml.matchAll(dayPattern)) {
		const entry: Record<string, number> = {};
		for (const [, currency, rate] of body.matchAll(ratePattern)) {
			const value = Number(rate);
			if (value > 0) entry[currency] = value;
		}
		rates.set(day, entry);
	}
	const days = [...rates.keys()].sort().reverse();
	return { days, rates };
};

const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

export type Lookup =
	| { rate: number }
	/** The table does not reach back to that date. */
	| { older: true }
	| null;

/** Rate on `day`, or the closest working day before it. */
export const lookup = (
	table: RateTable,
	currency: string,
	day: string,
): Lookup => {
	if (!table.days.length) return null;
	const oldest = table.days[table.days.length - 1];
	if (day < oldest) return { older: true };
	for (const candidate of table.days) {
		if (candidate > day) continue;
		if (dayNumber(day) - dayNumber(candidate) > MAX_GAP_DAYS) return null;
		const rate = table.rates.get(candidate)?.[currency];
		return rate ? { rate } : null;
	}
	return null;
};

const download = async (url: string) => {
	const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
	if (!response.ok) throw new Error(`ECB rates ${response.status}`);
	return parseEcb(await response.text());
};

interface Cached {
	at: number;
	table: RateTable;
}

let recent: Cached | null = null;
let history: Cached | null = null;
const loading = new Map<string, Promise<RateTable>>();
/** After a failed download, wait before trying that URL again. */
const failedAt = new Map<string, number>();
const RETRY_MS = 10 * 60 * 1000;

const load = async (
	url: string,
	cached: Cached | null,
	ttl: number,
	stale: boolean,
): Promise<RateTable | null> => {
	if (cached && !stale && Date.now() - cached.at < ttl) return cached.table;
	if (Date.now() - (failedAt.get(url) ?? 0) < RETRY_MS)
		return cached?.table ?? null;
	let pending = loading.get(url);
	if (!pending) {
		pending = download(url).finally(() => loading.delete(url));
		loading.set(url, pending);
	}
	try {
		return await pending;
	} catch (error) {
		failedAt.set(url, Date.now());
		console.error("fx: ECB download failed", error);
		return cached?.table ?? null;
	}
};

/** Euros per one unit of `currency` is `1 / rate`; null when unknown. */
export const ecbRate = async (
	currency: string,
	day: string,
): Promise<number | null> => {
	if (currency === "EUR") return 1;
	// A date newer than the last download may be today's fresh rate: look
	// again, but not more than every half hour (weekends have none).
	const newer =
		!!recent &&
		day > (recent.table.days[0] ?? "") &&
		Date.now() - recent.at > 30 * 60 * 1000;
	const table = await load(RECENT_URL, recent, RECENT_TTL_MS, newer);
	if (table && table !== recent?.table) recent = { at: Date.now(), table };
	if (!table) return null;

	const found = lookup(table, currency, day);
	if (found && "rate" in found) return found.rate;
	if (found && "older" in found) {
		const full = await load(HISTORY_URL, history, HISTORY_TTL_MS, false);
		if (full && full !== history?.table)
			history = { at: Date.now(), table: full };
		const old = full ? lookup(full, currency, day) : null;
		return old && "rate" in old ? old.rate : null;
	}
	// Newer than anything published yet (today before ~16:00 CET): the latest.
	if (day > table.days[0]) {
		const rate = table.rates.get(table.days[0])?.[currency];
		return rate ?? null;
	}
	return null;
};

/** Test hook: start from an empty cache. */
export const resetFxCache = () => {
	recent = null;
	history = null;
	failedAt.clear();
};

/**
 * A movement in euros, as a `numeric` string. The bank's own figure wins: a
 * EUR movement as is, a foreign one whose instructed amount is in EUR (a USD
 * account paying in euros) with that amount. Anything else goes through the
 * ECB rate of its booking day.
 */
export const eurAmount = async (row: {
	amount: string;
	currency: string;
	date: string;
	raw: unknown;
}): Promise<string | null> => {
	if (row.currency === "EUR") return Number(row.amount).toFixed(2);
	const instructed = (row.raw as BankTransaction | null)?.exchange_rate
		?.instructed_amount;
	if (instructed?.currency === "EUR") {
		const value = Math.abs(Number(instructed.amount));
		if (Number.isFinite(value) && value > 0) return value.toFixed(2);
	}
	const rate = await ecbRate(row.currency, row.date);
	return rate ? (Number(row.amount) / rate).toFixed(2) : null;
};

/**
 * What was paid in another currency, for the secondary "$12.00" text: the
 * movement itself when the account is not in euros, else the instructed
 * amount of a card payment abroad.
 */
export const originalAmount = (row: {
	amount: string;
	currency: string;
	raw: unknown;
}): { amount: number; currency: string } | null => {
	if (row.currency !== "EUR")
		return { amount: Number(row.amount), currency: row.currency };
	const instructed = (row.raw as BankTransaction | null)?.exchange_rate
		?.instructed_amount;
	if (!instructed?.currency || instructed.currency === "EUR") return null;
	const value = Math.abs(Number(instructed.amount));
	return Number.isFinite(value) && value > 0
		? { amount: value, currency: instructed.currency }
		: null;
};
