/**
 * Investments typed in by hand and priced from a quote feed
 * (`backend/src/routes/investments.ts`).
 */
import { api, toQuery } from "./http";

export type PriceSource = "quote" | "manual" | "none";

export interface Holding {
	id: string;
	ownerId: string | null;
	broker: string;
	name: string;
	isin: string | null;
	symbol: string | null;
	quantity: number;
	avgPrice: number | null;
	manualPrice: number | null;
	/** Last quote, in `priceCurrency`. */
	price: number | null;
	priceCurrency: string | null;
	/** Euros per share actually used: the quote, else the manual price. */
	priceEur: number | null;
	priceAt: string | null;
	priceSource: PriceSource;
	value: number | null;
	cost: number | null;
	gain: number | null;
	/** Fraction: 0.12 is +12%. */
	gainPct: number | null;
	day: number | null;
}

export interface Portfolio {
	asOf: string | null;
	totals: {
		value: number;
		cost: number;
		gain: number;
		gainPct: number | null;
		day: number;
		dayPct: number | null;
	};
	brokers: { broker: string; value: number; cost: number; gain: number }[];
	/** Largest value first. */
	holdings: Holding[];
}

export interface Listing {
	symbol: string;
	name: string;
	exchange: string | null;
	type: string | null;
	price: number | null;
	currency: string | null;
	priceEur: number | null;
}

export interface HoldingInput {
	broker: string;
	name: string;
	isin?: string | null;
	symbol?: string | null;
	quantity: number;
	avgPrice?: number | null;
	manualPrice?: number | null;
	ownerId?: string | null;
}

export interface ProjectionPoint {
	offset: number;
	/** "YYYY-MM" */
	month: string;
	p10: number;
	p25: number;
	p50: number;
	p75: number;
	p90: number;
	contributed: number;
}

export interface Projection {
	start: number;
	monthly: number;
	rate: number;
	years: number;
	inflation: number;
	volatility: number;
	volatilitySource: "history" | "default";
	historyMonths: number;
	pastReturn: number | null;
	points: ProjectionPoint[];
	goal: null | {
		amount: number;
		date: string | null;
		label: string | null;
		cash: number;
		medianMonth: string | null;
		probability: number | null;
	};
}

export interface InvestingPrefs {
	monthly: number;
	rate: number;
	years: number;
	inflation: number;
}

export const Investments = {
	list: () => api.get<Portfolio>("/investments"),
	refresh: () =>
		api.post<Portfolio & { updated: number }>("/investments/refresh"),
	create: (body: HoldingInput) => api.post<Holding>("/investments", body),
	update: (id: string, body: Partial<HoldingInput>) =>
		api.put<Holding>(`/investments/${encodeURIComponent(id)}`, body),
	remove: (id: string) =>
		api.delete<{ ok: true }>(`/investments/${encodeURIComponent(id)}`),
	lookup: (q: string) =>
		api.get<{ results: Listing[] }>(`/investments/lookup${toQuery({ q })}`),
	projection: (p: InvestingPrefs) =>
		api.get<Projection>(
			`/investments/projection${toQuery({
				monthly: String(p.monthly),
				rate: String(p.rate),
				years: String(p.years),
				inflation: String(p.inflation),
			})}`,
		),
	prefs: () => api.get<Partial<InvestingPrefs> | null>("/settings/investing"),
	savePrefs: (p: InvestingPrefs) => api.put("/settings/investing", p),
};
