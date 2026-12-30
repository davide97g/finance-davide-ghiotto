import { ChevronLeft, ChevronRight, PieChart as PieIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
	Area,
	Bar,
	BarChart,
	CartesianGrid,
	Cell,
	ComposedChart,
	Line,
	Pie,
	PieChart,
	ResponsiveContainer,
	XAxis,
	YAxis,
} from "recharts";
import { Page } from "../../app/Shell";
import { cn } from "../../lib/utils";
import type { Category } from "../../models/category";
import type { Transaction } from "../../models/transaction";
import { useCategoryStore } from "../../stores/category";
import {
	counts,
	ensureMonth,
	ensureYear,
	summarize,
	transactionsIn,
	transactionsOfYear,
	useLedger,
} from "../../stores/ledger";
import { haptic } from "../../stores/toast";
import { useUi } from "../../stores/ui";
import {
	categoryTitle,
	MONTHS,
	Money,
	Month,
	type MonthKey,
} from "../../ui/format";
import {
	Card,
	CategoryAvatar,
	categoryColor,
	EmptyState,
	Segmented,
} from "../../ui/kit";
import MonthSwitcher from "../../ui/MonthSwitcher";
import { YearExportButton } from "../export/ExportButton";
import WhoPaid from "../planning/WhoPaid";
import { WrappedRow } from "../wrapped/entry";
import { useStats } from "./state";

/**
 * Port of `ios/Finance/Features/StatsView.swift`: a month view (donut,
 * spending pace, breakdown) and a year view (KPIs, month by month, top
 * spending).
 */

type Kind = "expense" | "earning";

interface Slice {
	id: string;
	category?: Category;
	total: number;
	color: string;
}

const AXIS_TICK = { fill: "rgb(var(--ink3))", fontSize: 11 };

function useCategoryIndex() {
	const categories = useCategoryStore((s) => s.categories);
	return useMemo(
		() => new Map(categories.map((c) => [c.id, c] as const)),
		[categories],
	);
}

function slicesOf(rows: Transaction[], index: Map<string, Category>): Slice[] {
	const totals = new Map<string, number>();
	for (const t of rows)
		totals.set(t.category, (totals.get(t.category) ?? 0) + t.amount);
	return [...totals.entries()]
		.map(([id, total]) => {
			const category = index.get(id);
			return { id, category, total, color: categoryColor(category) };
		})
		.sort((a, b) => b.total - a.total);
}

const titleOf = (slice: Slice) => categoryTitle(slice.category) || "Other";

export default function StatsScreen() {
	const scope = useStats((s) => s.scope);
	const kind = useStats((s) => s.kind);
	const month = useUi((s) => s.month);

	return (
		<Page className="space-y-4 pb-6 text-left">
			<header className="space-y-3.5 pt-2">
				<div className="flex items-center justify-between gap-3">
					<h1 className="text-[30px] font-semibold tracking-[-0.6px] text-ink">
						Statistics
					</h1>
					<Segmented
						value={scope}
						options={[
							{ value: "month", label: "Month" },
							{ value: "year", label: "Year" },
						]}
						onChange={(value) => {
							haptic(5);
							useStats.setState({ scope: value });
						}}
					/>
				</div>
				<div className="flex items-center justify-between gap-3">
					{scope === "month" ? <MonthSwitcher compact /> : <YearSwitcher />}
					{scope === "month" && (
						<Segmented
							value={kind}
							options={[
								{ value: "expense", label: "Out" },
								{ value: "earning", label: "In" },
							]}
							onChange={(value) => {
								haptic(5);
								useStats.setState({ kind: value });
							}}
						/>
					)}
					{scope === "year" && <YearExportButton />}
				</div>
			</header>
			{scope === "month" ? (
				<MonthContent key={`${kind}`} month={month} kind={kind} />
			) : (
				<YearContent />
			)}
		</Page>
	);
}

function YearSwitcher() {
	const year = useStats((s) => s.year);
	const current = Month.current().year;
	const step = (delta: number) => {
		haptic(5);
		useStats.setState({ year: year + delta });
	};
	return (
		<div className="inline-flex h-10 items-center gap-1 rounded-full bg-surface px-1.5 text-[13px] font-bold text-ink">
			<button
				type="button"
				aria-label="Previous year"
				onClick={() => step(-1)}
				className="grid h-[30px] w-[30px] place-items-center rounded-full hover:bg-well active:bg-chip"
			>
				<ChevronLeft className="h-4 w-4" strokeWidth={2.8} />
			</button>
			<span
				key={year}
				className="num min-w-[60px] animate-fade-in text-center text-[15px] font-semibold"
			>
				{year}
			</span>
			<button
				type="button"
				aria-label="Next year"
				disabled={year >= current}
				onClick={() => year < current && step(1)}
				className="grid h-[30px] w-[30px] place-items-center rounded-full hover:bg-well active:bg-chip disabled:opacity-30 disabled:hover:bg-transparent"
			>
				<ChevronRight className="h-4 w-4" strokeWidth={2.8} />
			</button>
		</div>
	);
}

// MARK: Month

function MonthContent({ month, kind }: { month: MonthKey; kind: Kind }) {
	const ledger = useLedger();
	const index = useCategoryIndex();

	useEffect(() => {
		ensureMonth(month);
	}, [month]);

	const data = useMemo(
		() =>
			slicesOf(
				transactionsIn(ledger, month).filter(
					(t) => t.type === kind && counts(t, index),
				),
				index,
			),
		[ledger, month, kind, index],
	);
	const total = data.reduce((sum, s) => sum + s.total, 0);
	const loaded = !!ledger.loadedYears[month.year];

	return (
		<div className="space-y-4 animate-fade-in">
			<Donut
				key={Month.id(month)}
				data={data}
				total={total}
				kind={kind}
				month={month}
				loaded={loaded}
			/>
			{kind === "expense" && <Pace month={month} index={index} />}
			{kind === "expense" && <WhoPaid month={month} index={index} />}
			{data.length > 0 && <Breakdown data={data} total={total} kind={kind} />}
		</div>
	);
}

const canHover = () =>
	typeof window !== "undefined" &&
	window.matchMedia?.("(hover: hover)").matches;

function Donut({
	data,
	total,
	kind,
	month,
	loaded,
}: {
	data: Slice[];
	total: number;
	kind: Kind;
	month: MonthKey;
	loaded: boolean;
}) {
	const [pinned, setPinned] = useState<string | null>(null);
	const [hovered, setHovered] = useState<string | null>(null);
	const hitSector = useRef(false);
	const selectedId = hovered ?? pinned;
	const selected = data.find((s) => s.id === selectedId) ?? null;

	return (
		<Card className="flex flex-col items-center p-[22px]">
			{data.length === 0 ? (
				loaded ? (
					<EmptyState
						icon={PieIcon}
						title={`No ${kind === "expense" ? "expenses" : "income"}`}
						message={`Nothing logged for ${Month.title(month)}.`}
						className="py-7"
					/>
				) : (
					<div className="grid h-[240px] w-full place-items-center">
						<span className="h-[240px] w-[240px] animate-pulse rounded-full border-[40px] border-well" />
					</div>
				)
			) : (
				<div className="relative h-[240px] w-full [&_*]:outline-none">
					<ResponsiveContainer width="100%" height={240}>
						<PieChart
							onClick={() => {
								if (!hitSector.current) setPinned(null);
								hitSector.current = false;
							}}
						>
							<Pie
								data={data}
								dataKey="total"
								nameKey="id"
								startAngle={90}
								endAngle={-270}
								innerRadius="66%"
								outerRadius="100%"
								paddingAngle={2}
								cornerRadius={5}
								stroke="none"
								animationDuration={600}
								className="cursor-pointer"
								onClick={(_, i) => {
									hitSector.current = true;
									const id = data[i]?.id ?? null;
									haptic(5);
									setPinned((p) => (p === id ? null : id));
								}}
								onMouseEnter={(_, i) => {
									if (canHover()) setHovered(data[i]?.id ?? null);
								}}
								onMouseLeave={() => setHovered(null)}
							>
								{data.map((s) => (
									<Cell
										key={s.id}
										fill={s.color}
										fillOpacity={
											selectedId === null || selectedId === s.id ? 1 : 0.3
										}
										style={{ transition: "fill-opacity .25s ease" }}
									/>
								))}
							</Pie>
						</PieChart>
					</ResponsiveContainer>
					<div className="pointer-events-none absolute inset-0 grid place-items-center">
						<div className="flex max-w-[150px] flex-col items-center gap-1 text-center">
							<span className="max-w-full truncate text-[14px] font-medium text-ink-2">
								{selected
									? titleOf(selected)
									: kind === "expense"
										? "Spent"
										: "Received"}
							</span>
							<span
								key={selected?.id ?? "total"}
								className="num animate-fade-in text-[24px] font-semibold text-ink"
							>
								{Money.format(selected?.total ?? total)}
							</span>
							{selected && total > 0 && (
								<span className="text-[13px] font-semibold text-ink-3">
									{Money.percent(selected.total / total)}
								</span>
							)}
						</div>
					</div>
				</div>
			)}
		</Card>
	);
}

/** Cumulative spend through the month, against the previous month. */
function Pace({
	month,
	index,
}: {
	month: MonthKey;
	index: Map<string, Category>;
}) {
	const ledger = useLedger();
	const gradient = `pace-${useId().replace(/[^a-zA-Z0-9-]/g, "")}`;
	const previousMonth = Month.previous(month);

	const { rows, now, then } = useMemo(() => {
		const cumulative = (m: MonthKey, limit: number | null) => {
			const byDay: Record<number, number> = {};
			for (const t of transactionsIn(ledger, m)) {
				if (t.type !== "expense" || !counts(t, index)) continue;
				const day = Number(t.date.slice(8, 10)) || 1;
				byDay[day] = (byDay[day] ?? 0) + t.amount;
			}
			const out: number[] = [];
			let running = 0;
			for (let day = 1; day <= (limit ?? Month.days(m)); day++) {
				running += byDay[day] ?? 0;
				out.push(running);
			}
			return out;
		};
		const today = Month.isCurrent(month) ? new Date().getDate() : null;
		const current = cumulative(month, today);
		const previous = cumulative(Month.previous(month), null);
		const rows = Array.from({ length: 31 }, (_, i) => ({
			day: i + 1,
			current: current[i],
			previous: previous[i],
		})).filter((r) => r.current !== undefined || r.previous !== undefined);
		const now = current[current.length - 1] ?? 0;
		const then =
			previous[(today ?? previous.length) - 1] ??
			previous[previous.length - 1] ??
			0;
		return { rows, now, then };
	}, [ledger, month, index]);

	const above = then > 0 && now > then;

	return (
		<Card className="space-y-3.5 p-5">
			<div className="space-y-[3px]">
				<h2 className="text-[17px] font-semibold text-ink">Spending pace</h2>
				<p
					className={cn(
						"text-[13px] font-medium",
						above ? "text-expense" : "text-ink-2",
					)}
				>
					{then > 0 ? (
						<>
							{now <= then ? "Below" : "Above"} {Month.name(previousMonth)} by{" "}
							<span className="num">{Money.compact(Math.abs(now - then))}</span>
						</>
					) : (
						"Cumulative, day by day"
					)}
				</p>
			</div>
			<div className="h-[170px] w-full [&_*]:outline-none">
				<ResponsiveContainer width="100%" height={170}>
					<ComposedChart
						data={rows}
						margin={{ top: 6, right: 0, bottom: 0, left: 0 }}
					>
						<defs>
							<linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
								<stop
									offset="0%"
									stopColor="rgb(var(--lime))"
									stopOpacity={0.7}
								/>
								<stop
									offset="100%"
									stopColor="rgb(var(--lime))"
									stopOpacity={0.05}
								/>
							</linearGradient>
						</defs>
						<CartesianGrid vertical={false} stroke="rgb(var(--line))" />
						<XAxis
							dataKey="day"
							type="number"
							domain={[1, 31]}
							ticks={[1, 8, 15, 22, 29]}
							tickLine={false}
							axisLine={false}
							tick={AXIS_TICK}
						/>
						<YAxis
							orientation="right"
							tickCount={3}
							tickLine={false}
							axisLine={false}
							tick={AXIS_TICK}
							tickFormatter={(v: number) => Money.compact(v)}
							width={56}
						/>
						<Line
							dataKey="previous"
							type="monotone"
							stroke="rgb(var(--ink3))"
							strokeWidth={2}
							strokeDasharray="4 4"
							dot={false}
							activeDot={false}
							isAnimationActive={false}
						/>
						<Area
							dataKey="current"
							type="monotone"
							stroke="none"
							fill={`url(#${gradient})`}
							activeDot={false}
							animationDuration={600}
						/>
						<Line
							dataKey="current"
							type="monotone"
							stroke="rgb(var(--ink))"
							strokeWidth={2.5}
							strokeLinecap="round"
							dot={false}
							activeDot={false}
							animationDuration={600}
						/>
					</ComposedChart>
				</ResponsiveContainer>
			</div>
			<div className="flex gap-4">
				<Legend swatch="bg-ink" title={Month.name(month)} />
				<Legend
					swatch="bg-ink-3 opacity-60"
					title={Month.name(previousMonth)}
				/>
			</div>
		</Card>
	);
}

function Legend({ swatch, title }: { swatch: string; title: string }) {
	return (
		<span className="flex items-center gap-1.5">
			<span className={cn("h-[3px] w-4 rounded-full", swatch)} />
			<span className="text-[12px] font-medium text-ink-2">{title}</span>
		</span>
	);
}

function Breakdown({
	data,
	total,
	kind,
}: {
	data: Slice[];
	total: number;
	kind: Kind;
}) {
	const navigate = useNavigate();
	return (
		<Card className="flex flex-col gap-1 p-5">
			<h2 className="pb-2 text-[17px] font-semibold text-ink">By category</h2>
			{data.map((slice) => (
				<button
					key={slice.id}
					type="button"
					onClick={() => {
						haptic(6);
						useUi.setState({ activityCategory: slice.id, activityType: kind });
						navigate("/activity");
					}}
					className="pressable -mx-2 flex items-center gap-3.5 rounded-2xl px-2 py-2 text-left text-ink hover:bg-well/60"
				>
					<CategoryAvatar category={slice.category} size={42} />
					<span className="flex min-w-0 flex-1 flex-col gap-[7px]">
						<span className="flex items-center justify-between gap-2">
							<span className="truncate text-[15px] font-semibold">
								{titleOf(slice)}
							</span>
							<span className="num shrink-0 text-[15px] font-semibold">
								{Money.format(slice.total)}
							</span>
						</span>
						<span className="relative block h-1.5 overflow-hidden rounded-full bg-well">
							<span
								className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-500"
								style={{
									background: slice.color,
									width: `max(5px, ${total > 0 ? (slice.total / total) * 100 : 0}%)`,
								}}
							/>
						</span>
					</span>
					<span className="w-10 shrink-0 text-right text-[13px] font-semibold text-ink-3">
						{total > 0 ? Money.percent(slice.total / total) : "–"}
					</span>
				</button>
			))}
		</Card>
	);
}

// MARK: Year

function YearContent() {
	const year = useStats((s) => s.year);
	const ledger = useLedger();
	const index = useCategoryIndex();

	useEffect(() => {
		ensureYear(year);
	}, [year]);

	const rows = useMemo(
		() => transactionsOfYear(ledger, year).filter((t) => counts(t, index)),
		[ledger, year, index],
	);
	const summary = useMemo(() => summarize(rows, index), [rows, index]);
	const savingRate = summary.income > 0 ? summary.net / summary.income : null;

	return (
		<div key={year} className="space-y-4 animate-fade-in">
			<WrappedRow year={year} />
			<div className="grid grid-cols-2 gap-3">
				<Kpi
					title="Income"
					value={Money.compact(summary.income)}
					tint="text-income"
				/>
				<Kpi
					title="Expenses"
					value={Money.compact(summary.expenses)}
					tint="text-expense"
				/>
				<Kpi
					title="Net"
					value={Money.compact(summary.net)}
					tint={summary.net >= 0 ? "text-ink" : "text-expense"}
				/>
				<Kpi
					title="Saving rate"
					value={savingRate === null ? "–" : Money.percent(savingRate)}
					tint="text-violet"
				/>
			</div>
			<MonthlyBars rows={rows} />
			<TopSpending
				rows={rows.filter((t) => t.type === "expense")}
				year={year}
				index={index}
			/>
		</div>
	);
}

function Kpi({
	title,
	value,
	tint,
}: {
	title: string;
	value: string;
	tint: string;
}) {
	return (
		<Card className="flex min-w-0 flex-col gap-1.5 p-4">
			<span className="text-[13px] font-medium text-ink-2">{title}</span>
			<span className={cn("num truncate text-[22px] font-semibold", tint)}>
				{value}
			</span>
		</Card>
	);
}

const INCOME_BAR =
	"color-mix(in srgb, rgb(var(--lime)) 65%, rgb(var(--income)))";

function MonthlyBars({ rows }: { rows: Transaction[] }) {
	const data = useMemo(
		() =>
			MONTHS.map((name, i) => {
				let income = 0;
				let expenses = 0;
				for (const t of rows) {
					if (t.month !== name) continue;
					if (t.type === "earning") income += t.amount;
					else expenses += t.amount;
				}
				return { i, income, expenses };
			}),
		[rows],
	);

	return (
		<Card className="space-y-3.5 p-5">
			<h2 className="text-[17px] font-semibold text-ink">Month by month</h2>
			<div className="h-[184px] w-full [&_*]:outline-none">
				<ResponsiveContainer width="100%" height={184}>
					<BarChart
						data={data}
						barSize={8}
						barGap={2}
						margin={{ top: 6, right: 0, bottom: 0, left: 0 }}
					>
						<CartesianGrid vertical={false} stroke="rgb(var(--line))" />
						<XAxis
							dataKey="i"
							interval={0}
							tickLine={false}
							axisLine={false}
							tick={AXIS_TICK}
							tickFormatter={(i: number) => MONTHS[i]?.[0] ?? ""}
						/>
						<YAxis
							orientation="right"
							tickCount={3}
							tickLine={false}
							axisLine={false}
							tick={AXIS_TICK}
							tickFormatter={(v: number) => Money.compact(v)}
							width={60}
						/>
						<Bar
							dataKey="income"
							fill={INCOME_BAR}
							radius={4}
							animationDuration={600}
						/>
						<Bar
							dataKey="expenses"
							fill="rgb(var(--ink2))"
							radius={4}
							animationDuration={600}
						/>
					</BarChart>
				</ResponsiveContainer>
			</div>
			<div className="flex gap-4">
				<span className="flex items-center gap-1.5">
					<span
						className="h-2 w-2 rounded-full"
						style={{ background: INCOME_BAR }}
					/>
					<span className="text-[12px] font-medium text-ink-2">Income</span>
				</span>
				<span className="flex items-center gap-1.5">
					<span className="h-2 w-2 rounded-full bg-ink-2" />
					<span className="text-[12px] font-medium text-ink-2">Expenses</span>
				</span>
			</div>
		</Card>
	);
}

function TopSpending({
	rows,
	year,
	index,
}: {
	rows: Transaction[];
	year: number;
	index: Map<string, Category>;
}) {
	const data = useMemo(() => slicesOf(rows, index).slice(0, 8), [rows, index]);
	const total = rows.reduce((sum, t) => sum + t.amount, 0);
	const current = Month.current();
	const months = Math.max(1, year === current.year ? current.month : 12);

	return (
		<Card className="flex flex-col gap-1 p-5">
			<h2 className="pb-2 text-[17px] font-semibold text-ink">Top spending</h2>
			{data.length === 0 && (
				<p className="text-[14px] text-ink-2">No expenses in {year}.</p>
			)}
			{data.map((slice) => (
				<div key={slice.id} className="flex items-center gap-3.5 py-2">
					<CategoryAvatar category={slice.category} size={42} />
					<span className="flex min-w-0 flex-1 flex-col gap-0.5">
						<span className="truncate text-[15px] font-semibold text-ink">
							{titleOf(slice)}
						</span>
						<span className="text-[13px] font-medium text-ink-2">
							<span className="num">{Money.compact(slice.total / months)}</span>{" "}
							/ month
						</span>
					</span>
					<span className="flex shrink-0 flex-col items-end gap-0.5">
						<span className="num text-[15px] font-semibold text-ink">
							{Money.compact(slice.total)}
						</span>
						<span className="text-[13px] font-medium text-ink-3">
							{total > 0 ? Money.percent(slice.total / total) : "–"}
						</span>
					</span>
				</div>
			))}
		</Card>
	);
}
