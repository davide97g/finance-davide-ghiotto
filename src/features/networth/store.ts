import { useEffect } from "react";
import { create } from "zustand";
import { api } from "../../api/http";
import { onCollectionChange } from "../../api/realtime";
import { toast } from "../../stores/toast";
import { Dates, type MonthKey } from "../../ui/format";

/**
 * Net worth over time (`GET /networth`, see `backend/src/lib/networth.ts`) and
 * the household's savings goal (`settings/goal`). Port of
 * `ios/Finance/Core/NetWorth.swift`.
 */

export interface NetWorthPoint {
	/** "YYYY-MM"; the value is at the end of that month (today for the current one). */
	month: string;
	value: number;
	/** Walked back from a later balance rather than read from a snapshot. */
	estimated: boolean;
	/** Bank balances (or the ledger's savings); absent on an older server. */
	cash?: number;
	/** Holdings at that month's end; null before investments were tracked. */
	investments?: number | null;
}

export interface NetWorthSeries {
	source: "bank" | "ledger";
	asOf: string;
	current: number;
	accounts: number;
	/** Ledger: its first month. Bank: the first month the movement history fully covers. */
	since: string | null;
	points: NetWorthPoint[];
	/** Today's cash, without investments. */
	cash?: number;
	/** Today's holdings; null when none are tracked. */
	investments?: number | null;
	/** "YYYY-MM": the first month with an investments figure. */
	investmentsSince?: string | null;
}

export interface SavingsGoal {
	amount: number;
	/** "YYYY-MM-DD" */
	date?: string;
	label?: string;
}

export const pointMonth = (p: { month: string }): MonthKey => {
	const [year, month] = p.month.split("-").map(Number);
	return { year, month };
};

export const goalTitle = (goal: SavingsGoal) =>
	goal.label?.trim() || "Savings goal";

const addMonths = (m: MonthKey, delta: number): MonthKey => {
	const index = m.year * 12 + (m.month - 1) + delta;
	return { year: Math.floor(index / 12), month: (index % 12) + 1 };
};

// MARK: Goal maths (GoalProgress in NetWorth.swift)

export type Verdict =
	| "reached"
	| "onTrack"
	| "behind"
	| "noPace"
	| "datePassed";

export interface GoalProgress {
	current: number;
	remaining: number;
	/** 0…1 */
	fraction: number;
	/** Average monthly change over the last (up to) six complete months. */
	pace: number | null;
	monthsLeft: number | null;
	neededPerMonth: number | null;
	/** The month the current pace reaches the goal. */
	projected: MonthKey | null;
	verdict: Verdict;
}

const cashOf = (p: NetWorthPoint) => p.cash ?? p.value;

/**
 * What the household added between two points: the change in cash, plus the
 * change in investments only when both months have them, so holdings typed
 * in for the first time don't count as a month's savings.
 */
export const change = (from: NetWorthPoint, to: NetWorthPoint) =>
	cashOf(to) -
	cashOf(from) +
	(from.investments != null && to.investments != null
		? to.investments - from.investments
		: 0);

/** Sum of the month-over-month changes across `points`. */
export function growth(points: NetWorthPoint[]) {
	let total = 0;
	for (let i = 1; i < points.length; i++)
		total += change(points[i - 1], points[i]);
	return total;
}

export function pace(points: NetWorthPoint[]): number | null {
	// The last point is the month in progress: leave it out when there is enough history.
	const complete = points.length >= 3 ? points.slice(0, -1) : points;
	const window = complete.slice(-7);
	if (window.length < 2) return null;
	return growth(window) / (window.length - 1);
}

/** Investments are part of the series once any point carries them. */
export const hasInvestments = (series: NetWorthSeries | null) =>
	!!series &&
	(series.investments != null ||
		series.points.some((p) => p.investments != null));

export function goalProgress(
	goal: SavingsGoal,
	current: number,
	points: NetWorthPoint[],
	today = new Date(),
): GoalProgress {
	const remaining = Math.max(goal.amount - current, 0);
	const fraction =
		goal.amount > 0 ? Math.min(Math.max(current / goal.amount, 0), 1) : 0;
	const p = pace(points);
	const now = { year: today.getFullYear(), month: today.getMonth() + 1 };

	let monthsLeft: number | null = null;
	let needed: number | null = null;
	let passed = false;
	if (goal.date) {
		const target = Dates.parse(goal.date);
		const startOfToday = new Date(
			today.getFullYear(),
			today.getMonth(),
			today.getDate(),
		);
		if (target < startOfToday) passed = true;
		else {
			monthsLeft = Math.max(
				1,
				(target.getFullYear() - now.year) * 12 +
					target.getMonth() +
					1 -
					now.month,
			);
			needed = remaining / monthsLeft;
		}
	}

	let projected: MonthKey | null = null;
	if (remaining > 0 && p !== null && p > 0) {
		const months = Math.ceil(remaining / p);
		if (months <= 600) projected = addMonths(now, months);
	}

	let verdict: Verdict;
	if (remaining <= 0) verdict = "reached";
	else if (passed) verdict = "datePassed";
	else if (needed !== null)
		verdict = p === null ? "noPace" : p >= needed ? "onTrack" : "behind";
	else if (p !== null) verdict = p > 0 ? "onTrack" : "behind";
	else verdict = "noPace";

	return {
		current,
		remaining,
		fraction,
		pace: p,
		monthsLeft,
		neededPerMonth: needed,
		projected: verdict === "reached" ? null : projected,
		verdict,
	};
}

// MARK: Store

interface NetWorthState {
	series: NetWorthSeries | null;
	goal: SavingsGoal | null;
	loading: boolean;
	loaded: boolean;
	open: boolean;
}

export const useNetWorth = create<NetWorthState>(() => ({
	series: null,
	goal: null,
	loading: false,
	loaded: false,
	open: false,
}));

/** The setting may hold `{}` after the goal was removed. */
const asGoal = (value: Partial<SavingsGoal> | null): SavingsGoal | null =>
	value && typeof value.amount === "number" && value.amount > 0
		? { amount: value.amount, date: value.date, label: value.label }
		: null;

let inflight: Promise<void> | null = null;

export function loadNetWorth(): Promise<void> {
	if (inflight) return inflight;
	useNetWorth.setState({ loading: true });
	inflight = Promise.all([
		api.get<NetWorthSeries>("/networth?months=24"),
		api.get<Partial<SavingsGoal> | null>("/settings/goal").catch(() => null),
	])
		.then(([series, goal]) =>
			useNetWorth.setState({ series, goal: asGoal(goal), loaded: true }),
		)
		.catch((error) => {
			console.error("net worth", error);
			useNetWorth.setState({ loaded: true });
		})
		.finally(() => {
			useNetWorth.setState({ loading: false });
			inflight = null;
		});
	return inflight;
}

/** Reads once mounted, and again when transactions, bank, settings or investments change. */
export function useNetWorthData() {
	useEffect(() => {
		void loadNetWorth();
		const reload = () => void loadNetWorth();
		const offs = [
			onCollectionChange("transactions", reload),
			onCollectionChange("bank", reload),
			onCollectionChange("settings", reload),
			onCollectionChange("investments", reload),
		];
		return () => {
			for (const off of offs) off();
		};
	}, []);
	return useNetWorth();
}

/** `null` removes the goal. */
export async function saveGoal(goal: SavingsGoal | null) {
	const previous = useNetWorth.getState().goal;
	useNetWorth.setState({ goal });
	try {
		await api.put("/settings/goal", goal ?? {});
		return true;
	} catch (error) {
		useNetWorth.setState({ goal: previous });
		toast.error(
			error instanceof Error ? error.message : "Couldn't save the goal",
		);
		return false;
	}
}

// MARK: Copy (GoalCopy in NetWorthView.swift)

const shortMonth = (m: MonthKey) =>
	`${new Date(m.year, m.month - 1, 1).toLocaleString("en-GB", { month: "short" })} ${m.year}`;
const longMonth = (m: MonthKey) =>
	`${new Date(m.year, m.month - 1, 1).toLocaleString("en-GB", { month: "long" })} ${m.year}`;

export const GoalCopy = {
	tone(verdict: Verdict) {
		if (verdict === "reached" || verdict === "onTrack") return "text-income";
		if (verdict === "behind" || verdict === "datePassed") return "text-expense";
		return "text-ink-2";
	},
	short(p: GoalProgress, compact: (n: number) => string) {
		switch (p.verdict) {
			case "reached":
				return "Reached";
			case "onTrack":
				return p.projected
					? `On track · ${shortMonth(p.projected)}`
					: "On track";
			case "behind":
				return "Behind pace";
			case "noPace":
				return `${compact(p.remaining)} to go`;
			case "datePassed":
				return "Date passed";
		}
	},
	long(p: GoalProgress, compact: (n: number) => string) {
		switch (p.verdict) {
			case "reached":
				return "Goal reached. Time for a new one?";
			case "onTrack":
				return p.projected
					? `At this pace you get there by ${longMonth(p.projected)}.`
					: "You're on track.";
			case "behind":
				return p.neededPerMonth !== null && p.pace !== null
					? `${compact(Math.max(p.neededPerMonth - p.pace, 0))} a month short of the target date.`
					: "At the current pace the total isn't growing.";
			case "noPace":
				return "Not enough history yet to tell the pace.";
			case "datePassed":
				return "The target date has passed: pick a new one.";
		}
	},
	longMonth,
};
