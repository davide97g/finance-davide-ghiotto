import { expect, test } from "bun:test";
import { forecast } from "./forecast";

const base = {
	today: "2026-12-22",
	income: 2000,
	spent: 1000,
	upcoming: [
		{
			label: "Salary",
			date: "2026-12-27",
			amount: 500,
			type: "earning" as const,
			categoryId: null,
			source: "detected" as const,
		},
		{
			label: "Rent",
			date: "2026-12-24",
			amount: 300,
			type: "expense" as const,
			categoryId: null,
			source: "template" as const,
		},
	],
	budget: null,
	dailyUsual: 20,
	cash: 5000,
};

test("without a budget: income minus spending and bills to come", () => {
	const f = forecast(base);
	expect(f).toMatchObject({
		basis: "income",
		safe: 1200,
		daysLeft: 10,
		perDay: 120,
	});
	expect(f.projectedSpent).toBe(1000 + 300 + 9 * 20);
	expect(f.projectedCash).toBe(5000 + 500 - 300 - 180);
	expect(f.upcoming.map((u) => u.label)).toEqual(["Rent", "Salary"]);
});

test("with a budget: income does not raise it", () => {
	expect(forecast({ ...base, budget: 1500 })).toMatchObject({
		basis: "budget",
		safe: 200,
	});
});

test("overspent: safe is negative, the daily amount stops at zero", () => {
	const f = forecast({ ...base, budget: 1100, cash: null });
	expect(f.safe).toBe(-200);
	expect(f.perDay).toBe(0);
	expect(f.projectedCash).toBeNull();
});
