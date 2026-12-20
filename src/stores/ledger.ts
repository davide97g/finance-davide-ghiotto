import { create } from "zustand";
import { DataBaseClient, type Unsubscribe } from "../api/db";
import { api } from "../api/http";
import { onCollectionChange } from "../api/realtime";
import type { Category } from "../models/category";
import type { ITransaction, Transaction } from "../models/transaction";
import {
	categoryTitle,
	Dates,
	MONTHS,
	Money,
	Month,
	type MonthKey,
	newestFirst,
} from "../ui/format";
import { useCategoryStore } from "./category";
import { useCategoryUsageStore } from "./categoryUsage";
import { useTagStore } from "./tag";
import { toast } from "./toast";

/**
 * The ledger behind the redesigned screens, mirroring the iOS `AppStore`:
 * transactions by year (live over SSE), budgets in `settings/budgets`,
 * deletes that wait out an undo window, and description suggestions.
 *
 * Writes still go straight to the API (the web has no offline outbox yet);
 * the row is painted first and replaced by the stored one.
 */

export const TOTAL_KEY = "total";
export const UNDO_MS = 4500;

export interface Budgets {
	limits: Record<string, number>;
}

export interface Summary {
	income: number;
	expenses: number;
	net: number;
	/** Expense total per category id (excluded categories left out). */
	byCategory: Record<string, number>;
}

export interface Suggestion {
	text: string;
	category: string;
	amount: number;
}

export interface BudgetAlert {
	message: string;
	over: boolean;
}

interface LedgerState {
	byYear: Record<number, Transaction[]>;
	loadedYears: Record<number, boolean>;
	/** Ids hidden while their delete waits for the undo window. */
	hidden: Record<string, true>;
	budgets: Budgets;
	metaLoaded: boolean;
}

export const useLedger = create<LedgerState>(() => ({
	byYear: {},
	loadedYears: {},
	hidden: {},
	budgets: { limits: {} },
	metaLoaded: false,
}));

const subscriptions = new Map<number, Promise<Unsubscribe>>();
let metaSubscriptions: Unsubscribe[] = [];

const set = useLedger.setState;
const get = useLedger.getState;

// MARK: Loading

/** Subscribes to a year once; later calls are free. */
export function ensureYear(year: number) {
	if (subscriptions.has(year)) return;
	subscriptions.set(
		year,
		DataBaseClient.Transaction.getRT(
			(rows) => {
				set((s) => ({
					byYear: { ...s.byYear, [year]: [...rows].sort(newestFirst) },
					loadedYears: { ...s.loadedYears, [year]: true },
				}));
			},
			{ year: String(year) },
		),
	);
}

/** A month screen needs its year and the previous month's (comparisons). */
export function ensureMonth(month: MonthKey) {
	ensureYear(month.year);
	ensureYear(Month.previous(month).year);
}

async function readMeta() {
	const [categories, tags, usage, budgets] = await Promise.all([
		DataBaseClient.Category.get(),
		DataBaseClient.Tag.get(),
		DataBaseClient.CategoryUsage.get().catch(() => null),
		api.get<Budgets | null>("/settings/budgets").catch(() => null),
	]);
	useCategoryStore.getState().setCategories(categories);
	// setCategories merges; drop deleted ones too.
	useCategoryStore.setState({ categories });
	useTagStore.setState({ tags });
	if (usage)
		useCategoryUsageStore
			.getState()
			.setCategoryUsage(usage.counts, usage.lastRefreshed);
	set({ budgets: { limits: budgets?.limits ?? {} }, metaLoaded: true });
}

/** Categories, tags, usage and budgets, re-read when the server says so. */
export function startLedger() {
	if (metaSubscriptions.length) return;
	const reread = () => void readMeta().catch(console.error);
	metaSubscriptions = [
		onCollectionChange("categories", reread),
		onCollectionChange("tags", reread),
		onCollectionChange("settings", reread),
	];
	reread();
}

export function stopLedger() {
	for (const off of metaSubscriptions) off();
	metaSubscriptions = [];
	for (const pending of subscriptions.values())
		void pending.then((off) => off());
	subscriptions.clear();
	set({ byYear: {}, loadedYears: {}, hidden: {}, budgets: { limits: {} } });
}

// MARK: Queries

const categoryIndex = () =>
	new Map(useCategoryStore.getState().categories.map((c) => [c.id, c]));

export const counts = (t: Transaction, categories: Map<string, Category>) =>
	!categories.get(t.category)?.excludeFromBudget;

export function transactionsIn(state: LedgerState, month: MonthKey) {
	return (state.byYear[month.year] ?? []).filter(
		(t) => Month.contains(month, t) && !state.hidden[t.id],
	);
}

export function transactionsOfYear(state: LedgerState, year: number) {
	return (state.byYear[year] ?? []).filter((t) => !state.hidden[t.id]);
}

export function allTransactions(state: LedgerState) {
	return Object.keys(state.byYear)
		.map(Number)
		.sort((a, b) => b - a)
		.flatMap((year) => transactionsOfYear(state, year));
}

export function summarize(
	rows: Transaction[],
	categories: Map<string, Category> = categoryIndex(),
): Summary {
	let income = 0;
	let expenses = 0;
	const byCategory: Record<string, number> = {};
	for (const t of rows) {
		if (!counts(t, categories)) continue;
		if (t.type === "earning") income += t.amount;
		else {
			expenses += t.amount;
			byCategory[t.category] = (byCategory[t.category] ?? 0) + t.amount;
		}
	}
	return { income, expenses, net: income - expenses, byCategory };
}

/** Spent per budget key (category id, plus `total`) in a month. */
export function budgetUsage(state: LedgerState, month: MonthKey) {
	const categories = categoryIndex();
	const spent: Record<string, number> = {};
	for (const t of transactionsIn(state, month)) {
		if (t.type !== "expense" || !counts(t, categories)) continue;
		spent[t.category] = (spent[t.category] ?? 0) + t.amount;
		spent[TOTAL_KEY] = (spent[TOTAL_KEY] ?? 0) + t.amount;
	}
	return spent;
}

/** Past descriptions matching what's typed, prefix matches and most used first. */
export function suggestions(
	query: string,
	type: "expense" | "earning",
	limit = 4,
): Suggestion[] {
	const needle = query.trim().toLowerCase();
	if (!needle) return [];
	const seen = new Map<
		string,
		{ count: number; categories: Record<string, number>; last: Transaction }
	>();
	for (const t of allTransactions(get())) {
		if (t.type !== type || !t.description) continue;
		const lower = t.description.trim().toLowerCase();
		if (!lower.includes(needle) || lower === needle) continue;
		const entry = seen.get(lower) ?? { count: 0, categories: {}, last: t };
		entry.count += 1;
		entry.categories[t.category] = (entry.categories[t.category] ?? 0) + 1;
		seen.set(lower, entry);
	}
	return [...seen.values()]
		.sort((a, b) => {
			const ap = a.last.description.toLowerCase().startsWith(needle);
			const bp = b.last.description.toLowerCase().startsWith(needle);
			return ap !== bp ? (ap ? -1 : 1) : b.count - a.count;
		})
		.slice(0, limit)
		.map((e) => ({
			text: e.last.description.trim(),
			category:
				Object.entries(e.categories).sort((a, b) => b[1] - a[1])[0]?.[0] ??
				e.last.category,
			amount: e.last.amount,
		}));
}

// MARK: Writes

const upsert = (row: Transaction, replacing?: string) =>
	set((s) => {
		const byYear = { ...s.byYear };
		for (const key of Object.keys(byYear)) {
			const y = Number(key);
			byYear[y] = byYear[y].filter(
				(t) => t.id !== row.id && t.id !== replacing,
			);
		}
		const year = Number(row.year);
		byYear[year] = [...(byYear[year] ?? []), row].sort(newestFirst);
		return { byYear };
	});

const removeRow = (id: string) =>
	set((s) => {
		const byYear = { ...s.byYear };
		for (const key of Object.keys(byYear)) {
			const y = Number(key);
			byYear[y] = byYear[y].filter((t) => t.id !== id);
		}
		return { byYear };
	});

function crossed(
	before: Record<string, number>,
	after: Record<string, number>,
	category: string,
): BudgetAlert | null {
	const { limits } = get().budgets;
	const categories = categoryIndex();
	for (const key of [category, TOTAL_KEY]) {
		const limit = limits[key];
		if (!limit || limit <= 0) continue;
		const was = (before[key] ?? 0) / limit;
		const now = (after[key] ?? 0) / limit;
		const name =
			key === TOTAL_KEY
				? "Monthly budget"
				: categoryTitle(categories.get(key)) || "Budget";
		if (was < 1 && now >= 1)
			return {
				message: `${name} is over by ${Money.compact((after[key] ?? 0) - limit)}`,
				over: true,
			};
		if (was < 0.8 && now >= 0.8)
			return {
				message: `${name} at ${Money.percent(now)} · ${Money.compact(limit - (after[key] ?? 0))} left`,
				over: false,
			};
	}
	return null;
}

const toPeriod = (date: string) => date.slice(0, 7);

/**
 * Creates or updates a transaction. Paints at once, then swaps in the stored
 * row; returns the budget alert this save triggered, if any.
 */
export async function saveTransaction(
	payload: ITransaction,
	editing?: Transaction | null,
	repeatMonthly = false,
): Promise<BudgetAlert | null> {
	const month = Month.of(Dates.parse(payload.date));
	const row: ITransaction = {
		...payload,
		month: MONTHS[month.month - 1],
		year: String(month.year),
	};
	const before = budgetUsage(get(), month);
	const tempId = editing?.id ?? `local-${crypto.randomUUID()}`;
	upsert({ ...row, id: tempId, pending: true });
	const after = budgetUsage(get(), month);

	try {
		if (editing) {
			await DataBaseClient.Transaction.update({ ...row, id: editing.id });
			upsert({ ...row, id: editing.id });
		} else {
			const saved = await DataBaseClient.Transaction.create(row);
			upsert(saved, tempId);
			bumpUsage(row.category);
		}
		if (repeatMonthly && !editing) {
			await DataBaseClient.Recurring.create({
				createdAt: Date.now(),
				description: row.description,
				amount: row.amount,
				category: row.category,
				type: row.type,
				tag: row.tag,
				dayOfMonth: Dates_day(row.date),
				active: true,
				lastPeriod: toPeriod(row.date),
			});
		}
	} catch (error) {
		if (editing) upsert(editing, tempId);
		else removeRow(tempId);
		toast.error("Couldn't save. Check the connection and try again.");
		throw error;
	}
	return row.type === "expense" ? crossed(before, after, row.category) : null;
}

const Dates_day = (iso: string) => Number(iso.slice(8, 10)) || 1;

function bumpUsage(category: string) {
	const { counts: usage, lastRefreshed } = useCategoryUsageStore.getState();
	const next = { ...usage, [category]: (usage[category] ?? 0) + 1 };
	useCategoryUsageStore
		.getState()
		.setCategoryUsage(next, lastRefreshed ?? new Date().toISOString());
	void DataBaseClient.CategoryUsage.set({
		counts: next,
		lastRefreshed: lastRefreshed ?? new Date().toISOString(),
	}).catch(() => {});
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** Hides the row now and deletes it after the undo window. */
export function deleteTransaction(t: Transaction) {
	set((s) => ({ hidden: { ...s.hidden, [t.id]: true } }));
	const label =
		t.description ||
		categoryTitle(categoryIndex().get(t.category)) ||
		"transaction";
	const timer = setTimeout(async () => {
		timers.delete(t.id);
		try {
			await DataBaseClient.Transaction.delete(t.id);
			removeRow(t.id);
		} catch {
			toast.error("Couldn't delete. It's back in the list.");
		} finally {
			set((s) => {
				const { [t.id]: _, ...rest } = s.hidden;
				return { hidden: rest };
			});
		}
	}, UNDO_MS);
	timers.set(t.id, timer);
	toast.show({
		kind: "info",
		message: `Deleted “${label}”`,
		actionTitle: "Undo",
		duration: UNDO_MS,
		action: () => undoDelete(t.id),
	});
}

export function undoDelete(id: string) {
	const timer = timers.get(id);
	if (timer) clearTimeout(timer);
	timers.delete(id);
	set((s) => {
		const { [id]: _, ...rest } = s.hidden;
		return { hidden: rest };
	});
	toast.dismiss();
}

/** Deletes still waiting go out now (tab closing). */
window.addEventListener("pagehide", () => {
	for (const [id, timer] of timers) {
		clearTimeout(timer);
		void DataBaseClient.Transaction.delete(id).catch(() => {});
	}
	timers.clear();
});

export async function setBudgets(limits: Record<string, number>) {
	const clean = Object.fromEntries(
		Object.entries(limits).filter(([, v]) => v > 0),
	);
	const previous = get().budgets;
	set({ budgets: { limits: clean } });
	try {
		await api.put("/settings/budgets", { limits: clean });
	} catch (error) {
		set({ budgets: previous });
		toast.error("Couldn't save the budgets.");
		throw error;
	}
}
