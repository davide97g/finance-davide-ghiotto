import { useEffect } from "react";
import { create } from "zustand";
import {
	Investments as Api,
	type Holding,
	type HoldingInput,
	type Portfolio,
} from "../../api/investments";
import { onCollectionChange } from "../../api/realtime";
import { Money } from "../../ui/format";
import { errorText } from "../bank/store";
import { loadNetWorth } from "../networth/store";

/**
 * Holdings, their prices and totals (`GET /investments`), shared by the
 * Investments screen and its sheets. Writes re-read the portfolio and the net
 * worth, because the change feed skips this tab's own writes.
 */

interface InvestmentsState {
	portfolio: Portfolio | null;
	loading: boolean;
	refreshing: boolean;
	error: string | null;
}

export const useInvestments = create<InvestmentsState>(() => ({
	portfolio: null,
	loading: false,
	refreshing: false,
	error: null,
}));

let inflight: Promise<void> | null = null;

export function loadInvestments(): Promise<void> {
	if (inflight) return inflight;
	useInvestments.setState({ loading: true });
	inflight = Api.list()
		.then((portfolio) => useInvestments.setState({ portfolio, error: null }))
		.catch((error) => useInvestments.setState({ error: errorText(error) }))
		.finally(() => {
			useInvestments.setState({ loading: false });
			inflight = null;
		});
	return inflight;
}

/** Reads once mounted, and again whenever the server says `investments` changed. */
export function useInvestmentsData() {
	useEffect(() => {
		void loadInvestments();
		return onCollectionChange("investments", () => void loadInvestments());
	}, []);
	return useInvestments();
}

/** Fetches prices now; answers how many holdings got a new one. */
export async function refreshPrices() {
	useInvestments.setState({ refreshing: true });
	try {
		const { updated, ...portfolio } = await Api.refresh();
		useInvestments.setState({ portfolio, error: null });
		void loadNetWorth();
		return updated;
	} finally {
		useInvestments.setState({ refreshing: false });
	}
}

const changed = async () => {
	await loadInvestments();
	void loadNetWorth();
};

export async function saveHolding(id: string | null, body: HoldingInput) {
	const holding = id ? await Api.update(id, body) : await Api.create(body);
	await changed();
	return holding;
}

export async function deleteHolding(id: string) {
	await Api.remove(id);
	await changed();
}

// MARK: Allocation

export interface Slice {
	key: string;
	title: string;
	value: number;
	color: string;
}

/** Works on both themes; the accent colours first. */
const PALETTE = [
	"rgb(var(--violet))",
	"#3FB5A6",
	"#F2A541",
	"#E8707A",
	"#5B8DEF",
	"#9BC53D",
	"#B07CE8",
];
export const OTHER_COLOR = "rgb(var(--ink3))";

const colored = (rows: { key: string; title: string; value: number }[]) => {
	const sorted = rows
		.filter((r) => r.value > 0)
		.sort((a, b) => b.value - a.value);
	// Past the palette, the tail is one "Other" slice.
	if (sorted.length > PALETTE.length) {
		const head = sorted.slice(0, PALETTE.length - 1);
		const rest = sorted.slice(PALETTE.length - 1);
		return [
			...head.map((r, i) => ({ ...r, color: PALETTE[i] })),
			{
				key: "other",
				title: `${rest.length} others`,
				value: rest.reduce((s, r) => s + r.value, 0),
				color: OTHER_COLOR,
			},
		];
	}
	return sorted.map((r, i) => ({ ...r, color: PALETTE[i] }));
};

/**
 * "Vanguard FTSE All-World" from "Vanguard FTSE All-World UCITS ETF USD
 * (Acc)": the wrapper and share class say little in a legend.
 */
export function shortName(name: string) {
	const cut = name
		.replace(/\s+UCITS\b.*$/i, "")
		.replace(/\s+ETF\b.*$/i, "")
		.trim();
	return cut.length >= 3 ? cut : name;
}

/** The same fund held at two brokers is one slice. */
export const holdingKey = (h: Holding) =>
	h.isin ?? h.symbol ?? h.name.toLowerCase();

export function byFund(portfolio: Portfolio): Slice[] {
	const map = new Map<string, { key: string; title: string; value: number }>();
	for (const h of portfolio.holdings) {
		const key = holdingKey(h);
		const row = map.get(key) ?? { key, title: shortName(h.name), value: 0 };
		row.value += h.value ?? 0;
		map.set(key, row);
	}
	return colored([...map.values()]);
}

export const byBroker = (portfolio: Portfolio): Slice[] =>
	colored(
		portfolio.brokers.map((b) => ({
			key: b.broker,
			title: b.broker,
			value: b.value,
		})),
	);

// MARK: Formatting

const decimals = (max: number) =>
	new Intl.NumberFormat("de-DE", { maximumFractionDigits: max });

/** "2,558728", "200" */
export const quantityText = (q: number) => decimals(6).format(q);

/** "€ 129,35", "$ 1.490,40", "1.234,00 GBp" */
export function priceText(value: number, currency: string | null) {
	const code = currency ?? "EUR";
	if (code === "EUR") return Money.format(value);
	const amount = new Intl.NumberFormat("de-DE", {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2,
	}).format(value);
	// Pence and codes Intl doesn't know keep the code after the amount.
	if (code !== code.toUpperCase()) return `${amount} ${code}`;
	try {
		const symbol =
			new Intl.NumberFormat("en", {
				style: "currency",
				currency: code,
				currencyDisplay: "narrowSymbol",
			})
				.formatToParts(0)
				.find((p) => p.type === "currency")?.value ?? code;
		return symbol.length === 1
			? `${symbol}\u2009${amount}`
			: `${amount} ${code}`;
	} catch {
		return `${amount} ${code}`;
	}
}

export const toneOf = (value: number | null | undefined) =>
	!value ? "text-ink-2" : value > 0 ? "text-income" : "text-expense";

/** "19 Dec, 17:35" */
export const priceTime = (iso: string) =>
	new Date(iso).toLocaleString("en-GB", {
		day: "numeric",
		month: "short",
		hour: "2-digit",
		minute: "2-digit",
	});

/** Brokers offered in the form: those in use, then the usual two. */
export const brokerChoices = (portfolio: Portfolio | null) => [
	...new Set([
		...(portfolio?.brokers.map((b) => b.broker) ?? []),
		"Trade Republic",
		"Degiro",
	]),
];

/** Digits and one decimal comma (a dot is taken as one); `max` decimals. */
export function decimalInput(text: string, max: number, wholeDigits = 9) {
	const allowed = text.replace(/\./g, ",").replace(/[^\d,]/g, "");
	const [whole, ...rest] = allowed.split(",");
	if (rest.length === 0) return whole.slice(0, wholeDigits);
	return `${whole.slice(0, wholeDigits)},${rest.join("").slice(0, max)}`;
}

/** NaN for an empty or bare "," field. */
export const parseDecimal = (text: string) =>
	text.trim() && text !== "," ? Number(text.replace(",", ".")) : Number.NaN;

/** A number back into the form's text: comma decimals, no grouping. */
export const decimalText = (value: number | null | undefined) =>
	value == null ? "" : String(value).replace(".", ",");

export const ISIN = /^[A-Z]{2}[A-Z0-9]{9}\d$/;

export { errorText };
