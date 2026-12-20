/**
 * Net worth month by month, free of the database so it can be tested alone.
 *
 * With bank feeds the current month is today's balance, summed over the
 * enabled EUR accounts. Earlier months come, in order of preference, from:
 * 1. balance snapshots (`balance_snapshots`, one per account per sync day):
 *    the last snapshot of the month plus that account's booked movements
 *    after it. Actual.
 * 2. walking back from the next month's value with that month's booked bank
 *    movements, for months the bank history fully covers. Estimated.
 * 3. the same walk with the ledger's income − expenses (budget-excluded
 *    categories left out, like every other total in the app). Estimated.
 * The walk stops where none of these has data, rather than draw a flat line.
 *
 * Without bank feeds net worth is the ledger's cumulative savings since its
 * first month: what Home calls "Balance this month", added up.
 */

/** "YYYY-MM" */
export type Period = string;

export interface NetWorthPoint {
	month: Period;
	value: number;
	estimated: boolean;
}

export interface Snapshot {
	accountId: string;
	date: string;
	balance: number;
}

export interface Movement {
	accountId: string;
	date: string;
	/** Positive in, negative out. */
	signed: number;
}

const pad = (n: number) => `${n}`.padStart(2, "0");
const round = (n: number) => Math.round(n * 100) / 100;

export const periodOf = (date: string): Period => date.slice(0, 7);

export const addMonths = (period: Period, delta: number): Period => {
	const [year, month] = period.split("-").map(Number);
	const index = year * 12 + (month - 1) + delta;
	return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`;
};

/** The `count` months ending with `current`, oldest first. */
export const lastMonths = (current: Period, count: number): Period[] =>
	Array.from({ length: count }, (_, i) => addMonths(current, i - count + 1));

/**
 * First month whose movements are all in the database: the month after the
 * oldest movement, unless that movement is on the 1st.
 */
export const firstFullMonth = (oldest: string): Period =>
	oldest.slice(8, 10) === "01"
		? periodOf(oldest)
		: addMonths(periodOf(oldest), 1);

/**
 * Month-end totals from snapshots, for the months where every account has
 * one. The current month is left out: it uses the live balances.
 */
export function monthEndTotals(input: {
	accounts: string[];
	snapshots: Snapshot[];
	movements: Movement[];
	current: Period;
}): Map<Period, number> {
	const latest = new Map<string, Snapshot>(); // `${period}|${account}`
	for (const s of input.snapshots) {
		const key = `${periodOf(s.date)}|${s.accountId}`;
		const seen = latest.get(key);
		if (!seen || s.date > seen.date) latest.set(key, s);
	}
	const months = new Set(input.snapshots.map((s) => periodOf(s.date)));
	const totals = new Map<Period, number>();
	for (const month of months) {
		if (month >= input.current) continue;
		let total = 0;
		let complete = true;
		for (const account of input.accounts) {
			const snap = latest.get(`${month}|${account}`);
			if (!snap) {
				complete = false;
				break;
			}
			total += snap.balance;
			for (const m of input.movements)
				if (
					m.accountId === account &&
					m.date > snap.date &&
					periodOf(m.date) === month
				)
					total += m.signed;
		}
		if (complete) totals.set(month, round(total));
	}
	return totals;
}

export function bankSeries(input: {
	months: Period[];
	current: number;
	monthEnds: Map<Period, number>;
	bankFlow: Map<Period, number>;
	bankFrom: Period | null;
	ledgerFlow: Map<Period, number>;
	ledgerFrom: Period | null;
}): NetWorthPoint[] {
	const { months } = input;
	if (!months.length) return [];
	let value = input.current;
	const points: NetWorthPoint[] = [
		{ month: months[months.length - 1], value: round(value), estimated: false },
	];
	for (let i = months.length - 2; i >= 0; i--) {
		const month = months[i];
		const after = months[i + 1];
		const known = input.monthEnds.get(month);
		if (known !== undefined) {
			value = known;
			points.unshift({ month, value: round(value), estimated: false });
			continue;
		}
		// End of `month` = end of `after` minus what moved during `after`.
		let flow: number | undefined;
		if (input.bankFrom && after >= input.bankFrom)
			flow = input.bankFlow.get(after) ?? 0;
		else if (input.ledgerFrom && after >= input.ledgerFrom)
			flow = input.ledgerFlow.get(after) ?? 0;
		if (flow === undefined) break;
		value -= flow;
		points.unshift({ month, value: round(value), estimated: true });
	}
	return points;
}

/** Cumulative ledger savings at the end of each month, from its first month. */
export function ledgerSeries(
	months: Period[],
	ledgerFlow: Map<Period, number>,
): NetWorthPoint[] {
	const flows = [...ledgerFlow.entries()].sort(([a], [b]) =>
		a.localeCompare(b),
	);
	if (!flows.length) return [];
	const first = flows[0][0];
	const points: NetWorthPoint[] = [];
	for (const month of months) {
		if (month < first) continue;
		const value = flows
			.filter(([m]) => m <= month)
			.reduce((sum, [, v]) => sum + v, 0);
		points.push({ month, value: round(value), estimated: false });
	}
	return points;
}
