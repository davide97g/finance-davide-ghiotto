import {
	AlertCircle,
	ArrowDownRight,
	ArrowUpRight,
	Calendar,
	CheckCircle2,
	ChevronLeft,
	ChevronRight,
	Flag,
	Gauge,
	LineChart,
	Target,
	TrendingUp,
	X,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
	Area,
	CartesianGrid,
	ComposedChart,
	Line,
	ReferenceDot,
	ReferenceLine,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import { Keypad } from "../../app/Composer";
import { cn } from "../../lib/utils";
import { haptic, toast } from "../../stores/toast";
import { Dates, Money, Month } from "../../ui/format";
import { AmountView, Card, PrimaryButton, RoundIcon } from "../../ui/kit";
import { Sheet } from "../../ui/Sheet";
import { type Pot, SetAsideCard, SetAsideEditor } from "./SetAside";
import {
	GoalCopy,
	type GoalProgress,
	goalProgress,
	goalTitle,
	growth,
	hasInvestments,
	type NetWorthPoint,
	type NetWorthSeries,
	pointMonth,
	type SavingsGoal,
	saveGoal,
	useNetWorth,
	useNetWorthData,
} from "./store";

/**
 * Port of `ios/Finance/Features/NetWorthView.swift`: the Home card, and the
 * sheet with the chart, the goal and its editor.
 */

const AXIS_TICK = { fill: "rgb(var(--ink3))", fontSize: 11 };

/**
 * Padded around the data rather than from zero, so the trend shows, and
 * rounded to a round step so the axis reads €20.000, not €17.476.
 */
function domainOf(values: number[]): [number, number] {
	const low = Math.min(...values);
	const high = Math.max(...values);
	const pad = Math.max((high - low) * 0.15, 1);
	const range = high - low + pad * 2;
	const step = 10 ** Math.floor(Math.log10(range)) / 2;
	return [
		Math.floor((low - pad) / step) * step,
		Math.ceil((high + pad) / step) * step,
	];
}

const progressOf = (series: NetWorthSeries | null, goal: SavingsGoal | null) =>
	series && goal ? goalProgress(goal, series.current, series.points) : null;

// MARK: Home card

export default function NetWorthCard() {
	const { series, goal } = useNetWorthData();
	const [params, setParams] = useSearchParams();
	const progress = useMemo(() => progressOf(series, goal), [series, goal]);

	// `/?networth=1` opens the sheet (bookmarks, screenshots).
	useEffect(() => {
		if (params.get("networth") === null) return;
		useNetWorth.setState({ open: true });
		const next = new URLSearchParams(params);
		next.delete("networth");
		setParams(next, { replace: true });
	}, [params, setParams]);

	const invested = hasInvestments(series);

	return (
		<>
			{series && series.points.length > 0 && (
				<div className="overflow-hidden rounded-card bg-surface animate-fade-in">
					<button
						type="button"
						onClick={() => {
							haptic(6);
							useNetWorth.setState({ open: true });
						}}
						className="pressable flex w-full flex-col gap-3.5 p-4 text-left"
					>
						<span className="flex w-full items-center gap-3.5">
							<span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full bg-lime-soft text-lime-ink">
								<LineChart className="h-4 w-4" strokeWidth={2.6} />
							</span>
							<span className="min-w-0 flex-1">
								<span className="block text-[13px] font-medium text-ink-2">
									Net worth
								</span>
								<span className="num block truncate text-[20px] font-semibold text-ink">
									{Money.format(series.current)}
								</span>
							</span>
							<Sparkline points={series.points.slice(-12)} />
							<ChevronRight
								className="h-4 w-4 shrink-0 text-ink-3"
								strokeWidth={2.6}
								aria-hidden
							/>
						</span>
						{invested && (
							<Split
								cash={
									series.cash ??
									series.points[series.points.length - 1]?.cash ??
									0
								}
								investments={series.investments ?? 0}
							/>
						)}
						{goal && progress && (
							<span className="flex w-full flex-col gap-[7px]">
								<GoalBar fraction={progress.fraction} className="h-2" />
								<span className="flex justify-between gap-3 text-[12px] font-medium text-ink-2">
									<span className="truncate">
										{Money.percent(progress.fraction)} of {goalTitle(goal)}
									</span>
									<span
										className={cn("shrink-0", GoalCopy.tone(progress.verdict))}
									>
										{GoalCopy.short(progress, Money.compact)}
									</span>
								</span>
							</span>
						)}
					</button>
					{invested && <InvestmentsLink className="border-t border-line" />}
				</div>
			)}
			<NetWorthSheet />
		</>
	);
}

/** "● Cash € 24.884   ● Investments € 41.505", dots in the chart's colours. */
function Split({ cash, investments }: { cash: number; investments: number }) {
	return (
		<span className="flex w-full flex-wrap gap-x-4 gap-y-1 text-[13px] font-medium text-ink-2">
			<span className="flex items-center gap-1.5">
				<span className="h-2 w-2 rounded-full bg-lime ring-1 ring-inset ring-ink/10" />
				Cash{" "}
				<span className="num font-semibold text-ink">
					{Money.compact(cash)}
				</span>
			</span>
			<span className="flex items-center gap-1.5">
				<span className="h-2 w-2 rounded-full bg-violet" />
				Investments{" "}
				<span className="num font-semibold text-ink">
					{Money.compact(investments)}
				</span>
			</span>
		</span>
	);
}

/** Row that opens the Investments screen (closing the sheet first). */
function InvestmentsLink({
	className,
	detail,
}: {
	className?: string;
	detail?: string;
}) {
	const navigate = useNavigate();
	return (
		<button
			type="button"
			onClick={() => {
				haptic(6);
				useNetWorth.setState({ open: false });
				navigate("/investments");
			}}
			className={cn(
				"flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-well/60 active:bg-well",
				className,
			)}
		>
			<span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-violet-soft text-violet">
				<TrendingUp className="h-3.5 w-3.5" strokeWidth={2.6} />
			</span>
			<span className="min-w-0 flex-1">
				<span className="block text-[15px] font-medium text-ink">
					Investments
				</span>
				{detail && (
					<span className="block truncate text-[12px] font-medium text-ink-3">
						{detail}
					</span>
				)}
			</span>
			<ChevronRight
				className="h-4 w-4 shrink-0 text-ink-3"
				strokeWidth={2.6}
				aria-hidden
			/>
		</button>
	);
}

function Sparkline({ points }: { points: NetWorthPoint[] }) {
	const gradient = `spark-${useId().replace(/[^a-zA-Z0-9-]/g, "")}`;
	const domain = domainOf(points.map((p) => p.value));
	return (
		<span className="block h-9 w-[92px] shrink-0" aria-hidden>
			<ResponsiveContainer width="100%" height="100%">
				<ComposedChart
					data={points}
					margin={{ top: 2, right: 2, bottom: 2, left: 2 }}
				>
					<defs>
						<linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
							<stop
								offset="0%"
								stopColor="rgb(var(--lime))"
								stopOpacity={0.8}
							/>
							<stop
								offset="100%"
								stopColor="rgb(var(--lime))"
								stopOpacity={0}
							/>
						</linearGradient>
					</defs>
					<YAxis hide domain={domain} />
					<Area
						dataKey="value"
						type="monotone"
						stroke="none"
						fill={`url(#${gradient})`}
						baseValue={domain[0]}
						isAnimationActive={false}
					/>
					<Line
						dataKey="value"
						type="monotone"
						stroke="rgb(var(--ink))"
						strokeWidth={2}
						dot={false}
						isAnimationActive={false}
					/>
				</ComposedChart>
			</ResponsiveContainer>
		</span>
	);
}

function GoalBar({
	fraction,
	className,
}: {
	fraction: number;
	className?: string;
}) {
	return (
		<span
			className={cn("relative block w-full rounded-full bg-well", className)}
		>
			<span
				className="absolute inset-y-0 left-0 rounded-full bg-lime transition-[width] duration-500"
				style={{ width: `max(8px, ${fraction * 100}%)` }}
			/>
		</span>
	);
}

// MARK: Sheet

function NetWorthSheet() {
	const open = useNetWorth((s) => s.open);
	const [editing, setEditing] = useState(false);
	/** null = a new one, undefined = not editing. */
	const [pot, setPot] = useState<Pot | null | undefined>();
	return (
		<Sheet
			open={open}
			onOpenChange={(value) => {
				useNetWorth.setState({ open: value });
				if (!value) {
					setEditing(false);
					setPot(undefined);
				}
			}}
			title="Net worth"
			height="large"
		>
			{open &&
				(editing ? (
					<GoalEditor onDone={() => setEditing(false)} />
				) : pot !== undefined ? (
					<SetAsideEditor pot={pot} onDone={() => setPot(undefined)} />
				) : (
					<NetWorthBody onEdit={() => setEditing(true)} onPot={setPot} />
				))}
		</Sheet>
	);
}

function NetWorthBody({
	onEdit,
	onPot,
}: {
	onEdit: () => void;
	onPot: (pot: Pot | null) => void;
}) {
	const series = useNetWorth((s) => s.series);
	const goal = useNetWorth((s) => s.goal);
	const loading = useNetWorth((s) => s.loading);
	const [range, setRange] = useState<12 | 24>(12);
	const [selected, setSelected] = useState<string | null>(null);
	const points = useMemo(
		() => series?.points.slice(-range) ?? [],
		[series, range],
	);
	const progress = useMemo(() => progressOf(series, goal), [series, goal]);

	return (
		<div className="flex min-h-0 flex-1 flex-col text-left animate-fade-in">
			<div className="px-5 pt-3">
				<RoundIcon
					icon={X}
					size={44}
					label="Close"
					onClick={() => useNetWorth.setState({ open: false })}
				/>
			</div>
			<div className="flex-1 space-y-4 overflow-y-auto px-5 pb-10">
				<h1 className="pt-2 text-[34px] font-bold tracking-[-0.4px] text-ink">
					Net worth
				</h1>
				{series && points.length > 0 ? (
					<>
						<Header
							series={series}
							points={points}
							selected={points.find((p) => p.month === selected) ?? null}
						/>
						<ChartCard
							series={series}
							points={points}
							goal={goal}
							range={range}
							onRange={setRange}
							onSelect={setSelected}
						/>
						<InvestmentsLink
							className="rounded-card bg-surface py-3.5"
							detail={
								hasInvestments(series)
									? "Holdings, allocation and projection"
									: "Track your ETFs and shares"
							}
						/>
						<GoalCard goal={goal} progress={progress} onEdit={onEdit} />
						<SetAsideCard onEdit={onPot} />
					</>
				) : loading ? (
					<p className="py-16 text-center text-[14px] text-ink-2">Loading…</p>
				) : (
					<Card className="py-10 text-center">
						<p className="text-[17px] font-semibold text-ink">
							Nothing to chart yet
						</p>
						<p className="mt-1 text-[14px] text-ink-2">
							Link a bank or log a few months of income and expenses.
						</p>
					</Card>
				)}
			</div>
		</div>
	);
}

function Header({
	series,
	points,
	selected,
}: {
	series: NetWorthSeries;
	points: NetWorthPoint[];
	selected: NetWorthPoint | null;
}) {
	const value = selected?.value ?? series.current;
	// Holdings typed in for the first time are not growth.
	const change = growth(points);
	const shown = selected ?? points[points.length - 1];
	const up = change >= 0;
	const source =
		series.source === "bank"
			? `Across ${series.accounts} linked account${series.accounts === 1 ? "" : "s"}, today`
			: `Savings logged since ${series.since ? Month.title(pointMonth({ month: series.since })) : "the start"} · no bank linked`;
	return (
		<div className="space-y-2 pt-1">
			<p className="text-[13px] font-medium text-ink-2">
				{selected
					? `End of ${Month.title(pointMonth(selected))}${selected.estimated ? " · estimated" : ""}`
					: source}
			</p>
			<AmountView value={value} size={40} className="text-ink" />
			{hasInvestments(series) && (
				<Split
					cash={shown.cash ?? shown.value}
					investments={shown.investments ?? 0}
				/>
			)}
			{points.length > 1 && (
				<span
					className={cn(
						"flex h-7 w-fit items-center gap-1.5 rounded-full px-2.5 text-[13px] font-semibold",
						up ? "bg-income/10 text-income" : "bg-expense/10 text-expense",
					)}
				>
					{up ? (
						<ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2.8} />
					) : (
						<ArrowDownRight className="h-3.5 w-3.5" strokeWidth={2.8} />
					)}
					<span className="num">{Money.compact(change)}</span> in{" "}
					{points.length - 1} months
				</span>
			)}
		</div>
	);
}

const monthTick = (month: string) => {
	const m = pointMonth({ month });
	const short = Month.short(m);
	return m.month === 1 ? `${short} ${String(m.year % 100)}` : short;
};

function ChartCard({
	series,
	points,
	goal,
	range,
	onRange,
	onSelect,
}: {
	series: NetWorthSeries;
	points: NetWorthPoint[];
	goal: SavingsGoal | null;
	range: 12 | 24;
	onRange: (range: 12 | 24) => void;
	onSelect: (month: string | null) => void;
}) {
	const gradient = `nw-${useId().replace(/[^a-zA-Z0-9-]/g, "")}`;
	// Cash and investments as two bands under the total line.
	const split = hasInvestments(series);
	const high = Math.max(...points.map((p) => p.value));
	// The goal line shows when it's within reach of the chart; otherwise it flattens the trend.
	const showGoal = !!goal && goal.amount <= high * 2 + 1;
	const domain = domainOf([
		...points.map((p) => p.value),
		...(split ? points.map((p) => p.cash ?? p.value) : []),
		...(showGoal && goal ? [goal.amount] : []),
	]);
	// Two keys per row: a segment is dashed when either end is estimated.
	const rows = points.map((p, i) => {
		const next = points[i + 1];
		const prev = points[i - 1];
		const dashedOut = !!next && (p.estimated || next.estimated);
		const dashedIn = !!prev && (p.estimated || prev.estimated);
		const cash = p.cash ?? p.value;
		return {
			month: p.month,
			value: p.value,
			cash,
			invested:
				p.investments != null ? ([cash, p.value] as [number, number]) : null,
			estimated: p.estimated,
			dashed: dashedOut || dashedIn ? p.value : null,
			solid: (next && !dashedOut) || (prev && !dashedIn) ? p.value : null,
		};
	});
	const last = points[points.length - 1];
	const hasEstimates = series.points.some((p) => p.estimated);
	// Months on screen from before the holdings were tracked show cash only.
	const trackedFrom =
		split &&
		series.investmentsSince &&
		points.some((p) => p.investments == null)
			? series.investmentsSince
			: null;

	return (
		<Card className="space-y-3.5 p-5">
			<div className="flex items-center justify-between">
				<h2 className="text-[17px] font-semibold text-ink">Month by month</h2>
				{series.points.length > 12 && (
					<div className="flex gap-0.5 rounded-full bg-well p-[3px]">
						{([12, 24] as const).map((r) => (
							<button
								key={r}
								type="button"
								aria-pressed={range === r}
								onClick={() => {
									haptic(5);
									onRange(r);
								}}
								className={cn(
									"h-[30px] rounded-full px-3 text-[13px] font-semibold transition-colors",
									range === r ? "bg-lime text-on-lime" : "text-ink-2",
								)}
							>
								{r === 12 ? "1Y" : "2Y"}
							</button>
						))}
					</div>
				)}
			</div>
			<div className="h-[220px] w-full [&_*]:outline-none">
				<ResponsiveContainer width="100%" height={220}>
					<ComposedChart
						data={rows}
						margin={{ top: 18, right: 0, bottom: 0, left: 0 }}
						onMouseMove={(state) =>
							onSelect((state?.activeLabel as string | undefined) ?? null)
						}
						onMouseLeave={() => onSelect(null)}
					>
						<defs>
							<linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
								<stop
									offset="0%"
									stopColor="rgb(var(--lime))"
									stopOpacity={0.6}
								/>
								<stop
									offset="100%"
									stopColor="rgb(var(--lime))"
									stopOpacity={0.03}
								/>
							</linearGradient>
						</defs>
						<CartesianGrid vertical={false} stroke="rgb(var(--line))" />
						<XAxis
							dataKey="month"
							tickLine={false}
							axisLine={false}
							tick={AXIS_TICK}
							interval={range > 12 ? 3 : 1}
							padding={{ left: 16, right: 8 }}
							tickFormatter={monthTick}
						/>
						<YAxis
							orientation="right"
							domain={domain}
							tickCount={4}
							tickLine={false}
							axisLine={false}
							tick={AXIS_TICK}
							tickFormatter={(v: number) => Money.compact(v)}
							width={64}
						/>
						<Tooltip
							content={() => null}
							cursor={{ stroke: "rgb(var(--ink3))", strokeDasharray: "3 3" }}
						/>
						<Area
							dataKey={split ? "cash" : "value"}
							type="monotone"
							stroke="none"
							fill={`url(#${gradient})`}
							baseValue={domain[0]}
							activeDot={false}
							animationDuration={600}
						/>
						{split && (
							<Area
								dataKey="invested"
								type="monotone"
								stroke="none"
								fill="rgb(var(--violet))"
								fillOpacity={0.3}
								activeDot={false}
								connectNulls={false}
								animationDuration={600}
							/>
						)}
						<Line
							dataKey="dashed"
							type="monotone"
							stroke="rgb(var(--ink3))"
							strokeWidth={2.5}
							strokeDasharray="4 5"
							dot={false}
							activeDot={false}
							connectNulls={false}
							isAnimationActive={false}
						/>
						<Line
							dataKey="solid"
							type="monotone"
							stroke="rgb(var(--ink))"
							strokeWidth={2.5}
							strokeLinecap="round"
							dot={false}
							activeDot={{
								r: 5,
								fill: "rgb(var(--lime))",
								stroke: "rgb(var(--ink))",
								strokeWidth: 2,
							}}
							connectNulls={false}
							isAnimationActive={false}
						/>
						{showGoal && goal && (
							<ReferenceLine
								y={goal.amount}
								stroke="rgb(var(--violet))"
								strokeDasharray="3 4"
								strokeWidth={1.5}
								label={{
									value: `Goal ${Money.compact(goal.amount)}`,
									position: "insideTopLeft",
									fill: "rgb(var(--violet))",
									fontSize: 11,
									fontWeight: 600,
								}}
							/>
						)}
						<ReferenceDot
							x={last.month}
							y={last.value}
							r={6}
							fill="rgb(var(--lime))"
							stroke="rgb(var(--ink))"
							strokeWidth={2.5}
						/>
					</ComposedChart>
				</ResponsiveContainer>
			</div>
			{(split || hasEstimates || series.source === "ledger") && (
				<>
					<div className="flex flex-wrap gap-x-4 gap-y-1.5">
						<Legend
							swatch={<span className="h-[3px] w-4 rounded-full bg-ink" />}
							title={
								split
									? "Total"
									: series.source === "bank"
										? "Bank balances"
										: "Logged savings"
							}
						/>
						{split && (
							<>
								<Legend
									swatch={
										<span className="h-2.5 w-4 rounded-[3px] bg-lime/70" />
									}
									title={series.source === "bank" ? "Cash" : "Savings"}
								/>
								<Legend
									swatch={
										<span className="h-2.5 w-4 rounded-[3px] bg-violet/50" />
									}
									title="Investments"
								/>
							</>
						)}
						{hasEstimates && (
							<Legend
								swatch={
									<span className="flex gap-0.5">
										{[0, 1, 2].map((i) => (
											<span
												key={i}
												className="h-[3px] w-1 rounded-full bg-ink-3"
											/>
										))}
									</span>
								}
								title="Estimated"
							/>
						)}
					</div>
					{trackedFrom && (
						<p className="text-[12px] font-medium text-ink-2">
							Investments tracked from{" "}
							{GoalCopy.longMonth(pointMonth({ month: trackedFrom }))}: earlier
							months show cash only.
						</p>
					)}
					{(hasEstimates || series.source === "ledger") && (
						<p className="text-[12px] text-ink-2">
							{series.source === "bank"
								? "Dashed months are estimated: walked back from today's balance with the bank movements, and with your logged income and expenses before the bank history starts. They turn solid as daily balances are recorded."
								: "No bank is linked, so this is your logged income minus expenses, added up month by month. Categories left out of budgets are left out here too."}
						</p>
					)}
				</>
			)}
		</Card>
	);
}

function Legend({ swatch, title }: { swatch: ReactNode; title: string }) {
	return (
		<span className="flex items-center gap-1.5">
			{swatch}
			<span className="text-[12px] font-medium text-ink-2">{title}</span>
		</span>
	);
}

function GoalCard({
	goal,
	progress,
	onEdit,
}: {
	goal: SavingsGoal | null;
	progress: GoalProgress | null;
	onEdit: () => void;
}) {
	if (!goal || !progress)
		return (
			<Card className="space-y-3 p-5">
				<span className="grid h-[46px] w-[46px] place-items-center rounded-full bg-violet-soft text-violet">
					<Flag className="h-[18px] w-[18px]" strokeWidth={2.4} />
				</span>
				<h2 className="text-[20px] font-semibold text-ink">
					Set a savings goal
				</h2>
				<p className="text-[14px] text-ink-2">
					A target amount, and a date if you have one. Finance shows how much
					you need each month and whether your pace gets you there.
				</p>
				<PrimaryButton className="mt-1" onClick={onEdit}>
					Set a goal
				</PrimaryButton>
			</Card>
		);

	const p = progress;
	const good = p.verdict === "onTrack" || p.verdict === "reached";
	const target = goal.date ? Dates.parse(goal.date) : null;
	return (
		<Card className="space-y-4 p-5">
			<div className="flex items-baseline justify-between gap-3">
				<div className="min-w-0 space-y-[3px]">
					<h2 className="truncate text-[20px] font-semibold text-ink">
						{goalTitle(goal)}
					</h2>
					<p className="num text-[13px] font-medium text-ink-2">
						{Money.compact(p.current)} of {Money.compact(goal.amount)}
					</p>
				</div>
				<button
					type="button"
					onClick={() => {
						haptic(6);
						onEdit();
					}}
					className="pressable text-[15px] font-medium text-ink-2"
				>
					Edit
				</button>
			</div>
			<div className="flex items-baseline justify-between">
				<span className="num text-[34px] font-semibold text-ink">
					{Money.percent(p.fraction)}
				</span>
				{p.remaining > 0 && (
					<span className="num text-[14px] font-semibold text-ink-2">
						{Money.compact(p.remaining)} to go
					</span>
				)}
			</div>
			<GoalBar fraction={p.fraction} className="h-3" />
			<div className="rounded-[18px] bg-well">
				{target && (
					<Fact
						icon={Calendar}
						title="Target"
						value={`${GoalCopy.longMonth(Month.of(target))}${p.monthsLeft !== null ? ` · ${p.monthsLeft} month${p.monthsLeft === 1 ? "" : "s"} left` : ""}`}
					/>
				)}
				{p.neededPerMonth !== null && p.remaining > 0 && (
					<Fact
						icon={Target}
						title="Needed"
						value={`${Money.compact(p.neededPerMonth)} / month`}
					/>
				)}
				<Fact
					icon={Gauge}
					title="Your pace"
					note="Average of the last 6 months"
					value={p.pace === null ? "—" : `${Money.compact(p.pace)} / month`}
				/>
			</div>
			<p
				className={cn(
					"flex items-start gap-2 text-[14px] font-semibold",
					GoalCopy.tone(p.verdict),
				)}
			>
				{good ? (
					<CheckCircle2
						className="mt-px h-[18px] w-[18px] shrink-0"
						strokeWidth={2.4}
					/>
				) : (
					<AlertCircle
						className="mt-px h-[18px] w-[18px] shrink-0"
						strokeWidth={2.4}
					/>
				)}
				{GoalCopy.long(p, Money.compact)}
			</p>
		</Card>
	);
}

function Fact({
	icon: Icon,
	title,
	value,
	note,
}: {
	icon: typeof Calendar;
	title: string;
	value: string;
	note?: string;
}) {
	return (
		<div className="flex items-center gap-3 px-3.5 py-[11px]">
			<Icon className="h-4 w-4 shrink-0 text-ink-2" strokeWidth={2.4} />
			<span className="min-w-0 flex-1">
				<span className="block text-[14px] font-medium text-ink">{title}</span>
				{note && (
					<span className="block text-[11px] font-medium text-ink-3">
						{note}
					</span>
				)}
			</span>
			<span className="num shrink-0 text-[14px] font-semibold text-ink">
				{value}
			</span>
		</div>
	);
}

// MARK: Goal editor

/** Digits and one comma; up to 8 whole digits and 2 decimals. */
function clean(text: string) {
	const allowed = text.replace(/\./g, ",").replace(/[^\d,]/g, "");
	const [whole, ...rest] = allowed.split(",");
	if (rest.length === 0) return allowed.slice(0, 8);
	return `${whole.slice(0, 8)},${rest.join("").slice(0, 2)}`;
}

function GoalEditor({ onDone }: { onDone: () => void }) {
	const existing = useNetWorth((s) => s.goal);
	const nextYear = useMemo(() => {
		const d = new Date();
		d.setFullYear(d.getFullYear() + 1);
		return Dates.iso(d);
	}, []);
	const [amount, setAmount] = useState(
		existing ? Keypad.text(existing.amount) : "",
	);
	const [label, setLabel] = useState(existing?.label ?? "");
	const [hasDate, setHasDate] = useState(!!existing?.date);
	const [date, setDate] = useState(existing?.date ?? nextYear);
	const [saving, setSaving] = useState(false);
	const value = Keypad.value(amount);

	const save = async () => {
		setSaving(true);
		const name = label.trim();
		const ok = await saveGoal({
			amount: value,
			...(hasDate && date ? { date } : {}),
			...(name ? { label: name } : {}),
		});
		setSaving(false);
		if (ok) {
			haptic(10);
			toast.success("Goal saved");
			onDone();
		}
	};

	const remove = async () => {
		if (await saveGoal(null)) {
			toast.success("Goal removed");
			onDone();
		}
	};

	return (
		<div className="flex min-h-0 flex-1 flex-col text-left animate-fade-in">
			<div className="flex items-center gap-3 px-5 pt-3">
				<RoundIcon icon={ChevronLeft} size={44} label="Back" onClick={onDone} />
				<h1 className="text-[17px] font-semibold text-ink">
					{existing ? "Edit goal" : "New goal"}
				</h1>
			</div>
			<div className="flex-1 space-y-4 overflow-y-auto px-5 pb-6 pt-4">
				<label className="block cursor-text rounded-card bg-surface p-[22px] text-center">
					<span className="block text-[14px] font-medium text-ink-2">
						Target
					</span>
					<span className="num mt-1.5 flex items-baseline justify-center gap-1.5">
						<span className="text-[28px] font-semibold text-ink-3">€</span>
						<input
							type="text"
							inputMode="decimal"
							autoComplete="off"
							aria-label="Target amount"
							placeholder="0"
							// biome-ignore lint/a11y/noAutofocus: the amount is the one thing to type here.
							autoFocus={!existing}
							value={amount}
							onChange={(e) => setAmount(clean(e.target.value))}
							className="w-[min(100%,260px)] bg-transparent text-center text-[44px] font-semibold text-ink outline-none placeholder:text-ink-3"
						/>
					</span>
				</label>
				<div className="rounded-card bg-surface">
					<label className="flex items-center gap-3 p-4">
						<Flag
							className="h-[18px] w-[18px] shrink-0 text-ink-2"
							strokeWidth={2.2}
						/>
						<input
							type="text"
							placeholder="Name (e.g. House deposit)"
							value={label}
							onChange={(e) => setLabel(e.target.value)}
							className="min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none placeholder:text-ink-3"
						/>
					</label>
					<div className="ml-[50px] h-px bg-line" />
					<label className="flex cursor-pointer items-center gap-3 p-4">
						<Calendar
							className="h-[18px] w-[18px] shrink-0 text-ink-2"
							strokeWidth={2.2}
						/>
						<span className="flex-1 text-[16px] text-ink">Target date</span>
						<input
							type="checkbox"
							role="switch"
							aria-checked={hasDate}
							checked={hasDate}
							onChange={(e) => setHasDate(e.target.checked)}
							className="peer sr-only"
						/>
						<span
							aria-hidden
							className={cn(
								"relative h-[31px] w-[51px] rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-lime",
								hasDate ? "bg-income" : "bg-chip",
							)}
						>
							<span
								className={cn(
									"absolute top-[2px] h-[27px] w-[27px] rounded-full bg-white shadow transition-[left]",
									hasDate ? "left-[22px]" : "left-[2px]",
								)}
							/>
						</span>
					</label>
					{hasDate && (
						<div className="px-4 pb-4">
							<input
								type="date"
								aria-label="Target date"
								min={Dates.iso(new Date())}
								value={date}
								onChange={(e) => setDate(e.target.value)}
								className="h-11 w-full rounded-full bg-well px-4 text-[16px] font-medium text-ink outline-none focus:ring-2 focus:ring-lime"
							/>
						</div>
					)}
				</div>
				{existing && (
					<button
						type="button"
						onClick={() => void remove()}
						className="pressable h-[50px] w-full text-[16px] font-semibold text-expense"
					>
						Remove goal
					</button>
				)}
			</div>
			<div className="shrink-0 px-5 pb-[max(8px,env(safe-area-inset-bottom))] pt-2">
				<PrimaryButton
					disabled={value <= 0 || saving}
					onClick={() => void save()}
				>
					Save goal
				</PrimaryButton>
			</div>
		</div>
	);
}
