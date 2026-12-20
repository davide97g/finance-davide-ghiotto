import {
	AlertTriangle,
	ArrowDownRight,
	ArrowUpRight,
	ChevronLeft,
	ChevronRight,
	Plus,
	RefreshCw,
	TrendingUp,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Holding, Portfolio } from "../../api/investments";
import { Page } from "../../app/Shell";
import { cn } from "../../lib/utils";
import { haptic, toast } from "../../stores/toast";
import { Money } from "../../ui/format";
import {
	AmountView,
	Card,
	EmptyState,
	PrimaryButton,
	RoundIcon,
	RowGroup,
	Segmented,
} from "../../ui/kit";
import { StackedBar } from "../home/parts";
import HoldingSheet from "./HoldingSheet";
import ProjectionCard from "./ProjectionCard";
import {
	byBroker,
	byFund,
	errorText,
	priceText,
	priceTime,
	quantityText,
	refreshPrices,
	toneOf,
	useInvestmentsData,
} from "./store";

/**
 * Holdings across brokers, typed in by hand and priced from public quotes:
 * value, day and total gain, allocation, and a projection.
 */
export default function InvestmentsScreen() {
	const navigate = useNavigate();
	const { portfolio, error, refreshing } = useInvestmentsData();
	const [editing, setEditing] = useState<Holding | null>(null);
	const [sheet, setSheet] = useState(false);

	const back = () => {
		const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
		if (idx > 0) navigate(-1);
		else navigate("/");
	};

	const add = () => {
		haptic(6);
		setEditing(null);
		setSheet(true);
	};

	const refresh = async () => {
		if (refreshing) return;
		try {
			const updated = await refreshPrices();
			haptic(10);
			toast.success(
				updated === 0
					? "Prices up to date"
					: `${updated} price${updated === 1 ? "" : "s"} updated`,
			);
		} catch (err) {
			toast.error(`Couldn't refresh prices: ${errorText(err)}`);
		}
	};

	const empty = !!portfolio && portfolio.holdings.length === 0;

	return (
		<Page className="text-left">
			<div className="flex items-center gap-2.5">
				<RoundIcon icon={ChevronLeft} size={40} label="Back" onClick={back} />
				<span className="flex-1" />
				{portfolio && !empty && (
					<RoundIcon
						icon={Plus}
						size={40}
						label="Add investment"
						onClick={add}
					/>
				)}
			</div>
			<h1 className="mt-3 text-[34px] font-bold tracking-[-0.02em] text-ink">
				Investments
			</h1>

			<div className="mt-3 flex flex-col gap-[18px] pb-6">
				{!portfolio ? (
					error ? (
						<Card>
							<EmptyState
								icon={AlertTriangle}
								title="Couldn't load your investments"
								message={error}
								className="py-6"
							/>
						</Card>
					) : (
						<>
							<div className="h-[168px] animate-pulse rounded-card bg-surface/70" />
							<div className="h-[120px] animate-pulse rounded-card bg-surface/70" />
						</>
					)
				) : empty ? (
					<Card className="p-5">
						<EmptyState
							icon={TrendingUp}
							title="No investments yet"
							message="Add the ETFs and funds you hold at Trade Republic, Degiro or any other broker. Finance prices them every day and counts them in your net worth."
							className="px-2 pb-6 pt-4"
						/>
						<PrimaryButton onClick={add}>
							<Plus className="h-5 w-5" strokeWidth={2.6} />
							Add investment
						</PrimaryButton>
					</Card>
				) : (
					<>
						<Summary
							portfolio={portfolio}
							refreshing={refreshing}
							onRefresh={() => void refresh()}
						/>
						<Allocation portfolio={portfolio} />
						<Holdings
							portfolio={portfolio}
							onOpen={(h) => {
								haptic(6);
								setEditing(h);
								setSheet(true);
							}}
						/>
						<button
							type="button"
							onClick={add}
							className="pressable flex h-[50px] w-full items-center justify-center gap-2 rounded-full bg-surface text-[16px] font-semibold text-ink"
						>
							<Plus className="h-[18px] w-[18px]" strokeWidth={2.4} />
							Add investment
						</button>
						<ProjectionCard portfolioValue={portfolio.totals.value} />
					</>
				)}
			</div>

			<HoldingSheet
				open={sheet}
				holding={editing}
				onOpenChange={(open) => {
					setSheet(open);
				}}
			/>
		</Page>
	);
}

// MARK: Summary

function Change({
	value,
	pct,
	label,
}: {
	value: number;
	pct: number | null;
	label: string;
}) {
	const up = value >= 0;
	const flat = Math.abs(value) < 0.005;
	return (
		<span
			className={cn(
				"flex h-7 w-fit items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[13px] font-semibold",
				flat
					? "bg-well text-ink-2"
					: up
						? "bg-income/10 text-income"
						: "bg-expense/10 text-expense",
			)}
		>
			{!flat &&
				(up ? (
					<ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2.8} />
				) : (
					<ArrowDownRight className="h-3.5 w-3.5" strokeWidth={2.8} />
				))}
			<span className="num">
				{Money.format(value, true)}
				{pct !== null &&
					` · ${Money.signedPercent(pct, Math.abs(pct) >= 0.1 ? 1 : 2)}`}
			</span>
			<span className="font-medium opacity-75">{label}</span>
		</span>
	);
}

function Summary({
	portfolio,
	refreshing,
	onRefresh,
}: {
	portfolio: Portfolio;
	refreshing: boolean;
	onRefresh: () => void;
}) {
	const { totals, asOf } = portfolio;
	return (
		<div className="flex flex-col gap-2.5 rounded-card bg-surface p-5">
			<span className="text-[14px] font-medium text-ink-2">
				Across {portfolio.holdings.length} holding
				{portfolio.holdings.length === 1 ? "" : "s"}
			</span>
			<AmountView value={totals.value} size={44} className="text-ink" />
			<div className="flex flex-wrap gap-2">
				<Change value={totals.day} pct={totals.dayPct} label="today" />
				{totals.cost > 0 && (
					<Change value={totals.gain} pct={totals.gainPct} label="total" />
				)}
			</div>
			<div className="mt-1 flex items-center gap-2 border-t border-line pt-3">
				<span className="min-w-0 flex-1 truncate text-[12px] font-medium text-ink-3">
					{asOf ? `Prices as of ${priceTime(asOf)}` : "No prices yet"}
				</span>
				<button
					type="button"
					onClick={onRefresh}
					disabled={refreshing}
					className="pressable flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-well px-3 text-[13px] font-semibold text-ink disabled:opacity-70"
				>
					<RefreshCw
						className={cn("h-3.5 w-3.5", refreshing && "animate-spin")}
						strokeWidth={2.6}
					/>
					{refreshing ? "Refreshing" : "Refresh"}
				</button>
			</div>
		</div>
	);
}

// MARK: Allocation

function Allocation({ portfolio }: { portfolio: Portfolio }) {
	const [mode, setMode] = useState<"fund" | "broker">("fund");
	const slices = useMemo(
		() => (mode === "fund" ? byFund(portfolio) : byBroker(portfolio)),
		[mode, portfolio],
	);
	const total = slices.reduce((s, x) => s + x.value, 0);
	if (total <= 0) return null;
	return (
		<Card className="space-y-4 p-5">
			<div className="flex items-center justify-between gap-3">
				<h2 className="text-[17px] font-semibold text-ink">Allocation</h2>
				<Segmented
					value={mode}
					onChange={(m) => {
						haptic(5);
						setMode(m);
					}}
					options={[
						{ value: "fund", label: "By fund" },
						{ value: "broker", label: "By broker" },
					]}
					className="bg-well"
				/>
			</div>
			<StackedBar
				segments={slices.map((s) => ({
					key: s.key,
					color: s.color,
					value: s.value,
				}))}
			/>
			<ul className="space-y-2.5">
				{slices.map((s) => (
					<li key={s.key} className="flex items-center gap-2.5">
						<span
							className="h-2.5 w-2.5 shrink-0 rounded-full"
							style={{ background: s.color }}
						/>
						<span className="min-w-0 flex-1 truncate text-[14px] font-medium text-ink">
							{s.title}
						</span>
						<span className="num w-9 shrink-0 text-right text-[13px] font-semibold text-ink-2">
							{Money.percent(s.value / total)}
						</span>
						<span className="num min-w-[64px] shrink-0 text-right text-[14px] font-semibold text-ink">
							{Money.compact(s.value)}
						</span>
					</li>
				))}
			</ul>
		</Card>
	);
}

// MARK: Holdings

function Holdings({
	portfolio,
	onOpen,
}: {
	portfolio: Portfolio;
	onOpen: (h: Holding) => void;
}) {
	const groups = useMemo(() => {
		const order = portfolio.brokers.map((b) => b.broker);
		const map = new Map<string, Holding[]>();
		for (const h of portfolio.holdings)
			map.set(h.broker, [...(map.get(h.broker) ?? []), h]);
		return [...map.entries()]
			.sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
			.map(([broker, holdings]) => ({
				broker,
				holdings,
				value: holdings.reduce((s, h) => s + (h.value ?? 0), 0),
				// Only holdings with an average price have a gain.
				gain: holdings.some((h) => h.gain !== null)
					? holdings.reduce((s, h) => s + (h.gain ?? 0), 0)
					: null,
			}));
	}, [portfolio]);

	return (
		<>
			{groups.map((g) => (
				<section key={g.broker}>
					<div className="flex items-baseline justify-between gap-3 px-1 pb-2">
						<h2 className="min-w-0 truncate text-[13px] font-semibold uppercase tracking-[0.05em] text-ink-3">
							{g.broker}
						</h2>
						<span className="num shrink-0 text-[13px] font-semibold text-ink-2">
							{Money.format(g.value)}
							{g.gain !== null && (
								<span className={cn("ml-1.5", toneOf(g.gain))}>
									{Money.format(g.gain, true)}
								</span>
							)}
						</span>
					</div>
					<RowGroup>
						{g.holdings.map((h) => (
							<HoldingRow key={h.id} holding={h} onClick={() => onOpen(h)} />
						))}
					</RowGroup>
				</section>
			))}
		</>
	);
}

function HoldingRow({
	holding: h,
	onClick,
}: {
	holding: Holding;
	onClick: () => void;
}) {
	const quoted = h.priceSource === "quote" && h.price !== null;
	const foreign = quoted && !!h.priceCurrency && h.priceCurrency !== "EUR";
	const price = quoted
		? priceText(h.price as number, h.priceCurrency)
		: h.priceEur !== null
			? Money.format(h.priceEur)
			: null;
	return (
		<button
			type="button"
			onClick={onClick}
			className="flex w-full items-center gap-3 py-3 text-left transition-opacity active:opacity-70"
		>
			<span className="min-w-0 flex-1">
				<span className="line-clamp-2 text-[16px] font-semibold leading-snug text-ink">
					{h.name}
				</span>
				<span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px] font-medium text-ink-2">
					<span className="num max-w-full truncate">
						{quantityText(h.quantity)} × {price ?? "—"}
						{foreign && h.priceEur !== null && (
							<span className="text-ink-3"> · {Money.format(h.priceEur)}</span>
						)}
					</span>
					{h.priceSource === "manual" && (
						<span className="shrink-0 rounded-full bg-warn-soft px-1.5 py-px text-[11px] font-semibold text-warn">
							manual price
						</span>
					)}
					{h.priceSource === "none" && (
						<span className="shrink-0 rounded-full bg-expense/10 px-1.5 py-px text-[11px] font-semibold text-expense">
							no price
						</span>
					)}
				</span>
			</span>
			<span className="flex shrink-0 flex-col items-end gap-0.5">
				<span className="num text-[16px] font-semibold text-ink">
					{h.value !== null ? Money.format(h.value) : "—"}
				</span>
				{h.gainPct !== null && (
					<span
						className={cn("num text-[13px] font-semibold", toneOf(h.gainPct))}
					>
						{Money.signedPercent(h.gainPct, 1)}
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
