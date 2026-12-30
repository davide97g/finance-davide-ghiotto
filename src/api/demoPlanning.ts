/** Forecast, subscriptions, household and bank rules for the dev-only demo. */
import type { Transaction } from "../models/transaction";

const pad = (n: number) => String(n).padStart(2, "0");
const at = (days: number) => {
	const d = new Date(Date.now() + days * 86_400_000);
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

let settleUp = true;
let settled = false;
const household = () => ({
	members: [
		{ uid: "demo", name: "Davide", photoURL: null },
		{ uid: "anna", name: "Anna", photoURL: null },
	],
	settleUp,
	settledAt: settleUp ? Date.now() : null,
	paid: {},
	transfers:
		settleUp && !settled ? [{ from: "anna", to: "demo", amount: 42.5 }] : [],
});

const sub = (
	label: string,
	amount: number,
	extra: Record<string, unknown> = {},
) => ({
	key: `expense|${label.toLowerCase()}`,
	label,
	everyMonths: 1,
	amount,
	fixed: true,
	lastDate: at(-20),
	nextDate: at(10),
	categoryId: "c8" as string | null,
	priceChange: null as { from: number; to: number; date: string } | null,
	templateId: null as string | null,
	ignored: false,
	...extra,
});
let subscriptions = [
	sub("Affitto", 950, { categoryId: "c3", templateId: "r1", nextDate: at(2) }),
	sub("Netflix", 15.99, {
		templateId: "r2",
		priceChange: { from: 13.99, to: 15.99, date: at(-20) },
	}),
	sub("Luce e gas", 104.2, { categoryId: "c7", fixed: false }),
	sub("Spotify", 10.99, { categoryId: null }),
	sub("Assicurazione auto", 420, {
		categoryId: "c4",
		everyMonths: 12,
		nextDate: at(80),
	}),
];

let rules: Record<string, unknown>[] = [
	{
		id: "br1",
		pattern: "ESSELUNGA",
		type: "expense",
		action: "import",
		category: "c1",
		tag: null,
	},
];

export function demoPlanning(
	method: string,
	path: string,
	b: Record<string, unknown>,
	transactions: Transaction[],
): unknown {
	if (path === "/household") {
		if (method === "PUT") {
			settleUp = !!b.settleUp;
			settled = false;
		}
		return household();
	}
	if (path === "/household/settle") {
		settled = true;
		return household();
	}
	if (path === "/subscriptions")
		return subscriptions.map((s) => ({
			...s,
			yearly: (s.amount * 12) / s.everyMonths,
		}));
	if (path === "/subscriptions/ignore") {
		subscriptions = subscriptions.map((s) =>
			s.key === b.key ? { ...s, ignored: !!b.ignored } : s,
		);
		return { ok: true };
	}
	if (path === "/subscriptions/track") {
		subscriptions = subscriptions.map((s) =>
			s.key === b.key
				? {
						...s,
						templateId: "new",
						categoryId: String(b.category ?? s.categoryId),
					}
				: s,
		);
		return { ok: true };
	}
	if (path === "/bank/rules" && method === "GET") return rules;
	if (path === "/bank/rules") {
		const rule = { ...b, id: `br${Date.now()}` };
		rules = [rule, ...rules];
		return { ...rule, applied: 0 };
	}
	if (path.startsWith("/bank/rules/")) {
		rules = rules.filter((r) => !path.endsWith(`/${r.id}`));
		return { ok: true };
	}
	if (path !== "/forecast") return undefined;

	const month = at(0).slice(0, 7);
	const spent = transactions
		.filter((t) => t.type === "expense" && t.date.startsWith(month))
		.reduce((sum, t) => sum + t.amount, 0);
	const now = new Date();
	const daysLeft =
		new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() -
		now.getDate() +
		1;
	const upcoming = [
		{
			label: "Luce e gas",
			date: at(0),
			amount: 104.2,
			type: "expense",
			categoryId: "c7",
			source: "detected",
		},
		{
			label: "Netflix",
			date: at(1),
			amount: 15.99,
			type: "expense",
			categoryId: "c8",
			source: "template",
		},
	];
	const bills = 120.19;
	const available = Math.max(2200, Math.ceil((spent + bills) / 100) * 100);
	const safe = available - spent - bills;
	return {
		month,
		basis: "budget",
		available,
		income: 4950,
		expectedIncome: 0,
		spent,
		bills,
		safe,
		daysLeft,
		perDay: Math.max(safe, 0) / daysLeft,
		dailyUsual: 27.4,
		projectedSpent: spent + bills + 27.4 * (daysLeft - 1),
		projectedCash: 24_500,
		upcoming,
	};
}
