import type { Transaction } from "../../models/transaction";
import { Dates, MONTHS } from "../../ui/format";

/**
 * The numbers behind the "year in review" story, from the ledger in the
 * browser. Port of `ios/Finance/Core/Wrapped.swift`; budget-excluded
 * categories are left out, like every other total.
 */

export interface CategoryTotal {
	id: string;
	total: number;
	count: number;
}

export interface DayTotal {
	date: string;
	count: number;
	spent: number;
}

export interface YearReview {
	year: number;
	spent: number;
	earned: number;
	net: number;
	savingRate: number | null;
	previousSavingRate: number | null;
	previousSpent: number | null;
	/** Top five expense categories. */
	topCategories: CategoryTotal[];
	categoryCount: number;
	/** Expenses per month, January first. */
	monthly: number[];
	/** 1…12 */
	topMonth: number | null;
	biggest: Transaction | null;
	/** The day with the most transactions (the higher spend breaks ties). */
	busiestDay: DayTotal | null;
	/** Expense counts per weekday, Monday first. */
	weekdays: number[];
	/** 0 = Monday … 6 = Sunday */
	topWeekday: number | null;
	transactionCount: number;
	expenseCount: number;
	activeDays: number;
}

export const WEEKDAYS = [
	"Monday",
	"Tuesday",
	"Wednesday",
	"Thursday",
	"Friday",
	"Saturday",
	"Sunday",
];

/** December for the current year; any time for the ones before. */
export function isAvailable(year: number, today = new Date()) {
	const now = today.getFullYear();
	return year < now || (year === now && today.getMonth() === 11);
}

const argmax = (values: number[]) => {
	const max = Math.max(...values);
	return max > 0 ? values.indexOf(max) : null;
};

export function makeReview(
	year: number,
	transactions: Transaction[],
	previous: Transaction[],
	counts: (t: Transaction) => boolean,
): YearReview {
	const rows = transactions.filter(counts);
	const expenses = rows.filter((t) => t.type === "expense");
	const sum = (list: Transaction[]) => list.reduce((s, t) => s + t.amount, 0);
	const spent = sum(expenses);
	const earned = sum(rows.filter((t) => t.type === "earning"));

	// Last year only compares when it was tracked for most of the year.
	const tracked = new Set(previous.map((t) => t.month)).size;
	const before = tracked >= 10 ? previous.filter(counts) : [];
	const previousSpent = sum(before.filter((t) => t.type === "expense"));
	const previousEarned = sum(before.filter((t) => t.type === "earning"));

	const byCategory = new Map<string, CategoryTotal>();
	const monthly = Array<number>(12).fill(0);
	const weekdays = Array<number>(7).fill(0);
	for (const t of expenses) {
		const entry = byCategory.get(t.category) ?? {
			id: t.category,
			total: 0,
			count: 0,
		};
		entry.total += t.amount;
		entry.count += 1;
		byCategory.set(t.category, entry);
		const month = MONTHS.indexOf(t.month);
		if (month >= 0) monthly[month] += t.amount;
		// getDay is 0 = Sunday; shift to Monday first.
		weekdays[(Dates.parse(t.date).getDay() + 6) % 7] += 1;
	}
	const categories = [...byCategory.values()].sort((a, b) =>
		a.total === b.total ? a.id.localeCompare(b.id) : b.total - a.total,
	);

	const days = new Map<string, { count: number; spent: number }>();
	for (const t of rows) {
		const day = days.get(t.date) ?? { count: 0, spent: 0 };
		day.count += 1;
		if (t.type === "expense") day.spent += t.amount;
		days.set(t.date, day);
	}
	let busiest: DayTotal | null = null;
	for (const [date, d] of days) {
		if (
			!busiest ||
			d.count > busiest.count ||
			(d.count === busiest.count && d.spent > busiest.spent) ||
			(d.count === busiest.count &&
				d.spent === busiest.spent &&
				date < busiest.date)
		)
			busiest = { date, count: d.count, spent: d.spent };
	}

	let biggest: Transaction | null = null;
	for (const t of expenses)
		if (
			!biggest ||
			t.amount > biggest.amount ||
			(t.amount === biggest.amount && t.date < biggest.date)
		)
			biggest = t;

	const topMonth = argmax(monthly);
	return {
		year,
		spent,
		earned,
		net: earned - spent,
		savingRate: earned > 0 ? (earned - spent) / earned : null,
		previousSavingRate:
			previousEarned > 0
				? (previousEarned - previousSpent) / previousEarned
				: null,
		previousSpent: before.length ? previousSpent : null,
		topCategories: categories.slice(0, 5),
		categoryCount: categories.length,
		monthly,
		topMonth: topMonth === null ? null : topMonth + 1,
		biggest,
		busiestDay: busiest,
		weekdays,
		topWeekday: argmax(weekdays),
		transactionCount: rows.length,
		expenseCount: expenses.length,
		activeDays: days.size,
	};
}

/** A playful title for the closing card. */
export function persona(review: YearReview) {
	const rate = review.savingRate;
	if (rate === null)
		return {
			title: "The minimalist",
			line: "Not much came in, and that's fine. Next year's a blank page.",
		};
	if (rate >= 0.35)
		return {
			title: "The squirrel",
			line: "Over a third of every euro tucked away. Impressive.",
		};
	if (rate >= 0.2)
		return {
			title: "The steady saver",
			line: "One in five euros saved. That's how it's done.",
		};
	if (rate >= 0.05)
		return {
			title: "The balancer",
			line: "Living well and still putting something aside.",
		};
	if (rate >= 0)
		return {
			title: "The tightrope walker",
			line: "Right on the line. Every euro had a job.",
		};
	return {
		title: "The bon vivant",
		line: "More went out than came in. It was a year to remember.",
	};
}

export type StoryCard =
	| "intro"
	| "totals"
	| "savings"
	| "categories"
	| "month"
	| "biggest"
	| "days"
	| "count"
	| "outro";

export function storyCards(review: YearReview): StoryCard[] {
	if (review.transactionCount === 0) return ["intro"];
	const cards: StoryCard[] = ["intro", "totals"];
	if (review.savingRate !== null) cards.push("savings");
	if (review.topCategories.length) cards.push("categories");
	if (review.topMonth !== null) cards.push("month");
	if (review.biggest) cards.push("biggest");
	if (review.busiestDay) cards.push("days");
	cards.push("count", "outro");
	return cards;
}
