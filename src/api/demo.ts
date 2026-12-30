/**
 * Dev-only sample backend, like the iOS `-demo` launch argument: open
 * `http://localhost:8080/?demo` once (it sticks in localStorage, `?demo=off`
 * clears it) and every API call is answered here, with no server and no
 * login. `http.ts` only imports this under `import.meta.env.DEV`, so it never
 * ships.
 */
import type { Transaction } from "../models/transaction";
import { demoInvestments, demoInvestmentsTotal } from "./demoInvestments";
import { demoPlanning } from "./demoPlanning";

const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];

export { demoEnabled } from "./demoFlag";

const categories = [
	{ id: "c1", name: "groceries 🛒", type: "expense", color: "#3f8600" },
	{ id: "c2", name: "restaurants 🍣", type: "expense", color: "#d4380d" },
	{ id: "c3", name: "house 🏠", type: "expense", color: "#1d39c4" },
	{ id: "c4", name: "car 🚗", type: "expense", color: "#531dab" },
	{ id: "c5", name: "fun 🎉", type: "expense", color: "#c41d7f" },
	{ id: "c6", name: "health 💊", type: "expense", color: "#08979c" },
	{ id: "c7", name: "bills ⚡️", type: "expense", color: "#d48806" },
	{ id: "c8", name: "subscriptions 📺", type: "expense", color: "#595959" },
	{ id: "e1", name: "salary 💼", type: "earning", color: "#389e0d" },
	{ id: "e2", name: "refunds ↩️", type: "earning", color: "#0958d9" },
];
const tags = [
	{ id: "t1", name: "Vacanze" },
	{ id: "t2", name: "Regali" },
];

let seed = 7;
const rand = () => {
	seed = (seed * 16807) % 2147483647;
	return (seed - 1) / 2147483646;
};

const pad = (n: number) => String(n).padStart(2, "0");

function buildTransactions(): Transaction[] {
	const rows: Transaction[] = [];
	const now = new Date();
	const samples: [string, string, number, number][] = [
		["c1", "Esselunga", 25, 95],
		["c1", "Mercato", 10, 30],
		["c2", "Sushi", 30, 70],
		["c2", "Pizzeria", 20, 45],
		["c5", "Cinema", 12, 24],
		["c4", "Benzina", 50, 80],
		["c6", "Farmacia", 8, 35],
		["c5", "Concerto", 40, 90],
	];
	let id = 0;
	for (let back = 0; back < 14; back++) {
		const d = new Date(now.getFullYear(), now.getMonth() - back, 1);
		const y = d.getFullYear();
		const m = d.getMonth();
		const lastDay =
			back === 0 ? now.getDate() : new Date(y, m + 1, 0).getDate();
		const add = (
			day: number,
			category: string,
			description: string,
			amount: number,
			type: "expense" | "earning",
			extra: Partial<Transaction> = {},
		) => {
			if (day > lastDay) return;
			rows.push({
				id: `d${++id}`,
				date: `${y}-${pad(m + 1)}-${pad(day)}`,
				month: MONTHS[m],
				year: String(y),
				amount: Math.round(amount * 100) / 100,
				description,
				category,
				type,
				createdAt: new Date(y, m, day, 12).getTime() + id,
				...extra,
			});
		};
		add(1, "c3", "Affitto", 950, "expense", { recurringId: "r1" });
		add(27, "e1", "Stipendio", 2475, "earning");
		add(27, "e1", "Stipendio Kri", 2475, "earning");
		add(5, "c8", "Netflix", 13.99, "expense", { recurringId: "r2" });
		add(12, "c7", "Luce e gas", 80 + rand() * 60, "expense");
		for (let i = 0; i < 16; i++) {
			const [cat, text, lo, hi] = samples[Math.floor(rand() * samples.length)];
			add(
				1 + Math.floor(rand() * 28),
				cat,
				text,
				lo + rand() * (hi - lo),
				"expense",
				{
					...(rand() < 0.1 ? { tag: "t1" } : {}),
					...(i % 5 === 4 ? {} : { paidBy: i % 5 < 3 ? "demo" : "anna" }),
				},
			);
		}
		if (back % 3 === 1) add(15, "e2", "Rimborso Amazon", 34.9, "earning");
	}
	return rows;
}

let transactions = buildTransactions();
let budgets: { limits: Record<string, number> } = {
	limits: { total: 2200, c1: 320, c2: 180, c5: 150, c4: 140 },
};
interface DemoItem {
	id: string;
	label: string;
	checked: boolean;
	note?: string;
	photoURL?: string;
}
let groceries: DemoItem[] = [
	"Milk",
	"Eggs",
	"Basil",
	"Parmigiano",
	"Coffee beans",
	"Lemons",
].map((label, i) => ({
	id: `g${i}`,
	label,
	checked: i >= 4,
	...(i === 0 && { note: "Lactose-free, 2 bottles" }),
}));
let todo: DemoItem[] = [
	{ id: "td1", label: "Pay condo fees", checked: false },
	{ id: "td2", label: "Book car service", checked: false },
];
let recurring = [
	{
		id: "r1",
		description: "Affitto",
		amount: 950,
		category: "c3",
		type: "expense",
		dayOfMonth: 1,
		active: true,
		lastPeriod: "2026-12",
	},
];

const iso = (d: Date) => d.toISOString();
const bankAccounts = [
	{
		id: "a1",
		sessionId: "s1",
		aspspName: "Intesa Sanpaolo",
		name: "Conto Famiglia",
		iban: "IT60X0542811101000000123456",
		currency: "EUR",
		enabled: true,
		balance: 8412.37,
		balanceAt: null,
		lastSyncAt: iso(new Date(Date.now() - 3 * 3600_000)),
		lastSyncError: null,
	},
	{
		id: "a2",
		sessionId: "s2",
		aspspName: "Revolut",
		name: "Main",
		iban: "LT123250012345678901",
		currency: "EUR",
		enabled: true,
		balance: 1204.1,
		balanceAt: null,
		lastSyncAt: null,
		lastSyncError: null,
	},
	{
		id: "a3",
		sessionId: "s3",
		aspspName: "Trade Republic",
		name: "Cash",
		iban: "DE89370400440532013000",
		currency: "EUR",
		enabled: true,
		balance: 15030,
		balanceAt: null,
		lastSyncAt: null,
		lastSyncError: null,
	},
	// A USD pocket: its balance counts in euros at the ECB rate.
	{
		id: "a4",
		sessionId: "s2",
		aspspName: "Revolut",
		name: "USD",
		iban: "LT123250012345678902",
		currency: "USD",
		enabled: true,
		balance: 250,
		balanceEur: 238.1,
		balanceAt: null,
		lastSyncAt: null,
		lastSyncError: null,
	},
];
const bankSessions = [
	["s1", "Intesa Sanpaolo", "IT", 120],
	["s2", "Revolut", "IT", 90],
	["s3", "Trade Republic", "DE", 9],
].map(([id, aspspName, aspspCountry, days]) => ({
	id,
	aspspName,
	aspspCountry,
	status: "AUTHORIZED",
	validUntil: iso(new Date(Date.now() + Number(days) * 86_400_000)),
}));

const today = new Date();
const dayAgo = (n: number) => {
	const d = new Date(
		today.getFullYear(),
		today.getMonth(),
		today.getDate() - n,
	);
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
let movements = [
	[
		"m1",
		"a1",
		0,
		64.2,
		"expense",
		"ESSELUNGA MILANO",
		"Pagamento POS",
		"new",
		null,
	],
	["m2", "a2", 0, 13.99, "expense", "Netflix", "Netflix.com", "imported", "c8"],
	["m8", "a2", 2, 11.1, "expense", "Amazon US", "Card payment", "new", null],
	["m7", "a4", 5, 18, "expense", "Steam", "Card payment", "new", null],
	[
		"m3",
		"a1",
		1,
		2475,
		"earning",
		"BITROCK SRL",
		"Stipendio",
		"imported",
		"e1",
	],
	["m4", "a2", 1, 42.5, "expense", "Sushi Zen", "Card payment", "new", null],
	[
		"m5",
		"a1",
		3,
		950,
		"expense",
		"Condominio Via Roma",
		"Bonifico affitto",
		"imported",
		"c3",
	],
	[
		"m6",
		"a3",
		4,
		31.12,
		"earning",
		null,
		"Interest payment",
		"dismissed",
		null,
	],
].map(
	([
		id,
		accountId,
		ago,
		amount,
		type,
		counterparty,
		description,
		status,
		category,
	]) => {
		const account = bankAccounts.find((a) => a.id === accountId);
		const usd = accountId === "a4";
		return {
			id: id as string,
			accountId: accountId as string,
			aspspName: account?.aspspName ?? "",
			accountName: account?.name ?? null,
			iban: account?.iban ?? null,
			date: dayAgo(ago as number),
			amount: amount as number,
			currency: usd ? "USD" : "EUR",
			amountEur: usd ? 17.14 : (amount as number),
			// A card payment abroad on a euro account, and the USD pocket.
			original:
				id === "m8"
					? { amount: 12, currency: "USD" }
					: usd
						? { amount: amount as number, currency: "USD" }
						: null,
			type: type as string,
			counterparty: counterparty as string | null,
			description: description as string,
			status: status as string,
			transactionId: category ? "x" : null,
			matchedBy: (id === "m2" ? "auto" : category ? "import" : null) as
				| string
				| null,
			category: category as string | null,
		};
	},
);

const json = <T>(value: T) => JSON.parse(JSON.stringify(value)) as T;

let goal: Record<string, unknown> = {
	amount: 100000,
	date: `${today.getFullYear() + 3}-12-31`,
	label: "House deposit",
};

let pots: Record<string, unknown> = {
	goals: [
		{
			id: "p1",
			label: "Summer holiday",
			amount: 3000,
			saved: 1150,
			date: `${today.getFullYear() + 1}-06-30`,
		},
		{ id: "p2", label: "Emergency fund", amount: 6000, saved: 6000 },
	],
};

const demoCash = () =>
	bankAccounts
		.filter((a) => a.enabled)
		.reduce((sum, a) => {
			const eur = (a as { balanceEur?: number | null }).balanceEur;
			return sum + (eur ?? (a.currency === "EUR" ? a.balance : 0));
		}, 0);

/**
 * Months ending at today's bank total; the last four read from snapshots.
 * Investments were first tracked five months ago, drifting up to today's.
 */
function demoNetWorth(count: number) {
	const current = demoCash();
	const invested = demoInvestmentsTotal();
	const tracked = 5;
	let s = 11;
	const r = () => {
		s = (s * 16807) % 2147483647;
		return (s - 1) / 2147483646;
	};
	const points: {
		month: string;
		value: number;
		estimated: boolean;
		cash: number;
		investments: number | null;
	}[] = [];
	let value = current;
	for (let back = 0; back < count; back++) {
		const d = new Date(today.getFullYear(), today.getMonth() - back, 1);
		const cash = Math.round(value * 100) / 100;
		const investments =
			invested > 0 && back < tracked
				? Math.round(invested * (1 - back * 0.018 + (back % 2) * 0.006) * 100) /
					100
				: null;
		points.unshift({
			month: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`,
			value: Math.round((cash + (investments ?? 0)) * 100) / 100,
			cash,
			investments,
			estimated: back > 3,
		});
		value -= 780 + (r() * 1350 - 650);
		if (back === 7) value += 2400; // a summer holiday dip, walking back
	}
	const since = new Date(
		today.getFullYear(),
		today.getMonth() - Math.min(tracked, count) + 1,
		1,
	);
	return {
		source: "bank",
		asOf: dayAgo(0),
		current: points[points.length - 1].value,
		cash: Math.round(current * 100) / 100,
		investments: invested > 0 ? invested : null,
		investmentsSince:
			invested > 0
				? `${since.getFullYear()}-${pad(since.getMonth() + 1)}`
				: null,
		accounts: bankAccounts.filter((a) => a.enabled).length,
		since: points[Math.max(points.length - 4, 0)].month,
		points,
	};
}

let demoPhoto: string | null = null;
const demoUser = () => ({
	uid: "demo",
	email: "davide@example.com",
	displayName: "Davide Ghiotto",
	photoURL: demoPhoto,
	isAdmin: true,
});

/** Answers one API call. Unknown routes resolve to `{}`. */
export async function demoRequest(
	method: string,
	fullPath: string,
	body?: unknown,
): Promise<unknown> {
	await new Promise((r) => setTimeout(r, 120));
	const url = new URL(fullPath, "http://demo");
	const path = url.pathname;
	const q = url.searchParams;
	const b = (body ?? {}) as Record<string, unknown>;

	if (path === "/auth/me" || path === "/auth/login") return demoUser();
	// The photo stays a data URL in memory; the real API serves a versioned URL.
	if (path === "/profile/photo" && method === "PUT") {
		demoPhoto = typeof b.image === "string" ? b.image : null;
		return demoUser();
	}
	if (path === "/profile/photo" && method === "DELETE") {
		demoPhoto = null;
		return demoUser();
	}
	if (path === "/auth/logout") return {};

	if (path === "/transactions" && method === "GET")
		return json(
			transactions.filter(
				(t) =>
					(!q.get("year") || t.year === q.get("year")) &&
					(!q.get("month") || t.month === q.get("month")) &&
					(!q.get("type") || t.type === q.get("type")),
			),
		);
	if (path === "/transactions" && method === "POST") {
		const row = {
			...(b as unknown as Transaction),
			id: String(b.id ?? `d${Date.now()}`),
		};
		transactions = [...transactions.filter((t) => t.id !== row.id), row];
		return row;
	}
	const tx = path.match(/^\/transactions\/(.+)$/);
	if (tx && method === "PUT") {
		transactions = transactions.map((t) =>
			t.id === tx[1] ? ({ ...t, ...b } as Transaction) : t,
		);
		return {};
	}
	if (tx && method === "DELETE") {
		transactions = transactions.filter((t) => t.id !== tx[1]);
		return {};
	}

	if (path === "/categories") return json(categories);
	if (path === "/tags") return json(tags);
	if (path === "/recurring" && method === "GET") return json(recurring);
	if (path === "/recurring" && method === "POST") {
		const row = { ...(b as (typeof recurring)[number]), id: `r${Date.now()}` };
		recurring = [...recurring, row];
		return row;
	}
	if (path === "/recurring/sync") return { created: 0 };
	if (path === "/settings/budgets") {
		if (method === "PUT") budgets = b as typeof budgets;
		return json(budgets);
	}
	if (path === "/settings/categoryUsage")
		return {
			counts: { c1: 40, c2: 22, c5: 12, c4: 10, c3: 6, e1: 12 },
			lastRefreshed: new Date().toISOString(),
		};
	if (path === "/settings/goal") {
		if (method === "PUT") goal = b as typeof goal;
		return json(goal);
	}
	const invest = demoInvestments(method, path, q, b, goal, demoCash());
	if (invest !== undefined) return json(invest);
	if (path === "/settings/goals") {
		if (method === "PUT") pots = b as typeof pots;
		return json(pots);
	}
	if (path.startsWith("/settings")) return null;
	if (path === "/networth") return demoNetWorth(Number(q.get("months") ?? 12));

	for (const [name, list, setList] of [
		["groceries", () => groceries, (v: typeof groceries) => (groceries = v)],
		["todo", () => todo, (v: typeof todo) => (todo = v)],
	] as const) {
		if (path === `/${name}` && method === "GET") return json(list());
		if (path === `/${name}` && method === "POST") {
			const row = {
				id: `${name}${Date.now()}`,
				label: String(b.label ?? ""),
				checked: !!b.checked,
			};
			setList([row, ...list()]);
			return row;
		}
		// Photos stay data URLs in memory; the real API serves versioned URLs.
		const photo = path.match(new RegExp(`^/${name}/photo/(.+)$`));
		if (photo) {
			const row = list().find((x) => x.id === photo[1]);
			if (!row) throw new Error("not found");
			const updated = {
				...row,
				photoURL: method === "PUT" ? String(b.image) : undefined,
			};
			setList(list().map((x) => (x.id === row.id ? updated : x)));
			return updated;
		}
		const m = path.match(new RegExp(`^/${name}/(.+)$`));
		if (m && (method === "PATCH" || method === "PUT")) {
			const updated = {
				...list().find((x) => x.id === m[1]),
				...b,
			} as ReturnType<typeof list>[number];
			setList(list().map((x) => (x.id === m[1] ? updated : x)));
			return updated ?? {};
		}
		if (m && method === "DELETE") {
			setList(list().filter((x) => x.id !== m[1]));
			return {};
		}
	}

	if (path === "/bank/status")
		return {
			redirectUrl: "",
			inbox: movements.filter((m) => m.status === "new").length,
			sessions: bankSessions,
			accounts: bankAccounts,
		};
	if (path === "/bank/movements") {
		const month = q.get("month") ?? "";
		const rows = movements.filter(
			(m) =>
				m.date.startsWith(month) &&
				(!q.get("account") || m.accountId === q.get("account")),
		);
		const total = (type: string) =>
			rows.filter((m) => m.type === type).reduce((s, m) => s + m.amountEur, 0);
		return {
			month,
			totals: { in: total("earning"), out: total("expense") },
			movements: rows,
		};
	}
	if (path === "/bank/transactions" && method === "GET")
		return movements
			.filter((m) => m.status === (q.get("status") ?? "new"))
			.map((m) => ({
				...m,
				suggestedCategory: m.id === "m1" ? "c1" : m.id === "m4" ? "c2" : null,
				match: null,
			}));
	const unlink = path.match(/^\/bank\/transactions\/(.+)\/unlink$/);
	if (unlink) {
		movements = movements.map((m) =>
			m.id === unlink[1]
				? {
						...m,
						status: "new",
						transactionId: null,
						category: null,
						matchedBy: "unlinked",
					}
				: m,
		);
		return { ok: true };
	}
	const imp = path.match(/^\/bank\/transactions\/(.+)\/(import|link)$/);
	if (imp) {
		movements = movements.map((m) =>
			m.id === imp[1]
				? {
						...m,
						status: "imported",
						category: String(b.category ?? ""),
						matchedBy: imp[2] === "link" ? "manual" : "import",
					}
				: m,
		);
		return imp[2] === "link"
			? { ok: true }
			: { id: `d${Date.now()}`, ...b, date: dayAgo(0) };
	}
	if (path === "/bank/transactions/status") {
		const ids = new Set((b.ids as string[]) ?? []);
		movements = movements.map((m) =>
			ids.has(m.id) ? { ...m, status: String(b.status) } : m,
		);
		return { updated: ids.size };
	}
	const planned = demoPlanning(method, path, b, transactions);
	if (planned !== undefined) return json(planned);
	if (path === "/bank/sync") return { accounts: 3, added: 0 };
	if (path === "/bank/aspsps") return [];
	return {};
}
