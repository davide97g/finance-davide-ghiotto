import { ChevronRight, Target } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { cn } from "../../lib/utils";
import type { Category } from "../../models/category";
import { useCategoryStore } from "../../stores/category";
import { TOTAL_KEY, useLedger } from "../../stores/ledger";
import { haptic } from "../../stores/toast";
import { ui, useUi } from "../../stores/ui";
import {
	categoryEmoji,
	categoryTitle,
	Money,
	Month,
	type MonthKey,
} from "../../ui/format";
import { Card } from "../../ui/kit";
import { fillClass, tintClass, useBudgetUsage } from "./usage";

/**
 * Home card from `ios/Finance/Features/BudgetsView.swift`: overall progress
 * plus a ring per budgeted category, or an invitation to set budgets.
 */
export default function BudgetsCard({ month }: { month: MonthKey }) {
	const navigate = useNavigate();
	const limits = useLedger((s) => s.budgets.limits);
	const loaded = useLedger((s) => s.metaLoaded);
	const categories = useCategoryStore((s) => s.categories);
	const spent = useBudgetUsage(month);

	const open = () => {
		haptic(6);
		ui.openBudgets();
	};

	// No offline copy on the web: wait for settings/budgets before inviting.
	if (!loaded) return null;
	if (Object.keys(limits).length === 0)
		return (
			<button
				type="button"
				onClick={open}
				className="pressable flex w-full items-center gap-3.5 rounded-card bg-surface p-4 text-left"
			>
				<span className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-full bg-lime-soft text-lime-ink">
					<Target className="h-[18px] w-[18px]" strokeWidth={2.4} />
				</span>
				<span className="min-w-0 flex-1 space-y-0.5">
					<span className="block text-[16px] font-semibold text-ink">
						Set monthly budgets
					</span>
					<span className="block text-[13px] text-ink-2">
						Get a heads-up at 80% and when you go over.
					</span>
				</span>
				<ChevronRight
					className="h-[15px] w-[15px] shrink-0 text-ink-3"
					strokeWidth={2.6}
				/>
			</button>
		);

	const byId = new Map(categories.map((c) => [c.id, c] as const));
	const ratio = (key: string) => (spent[key] ?? 0) / limits[key];
	const categoryKeys = Object.keys(limits)
		.filter((key) => key !== TOTAL_KEY && byId.has(key))
		.sort((a, b) => ratio(b) - ratio(a));

	return (
		<Card className="space-y-4 p-5 text-left">
			<div className="flex items-center justify-between">
				<h2 className="text-[20px] font-semibold text-ink">Budgets</h2>
				<button
					type="button"
					onClick={open}
					className="text-[15px] font-medium text-ink-2 hover:text-ink"
				>
					Edit
				</button>
			</div>
			{limits[TOTAL_KEY] !== undefined && (
				<TotalBar
					month={month}
					spent={spent[TOTAL_KEY] ?? 0}
					limit={limits[TOTAL_KEY]}
				/>
			)}
			{categoryKeys.length > 0 && (
				<div className="grid grid-cols-3 gap-x-2 gap-y-4">
					{categoryKeys.map((key) => (
						<Ring
							key={key}
							category={byId.get(key)}
							spent={spent[key] ?? 0}
							limit={limits[key]}
							onClick={() => {
								haptic(6);
								useUi.setState({
									activityCategory: key,
									activityType: "expense",
								});
								navigate("/activity");
							}}
						/>
					))}
				</div>
			)}
		</Card>
	);
}

function TotalBar({
	month,
	spent,
	limit,
}: {
	month: MonthKey;
	spent: number;
	limit: number;
}) {
	const ratio = limit > 0 ? spent / limit : 0;
	const daysLeft = Month.isCurrent(month)
		? Month.days(month) - new Date().getDate() + 1
		: null;
	const left = limit - spent;

	return (
		<div className="space-y-2">
			<div className="flex items-baseline gap-1.5">
				<span className="num text-[22px] font-semibold text-ink">
					{Money.compact(spent)}
				</span>
				<span className="text-[14px] font-medium text-ink-2">
					of <span className="num">{Money.compact(limit)}</span>
				</span>
				<span className={cn("ml-auto text-[14px] font-bold", tintClass(ratio))}>
					{Money.percent(ratio)}
				</span>
			</div>
			<div className="relative h-2.5 overflow-hidden rounded-full bg-well">
				<div
					className={cn(
						"absolute inset-y-0 left-0 rounded-full transition-[width] duration-500",
						fillClass(ratio),
					)}
					style={{ width: `max(8px, ${Math.min(ratio, 1) * 100}%)` }}
				/>
			</div>
			{daysLeft !== null && (
				<p
					className={cn(
						"text-[13px] font-medium",
						left >= 0 ? "text-ink-2" : "text-expense",
					)}
				>
					{left >= 0
						? `${Money.compact(left)} left · ${Money.compact(left / Math.max(daysLeft, 1))} a day for ${daysLeft} days`
						: `Over by ${Money.compact(-left)} with ${daysLeft} days to go`}
				</p>
			)}
		</div>
	);
}

const RING = 66;
const STROKE = 7;
const RADIUS = (RING - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function Ring({
	category,
	spent,
	limit,
	onClick,
}: {
	category?: Category;
	spent: number;
	limit: number;
	onClick: () => void;
}) {
	const ratio = limit > 0 ? spent / limit : 0;
	const progress = Math.min(ratio, 1);
	const emoji = categoryEmoji(category);
	const title = categoryTitle(category) || "—";
	const under = spent <= limit;
	const status = under
		? `${Money.compact(limit - spent)} left`
		: `${Money.compact(spent - limit)} over`;

	return (
		<button
			type="button"
			onClick={onClick}
			aria-label={`${title}, ${Money.percent(ratio)}, ${status}`}
			className="pressable flex min-w-0 flex-col items-center gap-2 rounded-2xl py-1 hover:bg-well/60"
		>
			<span className="relative grid h-[66px] w-[66px] place-items-center">
				<svg
					width={RING}
					height={RING}
					viewBox={`0 0 ${RING} ${RING}`}
					className={cn("absolute inset-0 -rotate-90", tintClass(ratio))}
					aria-hidden
				>
					<title>{`${Money.percent(ratio)} of budget`}</title>
					<circle
						cx={RING / 2}
						cy={RING / 2}
						r={RADIUS}
						fill="none"
						strokeWidth={STROKE}
						className="stroke-well"
					/>
					{progress > 0 && (
						<circle
							cx={RING / 2}
							cy={RING / 2}
							r={RADIUS}
							fill="none"
							strokeWidth={STROKE}
							strokeLinecap="round"
							stroke="currentColor"
							strokeDasharray={CIRCUMFERENCE}
							strokeDashoffset={CIRCUMFERENCE * (1 - progress)}
							className="transition-[stroke-dashoffset] duration-500 ease-out"
						/>
					)}
				</svg>
				{emoji ? (
					<span className="relative text-[22px] leading-none">{emoji}</span>
				) : (
					<span className="relative text-[13px] font-bold text-ink">
						{Money.percent(ratio)}
					</span>
				)}
			</span>
			<span className="flex w-full min-w-0 flex-col items-center gap-px">
				<span className="w-full truncate text-center text-[13px] font-semibold text-ink">
					{title}
				</span>
				<span
					className={cn(
						"num w-full truncate text-center text-[11px] font-medium",
						under ? "text-ink-2" : "text-expense",
					)}
				>
					{status}
				</span>
			</span>
		</button>
	);
}
