import { useMemo } from "react";
import { useCategoryStore } from "../../stores/category";
import { budgetUsage, useLedger } from "../../stores/ledger";
import type { MonthKey } from "../../ui/format";

/** Spent per budget key in a month, re-computed when rows or categories change. */
export function useBudgetUsage(month: MonthKey) {
	const byYear = useLedger((s) => s.byYear);
	const hidden = useLedger((s) => s.hidden);
	const categories = useCategoryStore((s) => s.categories);
	// biome-ignore lint/correctness/useExhaustiveDependencies: byYear, hidden and categories are what budgetUsage reads through getState().
	return useMemo(
		() => budgetUsage(useLedger.getState(), month),
		[byYear, hidden, categories, month.year, month.month],
	);
}

/** Ring and bar tint: income below 80%, warn up to 100%, expense over. */
export const tintClass = (ratio: number) =>
	ratio >= 1 ? "text-expense" : ratio >= 0.8 ? "text-warn" : "text-income";

export const fillClass = (ratio: number) =>
	ratio >= 1 ? "bg-expense" : ratio >= 0.8 ? "bg-warn" : "bg-income";
