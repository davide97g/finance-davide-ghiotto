/**
 * Finds charges and income that come back on a schedule (subscriptions,
 * bills, salary) from past events alone. Free of the database so it can be
 * tested; `lib/recurring-events.ts` feeds it.
 */
export interface MoneyEvent {
	date: string;
	amount: number;
	type: "expense" | "earning";
	/** Payee or description as people see it. */
	label: string;
	categoryId: string | null;
	paidBy: string | null;
	/** Made by a recurring template. */
	recurringId: string | null;
}

export interface Detected {
	key: string;
	label: string;
	type: "expense" | "earning";
	/** Months between charges: 1, 3 or 12. */
	everyMonths: number;
	/** The current price when it is fixed, else the usual amount. */
	amount: number;
	fixed: boolean;
	lastDate: string;
	nextDate: string;
	count: number;
	categoryId: string | null;
	paidBy: string | null;
	recurringId: string | null;
	/** The price moved in the last 90 days. */
	priceChange: { from: number; to: number; date: string } | null;
}

const LEGAL = new Set([
	"srl",
	"spa",
	"inc",
	"ltd",
	"llc",
	"gmbh",
	"sarl",
	"bv",
]);

/** "NETFLIX.COM 8842" and "Netflix" are the same payee. */
export const payeeKey = (label: string) =>
	label
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/\.(com|it|eu|net|org|co)\b/g, " ")
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => word && !/\d/.test(word) && !LEGAL.has(word))
		.slice(0, 4)
		.join(" ");

const DAY = 86_400_000;
const daysBetween = (a: string, b: string) =>
	Math.round((Date.parse(b) - Date.parse(a)) / DAY);

export const addMonthsTo = (date: string, months: number) => {
	const [y, m, d] = date.split("-").map(Number);
	const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
	return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last)))
		.toISOString()
		.slice(0, 10);
};

const median = (values: number[]) => {
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const same = (a: number, b: number) => Math.abs(a - b) <= 0.01 * Math.max(a, b);
const round = (n: number) => Math.round(n * 100) / 100;

const CADENCES = [
	{ months: 1, min: 25, max: 36, events: 3, spread: 0.4 },
	{ months: 3, min: 80, max: 100, events: 3, spread: 0.4 },
	// Two dates a year apart prove little on their own: the amount must agree.
	{ months: 12, min: 350, max: 380, events: 2, spread: 0.2 },
];
/** Days past the expected date before a charge counts as stopped. */
const GRACE = 15;

export const detect = (events: MoneyEvent[], today: string): Detected[] => {
	const groups = new Map<string, MoneyEvent[]>();
	for (const event of events) {
		if (event.date > today) continue;
		const key = payeeKey(event.label);
		if (!key) continue;
		const id = `${event.type}|${key}`;
		groups.set(id, [...(groups.get(id) ?? []), event]);
	}

	const found: Detected[] = [];
	for (const [key, group] of groups) {
		const all = group.sort((a, b) => a.date.localeCompare(b.date));
		const recent = all.slice(-7);
		const gaps = recent
			.slice(1)
			.map((event, i) => daysBetween(recent[i].date, event.date));
		const amounts = recent.map((e) => e.amount);
		const usual = median(amounts);
		const cadence = CADENCES.find(
			(c) =>
				recent.length >= c.events &&
				gaps.filter((g) => g >= c.min && g <= c.max).length >=
					gaps.length * 0.75 &&
				amounts.slice(-3).every((a) => Math.abs(a - usual) <= c.spread * usual),
		);
		if (!cadence) continue;

		const last = recent[recent.length - 1];
		const nextDate = addMonthsTo(last.date, cadence.months);
		if (daysBetween(nextDate, today) > GRACE) continue;

		// Where the current price started, and what it was before.
		let start = recent.length - 1;
		while (start > 0 && same(amounts[start - 1], last.amount)) start--;
		const steadyBefore =
			start >= 2 && same(amounts[start - 1], amounts[start - 2]);
		const fixed = recent.length - start >= 2 || steadyBefore;
		const changed =
			steadyBefore && daysBetween(recent[start].date, today) <= 90;

		const latest = <K extends "categoryId" | "paidBy" | "recurringId">(k: K) =>
			[...recent].reverse().find((e) => e[k])?.[k] ?? null;
		found.push({
			key,
			label: last.label,
			type: last.type,
			everyMonths: cadence.months,
			amount: round(fixed ? last.amount : usual),
			fixed,
			lastDate: last.date,
			nextDate,
			count: all.length,
			categoryId: latest("categoryId"),
			paidBy: last.paidBy,
			recurringId: latest("recurringId"),
			priceChange: changed
				? {
						from: amounts[start - 1],
						to: last.amount,
						date: recent[start].date,
					}
				: null,
		});
	}
	return found.sort((a, b) => a.nextDate.localeCompare(b.nextDate));
};
