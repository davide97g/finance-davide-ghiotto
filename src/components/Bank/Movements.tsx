import {
	ArrowDownLeft,
	ArrowUpRight,
	ChevronLeft,
	ChevronRight,
	Search,
} from "lucide-react";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useState,
} from "react";
import { Bank, type BankStatus, type MovementsPage } from "../../api/bank";
import { onCollectionChange } from "../../api/realtime";
import type { Category } from "../../models/category";
import { Input } from "../ui/input";
import { card, errorText, money } from "./format";

type Movement = MovementsPage["movements"][number];

const thisMonth = () => new Date().toISOString().slice(0, 7);

const shiftMonth = (month: string, delta: number) => {
	const [year, m] = month.split("-").map(Number);
	const date = new Date(Date.UTC(year, m - 1 + delta, 1));
	return date.toISOString().slice(0, 7);
};

const monthLabel = (month: string) =>
	new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", {
		month: "long",
		year: "numeric",
		timeZone: "UTC",
	});

const dayLabel = (date: string) => {
	const today = new Date().toISOString().slice(0, 10);
	const yesterday = new Date(Date.now() - 86_400_000)
		.toISOString()
		.slice(0, 10);
	if (date === today) return "Today";
	if (date === yesterday) return "Yesterday";
	return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
		weekday: "long",
		day: "numeric",
		month: "long",
		timeZone: "UTC",
	});
};

/** Brand-ish colour per bank, so rows from different accounts tell apart. */
const bankColor = (name: string) => {
	const n = name.toLowerCase();
	if (n.includes("intesa")) return "#0b7a3e";
	if (n.includes("revolut")) return "#0666eb";
	if (n.includes("trade republic")) return "#6b7280";
	let hash = 0;
	for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) % 360;
	return `hsl(${hash} 55% 42%)`;
};

const shortBank = (name: string) =>
	name.length > 14 ? name.split(" ")[0] : name;

const signed = (m: { type: string; amount: number; currency: string }) =>
	`${m.type === "expense" ? "−" : "+"}${money(m.amount, m.currency)}`;

export default function Movements({
	status,
	categories,
}: {
	status: BankStatus;
	categories: Category[];
}) {
	const [month, setMonth] = useState(thisMonth);
	const [account, setAccount] = useState("");
	const [query, setQuery] = useState("");
	const [q, setQ] = useState("");
	const [page, setPage] = useState<MovementsPage | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [open, setOpen] = useState<string | null>(null);

	// Search hits the server, a beat after typing stops.
	useEffect(() => {
		const timer = setTimeout(() => setQ(query.trim()), 250);
		return () => clearTimeout(timer);
	}, [query]);

	const load = useCallback(async () => {
		try {
			setPage(
				await Bank.monthMovements({
					month,
					account: account || undefined,
					q: q || undefined,
				}),
			);
			setError(null);
		} catch (err) {
			setError(errorText(err));
		}
	}, [month, account, q]);

	useEffect(() => {
		void load();
		return onCollectionChange("bank", () => void load());
	}, [load]);

	const categoryById = useMemo(
		() => new Map(categories.map((c) => [c.id, c])),
		[categories],
	);

	const accounts = status.accounts;
	const selected = accounts.find((a) => a.id === account);
	const balance = useMemo(() => {
		const pool = selected ? [selected] : accounts.filter((a) => a.enabled);
		const eur = pool.filter(
			(a) => a.balance !== null && (a.currency ?? "EUR") === "EUR",
		);
		return {
			total: eur.reduce((sum, a) => sum + (a.balance ?? 0), 0),
			count: eur.length,
		};
	}, [accounts, selected]);

	const days = useMemo(() => {
		const groups = new Map<string, Movement[]>();
		for (const m of page?.movements ?? []) {
			const list = groups.get(m.date) ?? [];
			list.push(m);
			groups.set(m.date, list);
		}
		return [...groups.entries()].map(([date, items]) => ({
			date,
			items,
			hasEur: items.some((m) => m.currency === "EUR"),
			net: items
				.filter((m) => m.currency === "EUR")
				.reduce(
					(sum, m) => sum + (m.type === "earning" ? m.amount : -m.amount),
					0,
				),
		}));
	}, [page]);

	const net = page ? page.totals.in - page.totals.out : 0;

	return (
		<div className="flex flex-col gap-4">
			{/* Balance */}
			<div className={`${card} px-5 py-4`}>
				<p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
					{selected
						? `${selected.aspspName} · ${selected.name ?? "Account"}`
						: `Balance · ${balance.count} account${balance.count === 1 ? "" : "s"}`}
				</p>
				<p className="mt-1 text-[1.9rem] font-extrabold tracking-tight tabular-nums text-foreground">
					{money(balance.total)}
				</p>
			</div>

			{/* Account filter */}
			<div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
				<Chip active={!account} onClick={() => setAccount("")}>
					All accounts
				</Chip>
				{accounts.map((a) => (
					<Chip
						key={a.id}
						active={account === a.id}
						onClick={() => setAccount(a.id)}
						color={bankColor(a.aspspName)}
					>
						{shortBank(a.aspspName)}
						{a.iban ? ` ·${a.iban.slice(-4)}` : ""}
					</Chip>
				))}
			</div>

			{/* Month + search */}
			<div className="flex items-center gap-2">
				<div className="flex items-center rounded-xl bg-secondary/70">
					<button
						type="button"
						aria-label="Previous month"
						onClick={() => setMonth((m) => shiftMonth(m, -1))}
						className="p-2 text-muted-foreground hover:text-foreground"
					>
						<ChevronLeft className="h-4 w-4" />
					</button>
					<span className="w-32 text-center text-sm font-semibold capitalize">
						{monthLabel(month)}
					</span>
					<button
						type="button"
						aria-label="Next month"
						disabled={month >= thisMonth()}
						onClick={() => setMonth((m) => shiftMonth(m, 1))}
						className="p-2 text-muted-foreground hover:text-foreground disabled:opacity-30"
					>
						<ChevronRight className="h-4 w-4" />
					</button>
				</div>
				<div className="relative flex-1">
					<Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
					<Input
						className="h-9 pl-8 text-sm"
						placeholder="Search payee or description"
						value={query}
						onChange={(event) => setQuery(event.target.value)}
					/>
				</div>
			</div>

			{/* Month totals */}
			{page && (
				<div className="grid grid-cols-3 gap-2">
					<Stat label="In" value={`+${money(page.totals.in)}`} tone="earning" />
					<Stat
						label="Out"
						value={`−${money(page.totals.out)}`}
						tone="expense"
					/>
					<Stat
						label="Net"
						value={`${net < 0 ? "−" : "+"}${money(Math.abs(net))}`}
						tone={net < 0 ? "expense" : "earning"}
					/>
				</div>
			)}

			{error && (
				<p className="text-sm text-red-600 dark:text-red-400">{error}</p>
			)}

			{/* Movements by day */}
			{!page ? (
				<p className="px-1 text-sm text-muted-foreground">Loading…</p>
			) : days.length === 0 ? (
				<div className={`${card} px-5 py-6 text-sm text-muted-foreground`}>
					No movements in {monthLabel(month)}
					{q ? ` matching “${q}”` : ""}.
				</div>
			) : (
				days.map((day) => (
					<section key={day.date}>
						<div className="mb-1.5 flex items-baseline justify-between px-1">
							<h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
								{dayLabel(day.date)}
							</h3>
							{day.hasEur && (
								<span className="text-[11px] tabular-nums text-muted-foreground">
									{day.net < 0 ? "−" : "+"}
									{money(Math.abs(day.net))}
								</span>
							)}
						</div>
						<ul className={`${card} divide-y divide-border/50`}>
							{day.items.map((m) => (
								<Row
									key={m.id}
									movement={m}
									category={
										m.category ? categoryById.get(m.category) : undefined
									}
									open={open === m.id}
									onToggle={() => setOpen(open === m.id ? null : m.id)}
								/>
							))}
						</ul>
					</section>
				))
			)}
		</div>
	);
}

function Chip({
	active,
	onClick,
	color,
	children,
}: {
	active: boolean;
	onClick: () => void;
	color?: string;
	children: ReactNode;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
				active
					? "border-primary bg-primary text-primary-foreground"
					: "border-border bg-card/70 text-muted-foreground hover:text-foreground"
			}`}
		>
			{color && (
				<span
					className="h-2 w-2 rounded-full"
					style={{ backgroundColor: color }}
				/>
			)}
			{children}
		</button>
	);
}

function Stat({
	label,
	value,
	tone,
}: {
	label: string;
	value: string;
	tone: "expense" | "earning";
}) {
	return (
		<div className="rounded-xl bg-card/70 border border-card/80 px-3 py-2">
			<p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
				{label}
			</p>
			<p
				className={`truncate text-sm font-bold tabular-nums ${tone === "expense" ? "text-[#cf1322]" : "text-[#3f8600]"}`}
			>
				{value}
			</p>
		</div>
	);
}

function Row({
	movement: m,
	category,
	open,
	onToggle,
}: {
	movement: Movement;
	category?: Category;
	open: boolean;
	onToggle: () => void;
}) {
	const title = m.counterparty ?? (m.description || "Movement");
	const color = bankColor(m.aspspName);
	const isExpense = m.type === "expense";

	return (
		<li>
			<button
				type="button"
				onClick={onToggle}
				className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-secondary/40"
			>
				<div
					className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white"
					style={{ backgroundColor: color }}
				>
					{isExpense ? (
						<ArrowUpRight className="h-4 w-4" />
					) : (
						<ArrowDownLeft className="h-4 w-4" />
					)}
				</div>
				<div className="min-w-0 flex-1">
					<p className="truncate text-sm font-medium text-foreground">
						{title}
					</p>
					<div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
						<span className="truncate">
							{shortBank(m.aspspName)}
							{m.iban ? ` ·${m.iban.slice(-4)}` : ""}
						</span>
						<StatusBadge movement={m} category={category} />
					</div>
				</div>
				<span
					className={`shrink-0 text-sm font-bold tabular-nums ${isExpense ? "text-foreground" : "text-[#3f8600]"}`}
				>
					{signed(m)}
				</span>
			</button>
			{open && (
				<dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1 px-4 pb-3 pl-16 text-[12px]">
					<dt className="text-muted-foreground">Description</dt>
					<dd className="break-words text-foreground">
						{m.description || "—"}
					</dd>
					<dt className="text-muted-foreground">Account</dt>
					<dd className="text-foreground">
						{m.aspspName}
						{m.accountName ? ` · ${m.accountName}` : ""}
						{m.iban ? ` · ${m.iban}` : ""}
					</dd>
					<dt className="text-muted-foreground">Booked</dt>
					<dd className="text-foreground">{m.date}</dd>
					{m.currency !== "EUR" && (
						<>
							<dt className="text-muted-foreground">Currency</dt>
							<dd className="text-foreground">
								{m.currency} (not counted in EUR totals)
							</dd>
						</>
					)}
				</dl>
			)}
		</li>
	);
}

function StatusBadge({
	movement,
	category,
}: {
	movement: Movement;
	category?: Category;
}) {
	if (movement.status === "imported")
		return (
			<span className="flex min-w-0 items-center gap-1">
				<span
					className="h-1.5 w-1.5 shrink-0 rounded-full"
					style={{ backgroundColor: category?.color ?? "#ababab" }}
				/>
				<span className="truncate capitalize">
					{category?.name ?? "Linked"}
				</span>
			</span>
		);
	if (movement.status === "dismissed")
		return <span className="text-muted-foreground/60">· dismissed</span>;
	return (
		<span className="rounded-full bg-amber-100 px-1.5 py-px text-[10px] font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
			to review
		</span>
	);
}
