import {
	ArrowDownLeft,
	ArrowDownRight,
	ArrowUpRight,
	BarChart3,
	ChevronRight,
	Inbox,
	Loader2,
	type LucideIcon,
	Search,
	WifiOff,
} from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { Page } from "../../app/Shell";
import { cn } from "../../lib/utils";
import type { Category } from "../../models/category";
import type { Transaction } from "../../models/transaction";
import { useCategoryStore } from "../../stores/category";
import { counts, summarize, useLedger } from "../../stores/ledger";
import { useSyncStore } from "../../stores/sync";
import { haptic } from "../../stores/toast";
import { ui, useUi } from "../../stores/ui";
import { useUserStore } from "../../stores/user";
import {
	categoryTitle,
	Dates,
	Money,
	Month,
	type MonthKey,
} from "../../ui/format";
import {
	AmountView,
	Card,
	CategoryAvatar,
	categoryColor,
	DayHeader,
	EmptyState,
	RoundIcon,
	SectionHeader,
	TransactionRow,
} from "../../ui/kit";
import MonthSwitcher from "../../ui/MonthSwitcher";
import BankCard from "../bank/BankCard";
import BudgetsCard from "../budgets/BudgetsCard";
import NetWorthCard from "../networth/NetWorthSheet";
import { WrappedHomeCard } from "../wrapped/entry";
import { StackedBar, SyncBadge, TrendPill } from "./parts";

/** Port of `ios/Finance/Features/HomeView.swift`. */
export default function HomeScreen() {
	const month = useUi((s) => s.month);
	const byYear = useLedger((s) => s.byYear);
	const hidden = useLedger((s) => s.hidden);
	const loadedYears = useLedger((s) => s.loadedYears);
	const categories = useCategoryStore((s) => s.categories);
	const index = useMemo(
		() => new Map(categories.map((c) => [c.id, c])),
		[categories],
	);

	const data = useMemo(() => {
		const rowsOf = (m: MonthKey) =>
			(byYear[m.year] ?? []).filter(
				(t) => Month.contains(m, t) && !hidden[t.id],
			);
		const transactions = rowsOf(month);
		const previousRows = rowsOf(Month.previous(month));
		return {
			transactions,
			previousRows,
			summary: summarize(transactions, index),
			previous: summarize(previousRows, index),
		};
	}, [byYear, hidden, month, index]);

	return (
		<Page>
			<div className="flex flex-col gap-[22px] pb-6">
				<Header />
				<Hero summary={data.summary} previous={data.previous} month={month} />
				<Flows income={data.summary.income} expenses={data.summary.expenses} />
				<WrappedHomeCard />
				<BankCard />
				<NetWorthCard />
				<BudgetsCard month={month} />
				<Spending
					current={data.transactions}
					previous={data.previousRows}
					index={index}
					total={data.summary.expenses}
				/>
				<Recent
					transactions={data.transactions}
					month={month}
					loaded={!!loadedYears[month.year]}
				/>
			</div>
		</Page>
	);
}

// MARK: Header

function greeting() {
	const hour = new Date().getHours();
	if (hour >= 5 && hour < 12) return "Good morning";
	if (hour >= 12 && hour < 18) return "Good afternoon";
	return "Good evening";
}

function Header() {
	const navigate = useNavigate();
	const user = useUserStore((s) => s.user);
	const source = user?.displayName || user?.email || "";
	const initials =
		source
			.split(" ")
			.filter(Boolean)
			.slice(0, 2)
			.map((p) => p[0])
			.join("")
			.toUpperCase() || "·";
	const firstName = source.split(" ")[0]?.split("@")[0] || "Welcome";

	return (
		<header className="flex items-center gap-3 pt-2">
			<button
				type="button"
				aria-label="Profile"
				title="Profile"
				onClick={() => {
					haptic(6);
					ui.openProfile();
				}}
				className="pressable grid h-[46px] w-[46px] shrink-0 place-items-center rounded-full bg-lime text-[16px] font-bold text-on-lime"
			>
				{initials}
			</button>
			<div className="min-w-0 flex-1">
				<p className="text-[13px] font-medium leading-tight text-ink-2">
					{greeting()}
				</p>
				<p className="truncate text-[19px] font-semibold leading-tight text-ink">
					{firstName}
				</p>
			</div>
			<SyncBadge />
			<RoundIcon
				icon={Search}
				label="Search"
				onClick={() => navigate("/activity?search=1")}
			/>
		</header>
	);
}

// MARK: Hero

type Summary = ReturnType<typeof summarize>;

function Hero({
	summary,
	previous,
	month,
}: {
	summary: Summary;
	previous: Summary;
	month: MonthKey;
}) {
	const navigate = useNavigate();
	return (
		<section className="flex flex-col items-center rounded-[32px] bg-surface px-[14px] pb-5 pt-4">
			<MonthSwitcher well />
			<p className="pt-5 text-[14px] font-medium text-ink-2">
				Balance this month
			</p>
			<AmountView
				key={Month.id(month)}
				value={summary.net}
				size={46}
				className="mt-1.5 max-w-full text-ink animate-fade-in"
			/>
			<Comparison summary={summary} previous={previous} month={month} />

			<div className="mt-6 grid w-full grid-cols-4 gap-2.5">
				<Action
					title="Expense"
					icon={ArrowUpRight}
					primary
					run={() => ui.compose("expense")}
				/>
				<Action
					title="Income"
					icon={ArrowDownLeft}
					run={() => ui.compose("earning")}
				/>
				<Action title="Stats" icon={BarChart3} run={() => navigate("/stats")} />
				<Action
					title="Search"
					icon={Search}
					run={() => navigate("/activity?search=1")}
				/>
			</div>
		</section>
	);
}

function Comparison({
	summary,
	previous,
	month,
}: {
	summary: Summary;
	previous: Summary;
	month: MonthKey;
}) {
	const last = Month.previous(month);
	const hasPrevious = previous.income > 0 || previous.expenses > 0;
	const delta = previous.expenses - summary.expenses;
	const text = !hasPrevious
		? Month.isCurrent(month)
			? "First entries of the month"
			: `No data for ${Month.short(last)}`
		: delta >= 0
			? `${Money.compact(delta)} less spent than ${Month.name(last)}`
			: `${Money.compact(-delta)} more spent than ${Month.name(last)}`;
	const good = !hasPrevious || delta >= 0;
	const Arrow = good ? ArrowDownRight : ArrowUpRight;
	return (
		<div
			className={cn(
				"mt-3 flex h-[30px] max-w-full items-center gap-1.5 rounded-full px-3 text-[13px] font-medium",
				good ? "bg-violet-soft text-violet" : "bg-expense/10 text-expense",
			)}
		>
			<span className="grid h-[15px] w-[15px] shrink-0 place-items-center rounded-full bg-current">
				<Arrow className="h-2.5 w-2.5 text-surface" strokeWidth={3.2} />
			</span>
			<span className="num truncate tracking-normal">{text}</span>
		</div>
	);
}

function Action({
	title,
	icon: Icon,
	primary,
	run,
}: {
	title: string;
	icon: LucideIcon;
	primary?: boolean;
	run: () => void;
}) {
	return (
		<button
			type="button"
			onClick={() => {
				haptic(6);
				run();
			}}
			className="pressable group flex flex-col items-center gap-[7px]"
		>
			<span
				className={cn(
					"grid h-12 w-full place-items-center rounded-full transition-[filter] group-hover:brightness-95",
					primary ? "bg-lime text-on-lime" : "bg-well text-ink",
				)}
			>
				<Icon className="h-5 w-5" strokeWidth={2.3} />
			</span>
			<span className="text-[13px] font-medium text-ink-2">{title}</span>
		</button>
	);
}

// MARK: Flows

function Flows({ income, expenses }: { income: number; expenses: number }) {
	const net = income - expenses;
	return (
		<div className="grid grid-cols-2 gap-3">
			<FlowTile
				title="Income"
				value={income}
				icon={ArrowDownLeft}
				tone="income"
				note={
					income > 0 ? `${Money.percent(Math.max(net / income, 0))} saved` : "—"
				}
			/>
			<FlowTile
				title="Expenses"
				value={expenses}
				icon={ArrowUpRight}
				tone="expense"
				note={
					income > 0 ? `${Money.percent(expenses / income)} of income` : "—"
				}
			/>
		</div>
	);
}

function FlowTile({
	title,
	value,
	icon: Icon,
	tone,
	note,
}: {
	title: string;
	value: number;
	icon: LucideIcon;
	tone: "income" | "expense";
	note: string;
}) {
	return (
		<Card className="flex min-w-0 flex-col gap-3 p-4">
			<div className="flex items-center justify-between gap-2">
				<span
					className={cn(
						"grid h-8 w-8 shrink-0 place-items-center rounded-full",
						tone === "income"
							? "bg-income/[0.12] text-income"
							: "bg-expense/[0.12] text-expense",
					)}
				>
					<Icon className="h-[15px] w-[15px]" strokeWidth={2.8} />
				</span>
				<span className="num truncate text-[12px] font-medium tracking-normal text-ink-3">
					{note}
				</span>
			</div>
			<div className="flex min-w-0 flex-col gap-0.5">
				<span className="text-[13px] font-medium text-ink-2">{title}</span>
				<span className="num truncate text-[21px] font-semibold text-ink">
					{Money.format(value)}
				</span>
			</div>
		</Card>
	);
}

// MARK: Where it went

interface CategoryTotal {
	id: string;
	total: number;
	count: number;
	previous: number;
}

function totals(rows: Transaction[], index: Map<string, Category>) {
	const result: Record<string, { total: number; count: number }> = {};
	for (const t of rows) {
		if (t.type !== "expense" || !counts(t, index)) continue;
		const entry = result[t.category] ?? { total: 0, count: 0 };
		entry.total += t.amount;
		entry.count += 1;
		result[t.category] = entry;
	}
	return result;
}

/**
 * One dense card: a stacked bar of the month's spending, then the top
 * categories with how they move against last month.
 */
function Spending({
	current,
	previous,
	index,
	total,
}: {
	current: Transaction[];
	previous: Transaction[];
	index: Map<string, Category>;
	total: number;
}) {
	const navigate = useNavigate();
	const ranked = useMemo<CategoryTotal[]>(() => {
		const now = totals(current, index);
		const before = totals(previous, index);
		return Object.entries(now)
			.map(([id, v]) => ({
				id,
				total: v.total,
				count: v.count,
				previous: before[id]?.total ?? 0,
			}))
			.sort((a, b) => b.total - a.total);
	}, [current, previous, index]);

	if (!ranked.length) return null;
	const top = ranked.slice(0, 5);
	const rest = ranked.slice(5).reduce((sum, e) => sum + e.total, 0);
	const expenseCount = ranked.reduce((sum, e) => sum + e.count, 0);

	const segments = top.map((e) => ({
		key: e.id,
		color: categoryColor(index.get(e.id)),
		value: e.total,
	}));
	if (rest > 0)
		segments.push({ key: "rest", color: "rgb(var(--chip))", value: rest });

	return (
		<Card className="flex flex-col gap-4 p-5">
			<div className="flex items-baseline justify-between gap-3">
				<div className="flex min-w-0 flex-col gap-[3px]">
					<h2 className="text-[20px] font-semibold text-ink">Where it went</h2>
					<p className="text-[13px] font-medium text-ink-2">
						{ranked.length} {ranked.length === 1 ? "category" : "categories"} ·{" "}
						{expenseCount} {expenseCount === 1 ? "expense" : "expenses"}
					</p>
				</div>
				<button
					type="button"
					onClick={() => navigate("/stats")}
					className="flex shrink-0 items-center gap-0.5 text-[15px] font-medium text-ink-2 hover:text-ink"
				>
					Stats
					<ChevronRight className="h-3.5 w-3.5" strokeWidth={2.5} />
				</button>
			</div>

			<StackedBar segments={segments} />

			<div className="-mx-2 flex flex-col gap-0.5">
				{top.map((entry) => (
					<CategoryLine
						key={entry.id}
						entry={entry}
						category={index.get(entry.id)}
						share={total > 0 ? entry.total / total : 0}
						onClick={() => {
							haptic(6);
							useUi.setState({
								activityCategory: entry.id,
								activityType: "expense",
							});
							navigate("/activity");
						}}
					/>
				))}
			</div>
		</Card>
	);
}

function CategoryLine({
	entry,
	category,
	share,
	onClick,
}: {
	entry: CategoryTotal;
	category?: Category;
	share: number;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			className="pressable flex w-full items-center gap-3 rounded-2xl px-2 py-1.5 text-left hover:bg-well"
		>
			<CategoryAvatar category={category} size={42} />
			<span className="flex min-w-0 flex-1 flex-col gap-0.5">
				<span className="truncate text-[15px] font-semibold text-ink">
					{categoryTitle(category) || "Other"}
				</span>
				<span className="num text-[12px] font-medium tracking-normal text-ink-2">
					{Money.percent(share)} · {entry.count}{" "}
					{entry.count === 1 ? "expense" : "expenses"}
				</span>
			</span>
			<span className="ml-2 flex shrink-0 flex-col items-end gap-[3px]">
				<span className="num text-[15px] font-semibold text-ink">
					{Money.format(entry.total)}
				</span>
				<TrendPill current={entry.total} previous={entry.previous} />
			</span>
		</button>
	);
}

// MARK: Recent

function Recent({
	transactions,
	month,
	loaded,
}: {
	transactions: Transaction[];
	month: MonthKey;
	loaded: boolean;
}) {
	const navigate = useNavigate();
	const isOnline = useSyncStore((s) => s.isOnline);
	const rows = transactions.slice(0, 7);

	let body: ReactNode;
	if (rows.length) {
		body = rows.map((t, i) => (
			<div key={t.id}>
				{(i === 0 || rows[i - 1].date !== t.date) && (
					<DayHeader date={Dates.parse(t.date)} />
				)}
				<div className="pressable">
					<TransactionRow transaction={t} onClick={() => ui.edit(t)} />
				</div>
			</div>
		));
	} else if (loaded) {
		body = (
			<EmptyState
				icon={Inbox}
				title="Nothing yet"
				message={`Tap + to log the first transaction of ${Month.name(month)}.`}
			/>
		);
	} else if (isOnline) {
		body = (
			<div className="grid place-items-center py-10 text-ink-3">
				<Loader2 className="h-6 w-6 animate-spin" aria-label="Loading" />
			</div>
		);
	} else {
		body = (
			<EmptyState
				icon={WifiOff}
				title="You're offline"
				message={`${month.year} loads the next time you're online.`}
			/>
		);
	}

	return (
		<section className="flex flex-col gap-1.5">
			<SectionHeader
				title="Recent activity"
				action="View all"
				onAction={() => navigate("/activity")}
			/>
			<div className="mt-2 rounded-card bg-surface px-4 pb-2">{body}</div>
		</section>
	);
}
