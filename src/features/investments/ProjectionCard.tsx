import {
	type ReactNode,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	Area,
	CartesianGrid,
	ComposedChart,
	Line,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import {
	Investments as Api,
	type InvestingPrefs,
	type Projection,
} from "../../api/investments";
import { cn } from "../../lib/utils";
import { haptic } from "../../stores/toast";
import { Money } from "../../ui/format";
import { Card } from "../../ui/kit";
import { pointMonth } from "../networth/store";
import { errorText } from "./store";

/**
 * Where the portfolio could be in 5–30 years: the server's Monte Carlo
 * (`GET /investments/projection`), with the household's choices saved in
 * `settings/investing`.
 */

const AXIS_TICK = { fill: "rgb(var(--ink3))", fontSize: 11 };
const HORIZONS = [5, 10, 20, 30] as const;
const RATES = [
	{ value: 0.04, label: "Cautious", pct: "4%" },
	{ value: 0.06, label: "Middle", pct: "6%" },
	{ value: 0.08, label: "Optimistic", pct: "8%" },
] as const;
const INFLATION = 0.02;
const DEFAULTS: InvestingPrefs = {
	monthly: 0,
	rate: 0.06,
	years: 20,
	inflation: 0,
};

const nearest = <T extends number>(options: readonly T[], value: number) =>
	options.reduce((best, o) =>
		Math.abs(o - value) < Math.abs(best - value) ? o : best,
	);

/** Saved prefs, snapped to the choices on screen. */
const normalize = (p: Partial<InvestingPrefs> | null): InvestingPrefs => {
	const v = { ...DEFAULTS, ...(p ?? {}) };
	return {
		monthly: Math.max(0, Math.round(Number(v.monthly) || 0)),
		rate: nearest(
			RATES.map((r) => r.value),
			Number(v.rate),
		),
		years: nearest(HORIZONS, Number(v.years)),
		inflation: Number(v.inflation) > 0 ? INFLATION : 0,
	};
};

export default function ProjectionCard({
	/** Re-runs the projection when the portfolio changes. */
	portfolioValue,
}: {
	portfolioValue: number;
}) {
	const [prefs, setPrefs] = useState<InvestingPrefs | null>(null);
	const [monthlyText, setMonthlyText] = useState("");
	const [data, setData] = useState<Projection | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [hover, setHover] = useState<number | null>(null);
	const touched = useRef(false);
	const fetched = useRef(false);

	useEffect(() => {
		Api.prefs()
			.catch(() => null)
			.then((saved) => {
				const p = normalize(saved);
				setPrefs(p);
				setMonthlyText(p.monthly ? String(p.monthly) : "");
			});
	}, []);

	// Debounced: typing a contribution doesn't fire a request per key.
	// biome-ignore lint/correctness/useExhaustiveDependencies: a portfolio change re-runs it too.
	useEffect(() => {
		if (!prefs) return;
		let live = true;
		const timer = setTimeout(
			() => {
				fetched.current = true;
				Api.projection(prefs)
					.then((p) => {
						if (!live) return;
						setData(p);
						setError(null);
					})
					.catch((err) => live && setError(errorText(err)));
				if (touched.current)
					void Api.savePrefs(prefs).catch((err) =>
						console.error("investing prefs", err),
					);
			},
			fetched.current ? 400 : 0,
		);
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, [prefs, portfolioValue]);

	const change = (patch: Partial<InvestingPrefs>) => {
		touched.current = true;
		setPrefs((p) => (p ? { ...p, ...patch } : p));
	};

	return (
		<Card className="space-y-4 p-5">
			<div>
				<h2 className="text-[20px] font-semibold text-ink">Projection</h2>
				<p className="mt-0.5 text-[13px] font-medium text-ink-2">
					Today's portfolio, plus what you add each month
				</p>
			</div>

			{prefs && (
				<div className="space-y-3">
					<label className="flex h-12 items-center gap-3 rounded-[16px] bg-well px-4">
						<span className="flex-1 text-[15px] font-medium text-ink">
							Each month
						</span>
						<span className="num flex items-baseline gap-1">
							<span className="text-[15px] text-ink-3">€</span>
							<input
								type="text"
								inputMode="numeric"
								aria-label="Monthly contribution in euros"
								placeholder="0"
								value={monthlyText}
								onChange={(e) => {
									const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
									setMonthlyText(digits);
									change({ monthly: Number(digits) || 0 });
								}}
								size={Math.max(monthlyText.length, 1)}
								className="min-w-0 bg-transparent text-right text-[17px] font-semibold text-ink outline-none placeholder:text-ink-3"
							/>
						</span>
					</label>
					<Segment
						label="Horizon"
						value={prefs.years}
						options={HORIZONS.map((y) => ({ value: y, label: `${y}Y` }))}
						onChange={(years) => change({ years })}
					/>
					<Segment
						label="Expected return"
						value={prefs.rate}
						options={RATES.map((r) => ({
							value: r.value,
							label: (
								<span className="flex flex-col leading-tight">
									<span>{r.label}</span>
									<span className="text-[11px] font-medium opacity-70">
										{r.pct} a year
									</span>
								</span>
							),
						}))}
						onChange={(rate) => change({ rate })}
						tall
					/>
					<label className="flex cursor-pointer items-center gap-3 px-1">
						<span className="min-w-0 flex-1">
							<span className="block text-[15px] font-medium text-ink">
								In today's euros
							</span>
							<span className="block text-[12px] text-ink-3">
								Takes off 2% inflation a year
							</span>
						</span>
						<input
							type="checkbox"
							role="switch"
							aria-checked={prefs.inflation > 0}
							checked={prefs.inflation > 0}
							onChange={(e) =>
								change({ inflation: e.target.checked ? INFLATION : 0 })
							}
							className="peer sr-only"
						/>
						<span
							aria-hidden
							className={cn(
								"relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-lime",
								prefs.inflation > 0 ? "bg-income" : "bg-chip",
							)}
						>
							<span
								className={cn(
									"absolute top-[2px] h-[27px] w-[27px] rounded-full bg-white shadow transition-[left]",
									prefs.inflation > 0 ? "left-[22px]" : "left-[2px]",
								)}
							/>
						</span>
					</label>
				</div>
			)}

			{error && !data ? (
				<p className="text-[14px] text-expense">{error}</p>
			) : !data ? (
				<div className="h-[300px] animate-pulse rounded-[18px] bg-well" />
			) : (
				<Result data={data} hover={hover} onHover={setHover} />
			)}

			<p className="text-[12px] font-medium text-ink-3">
				Illustration, not financial advice.
			</p>
		</Card>
	);
}

function Segment<T extends number>({
	label,
	value,
	options,
	onChange,
	tall,
}: {
	label: string;
	value: T;
	options: { value: T; label: ReactNode }[];
	onChange: (value: T) => void;
	tall?: boolean;
}) {
	return (
		<div className="space-y-1.5">
			<p className="px-1 text-[12px] font-semibold uppercase tracking-[0.05em] text-ink-3">
				{label}
			</p>
			<div className="flex gap-0.5 rounded-full bg-well p-[3px]">
				{options.map((o) => {
					const on = o.value === value;
					return (
						<button
							key={o.value}
							type="button"
							aria-pressed={on}
							onClick={() => {
								if (on) return;
								haptic(5);
								onChange(o.value);
							}}
							className={cn(
								"min-w-0 flex-1 rounded-full px-1 text-[14px] font-semibold transition-colors duration-200",
								tall ? "h-[44px]" : "h-[34px]",
								on ? "bg-lime text-on-lime" : "text-ink-2",
							)}
						>
							{o.label}
						</button>
					);
				})}
			</div>
		</div>
	);
}

const shortMonth = (month: string) => {
	const m = pointMonth({ month });
	return `${new Date(m.year, m.month - 1, 1).toLocaleString("en-GB", { month: "short" })} ${m.year}`;
};

function Result({
	data,
	hover,
	onHover,
}: {
	data: Projection;
	hover: number | null;
	onHover: (offset: number | null) => void;
}) {
	const id = useId().replace(/[^a-zA-Z0-9-]/g, "");
	const last = data.points[data.points.length - 1];
	const shown =
		(hover !== null ? data.points.find((p) => p.offset === hover) : null) ??
		last;
	const rows = useMemo(
		() =>
			data.points.map((p) => ({
				...p,
				outer: [p.p10, p.p90] as [number, number],
				inner: [p.p25, p.p75] as [number, number],
			})),
		[data.points],
	);
	const step = data.years <= 5 ? 1 : data.years <= 10 ? 2 : 5;
	const ticks = data.points
		.filter((p) => p.offset % (12 * step) === 0)
		.map((p) => p.offset);
	const yearOf = (offset: number) =>
		data.points.find((p) => p.offset === offset)?.month.slice(0, 4) ?? "";
	const when =
		shown === last
			? `In ${data.years} years`
			: shown.offset === 0
				? "Today"
				: `By ${shortMonth(shown.month)}`;

	const vol = Money.percent(data.volatility);
	const historyYears = Math.max(1, Math.round(data.historyMonths / 12));

	return (
		<div className="space-y-4">
			<div className="space-y-1">
				<p className="text-[13px] font-medium text-ink-2">{when}</p>
				<p className="num text-[30px] font-semibold leading-tight text-ink">
					about {Money.short(shown.p50)}
				</p>
				<p className="text-[14px] text-ink-2">
					8 in 10 outcomes between{" "}
					<span className="num font-semibold text-ink">
						{Money.short(shown.p10)}
					</span>{" "}
					and{" "}
					<span className="num font-semibold text-ink">
						{Money.short(shown.p90)}
					</span>
					{shown.offset > 0 && (
						<>
							{" · "}
							<span className="num">{Money.short(shown.contributed)}</span> paid
							in
						</>
					)}
				</p>
			</div>

			<div className="h-[220px] w-full [&_*]:outline-none">
				<ResponsiveContainer width="100%" height={220}>
					<ComposedChart
						data={rows}
						margin={{ top: 8, right: 0, bottom: 0, left: 0 }}
						onMouseMove={(state) => {
							const label = state?.activeLabel;
							onHover(label === undefined ? null : Number(label));
						}}
						onMouseLeave={() => onHover(null)}
					>
						<defs>
							<linearGradient id={`${id}-o`} x1="0" y1="0" x2="0" y2="1">
								<stop
									offset="0%"
									stopColor="rgb(var(--violet))"
									stopOpacity={0.26}
								/>
								<stop
									offset="100%"
									stopColor="rgb(var(--violet))"
									stopOpacity={0.16}
								/>
							</linearGradient>
						</defs>
						<CartesianGrid vertical={false} stroke="rgb(var(--line))" />
						<XAxis
							dataKey="offset"
							type="number"
							domain={[0, data.years * 12]}
							ticks={ticks}
							interval={0}
							tickLine={false}
							axisLine={false}
							tick={AXIS_TICK}
							tickFormatter={(o: number) => (o === 0 ? "Now" : yearOf(o))}
							padding={{ left: 16, right: 14 }}
						/>
						<YAxis
							orientation="right"
							tickCount={4}
							tickLine={false}
							axisLine={false}
							tick={AXIS_TICK}
							tickFormatter={(v: number) => Money.short(v)}
							width={52}
						/>
						<Tooltip
							content={() => null}
							cursor={{ stroke: "rgb(var(--ink3))", strokeDasharray: "3 3" }}
						/>
						<Area
							dataKey="outer"
							type="monotone"
							stroke="none"
							fill={`url(#${id}-o)`}
							activeDot={false}
							isAnimationActive={false}
						/>
						<Area
							dataKey="inner"
							type="monotone"
							stroke="none"
							fill="rgb(var(--violet))"
							fillOpacity={0.32}
							activeDot={false}
							isAnimationActive={false}
						/>
						<Line
							dataKey="contributed"
							type="monotone"
							stroke="rgb(var(--ink3))"
							strokeWidth={2}
							strokeDasharray="4 5"
							dot={false}
							activeDot={false}
							isAnimationActive={false}
						/>
						<Line
							dataKey="p50"
							type="monotone"
							stroke="rgb(var(--violet))"
							strokeWidth={2.5}
							strokeLinecap="round"
							dot={false}
							activeDot={{
								r: 5,
								fill: "rgb(var(--violet))",
								stroke: "rgb(var(--surface))",
								strokeWidth: 2,
							}}
							isAnimationActive={false}
						/>
					</ComposedChart>
				</ResponsiveContainer>
			</div>

			<div className="flex flex-wrap gap-x-4 gap-y-1.5">
				<Key
					swatch={
						<span className="flex h-2.5 w-4 overflow-hidden rounded-[3px]">
							<span className="w-1 bg-violet/25" />
							<span className="flex-1 bg-violet/45" />
							<span className="w-1 bg-violet/25" />
						</span>
					}
					title="Likely range"
				/>
				<Key
					swatch={<span className="h-[3px] w-4 rounded-full bg-violet" />}
					title="Median"
				/>
				<Key
					swatch={
						<span className="flex gap-0.5">
							{[0, 1, 2].map((i) => (
								<span key={i} className="h-[3px] w-1 rounded-full bg-ink-3" />
							))}
						</span>
					}
					title="Paid in"
				/>
			</div>

			{data.goal && <GoalRow goal={data.goal} years={data.years} />}

			<div className="space-y-1 text-[12px] text-ink-2">
				<p>
					{data.volatilitySource === "history"
						? `Spread from your mix's last ${data.historyMonths} months (${vol} yearly volatility).`
						: `Spread from a standard ${vol} yearly volatility: not enough price history for your mix.`}
				</p>
				{data.pastReturn !== null && (
					<p>
						Past{" "}
						{data.historyMonths >= 12
							? `${historyYears} year${historyYears === 1 ? "" : "s"}`
							: `${data.historyMonths} months`}{" "}
						returned {Money.signedPercent(data.pastReturn, 1)} a year: history,
						not a forecast.
					</p>
				)}
			</div>
		</div>
	);
}

function GoalRow({
	goal,
	years,
}: {
	goal: NonNullable<Projection["goal"]>;
	years: number;
}) {
	const title = goal.label?.trim() || "Savings goal";
	const reached = goal.medianMonth !== null;
	return (
		<div className="space-y-1 rounded-[18px] bg-well px-4 py-3">
			<p className="text-[14px] font-semibold text-ink">
				<span className="truncate">{title}</span>{" "}
				<span className="num">{Money.short(goal.amount)}</span>
				<span className="font-medium text-ink-2">
					{": median reaches it "}
					{reached && goal.medianMonth
						? shortMonth(goal.medianMonth)
						: `not within ${years} years`}
				</span>
			</p>
			{goal.probability !== null && goal.date && (
				<p
					className={cn(
						"text-[13px] font-semibold",
						goal.probability >= 0.5 ? "text-income" : "text-warn",
					)}
				>
					{Money.percent(goal.probability)} chance by{" "}
					{shortMonth(goal.date.slice(0, 7))}
				</p>
			)}
			<p className="text-[12px] text-ink-3">
				Counts today's {Money.compact(goal.cash)} cash, held flat.
			</p>
		</div>
	);
}

function Key({ swatch, title }: { swatch: ReactNode; title: string }) {
	return (
		<span className="flex items-center gap-1.5">
			{swatch}
			<span className="text-[12px] font-medium text-ink-2">{title}</span>
		</span>
	);
}
