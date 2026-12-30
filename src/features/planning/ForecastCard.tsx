import { ChevronRight, Gauge, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { cn } from "../../lib/utils";
import { useCategoryStore } from "../../stores/category";
import { haptic } from "../../stores/toast";
import { Dates, Money } from "../../ui/format";
import { AmountView, Card, CategoryAvatar, RoundIcon } from "../../ui/kit";
import { Sheet } from "../../ui/Sheet";
import SubscriptionsView from "./SubscriptionsView";
import { type Forecast, useForecast } from "./store";

/** Home card: what is left to spend this month, bills to come set aside. */
export default function ForecastCard() {
	const forecast = useForecast();
	const [open, setOpen] = useState(false);
	if (!forecast) return null;
	const over = forecast.safe < 0;
	return (
		<>
			<button
				type="button"
				onClick={() => {
					haptic(6);
					setOpen(true);
				}}
				className="pressable flex w-full flex-col gap-3.5 rounded-card bg-surface p-4 text-left animate-fade-in"
			>
				<span className="flex w-full items-center gap-3.5">
					<span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full bg-lime-soft text-lime-ink">
						<Gauge className="h-4 w-4" strokeWidth={2.6} />
					</span>
					<span className="min-w-0 flex-1">
						<span className="block text-[13px] font-medium text-ink-2">
							{over ? "Over by" : "Safe to spend"}
						</span>
						<span
							className={cn(
								"num block truncate text-[20px] font-semibold",
								over ? "text-expense" : "text-ink",
							)}
						>
							{Money.format(Math.abs(forecast.safe))}
						</span>
					</span>
					<span className="shrink-0 text-right">
						<span className="num block text-[15px] font-semibold text-ink">
							{Money.compact(forecast.perDay)} a day
						</span>
						<span className="block text-[12px] font-medium text-ink-3">
							{daysLeft(forecast)}
						</span>
					</span>
					<ChevronRight
						className="h-4 w-4 shrink-0 text-ink-3"
						strokeWidth={2.6}
						aria-hidden
					/>
				</span>
				<Bar forecast={forecast} />
			</button>
			<ForecastSheet forecast={forecast} open={open} onOpenChange={setOpen} />
		</>
	);
}

const daysLeft = (f: Forecast) =>
	f.daysLeft === 1 ? "last day" : `${f.daysLeft} days left`;

/** Spent, bills to come, and what is left. */
function Bar({ forecast: f }: { forecast: Forecast }) {
	const total = Math.max(f.available, f.spent + f.bills, 1);
	const width = (value: number) => `${(value / total) * 100}%`;
	return (
		<span
			className="flex h-2 w-full gap-[2px] overflow-hidden rounded-full bg-well"
			aria-hidden
		>
			<span className="bg-ink" style={{ width: width(f.spent) }} />
			<span className="bg-ink-3" style={{ width: width(f.bills) }} />
			<span className="bg-lime" style={{ width: width(Math.max(f.safe, 0)) }} />
		</span>
	);
}

function ForecastSheet({
	forecast: f,
	open,
	onOpenChange,
}: {
	forecast: Forecast;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const [subscriptions, setSubscriptions] = useState(false);
	const categories = useCategoryStore((s) => s.categories);
	const over = f.safe < 0;
	return (
		<Sheet
			open={open}
			onOpenChange={(value) => {
				onOpenChange(value);
				if (!value) setSubscriptions(false);
			}}
			title={subscriptions ? "Subscriptions and bills" : "Rest of the month"}
			height="large"
		>
			<div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-[max(24px,env(safe-area-inset-bottom))] pt-2 text-left">
				{subscriptions ? (
					<SubscriptionsView onBack={() => setSubscriptions(false)} />
				) : (
					<>
						<div className="flex items-center justify-between">
							<h1 className="text-[26px] font-semibold tracking-[-0.02em] text-ink">
								Rest of the month
							</h1>
							<RoundIcon
								icon={X}
								size={40}
								label="Close"
								onClick={() => onOpenChange(false)}
							/>
						</div>

						<Card className="flex flex-col gap-4 p-5">
							<div>
								<p className="text-[14px] font-medium text-ink-2">
									{over ? "Over by" : "Safe to spend"}
								</p>
								<AmountView
									value={Math.abs(f.safe)}
									size={42}
									className={cn("mt-1", over ? "text-expense" : "text-ink")}
								/>
								<p className="mt-1 text-[14px] font-medium text-ink-2">
									<span className="num">{Money.compact(f.perDay)}</span> a day ·{" "}
									{daysLeft(f)}
								</p>
							</div>
							<Bar forecast={f} />
							<div className="flex flex-col gap-2.5">
								{f.basis === "budget" ? (
									<Line title="Budget" value={f.available} />
								) : (
									<>
										<Line title="Income so far" value={f.income} />
										<Line title="Still expected" value={f.expectedIncome} />
									</>
								)}
								<Line title="Spent so far" value={0 - f.spent} dot="bg-ink" />
								<Line
									title="Bills to come"
									value={0 - f.bills}
									dot="bg-ink-3"
								/>
							</div>
						</Card>

						{f.upcoming.length > 0 && (
							<Card className="p-0">
								<h2 className="px-5 pt-5 text-[17px] font-semibold text-ink">
									Coming up
								</h2>
								<div className="px-5 pb-3 pt-1.5">
									{f.upcoming.map((u) => (
										<div
											key={`${u.type}${u.label}${u.date}`}
											className="flex items-center gap-3.5 py-2"
										>
											<CategoryAvatar
												category={categories.find((c) => c.id === u.categoryId)}
												size={40}
											/>
											<span className="min-w-0 flex-1">
												<span className="block truncate text-[15px] font-semibold text-ink">
													{u.label}
												</span>
												<span className="block text-[12px] font-medium text-ink-3">
													{Dates.short(Dates.parse(u.date))} ·{" "}
													{u.source === "template" ? "Recurring" : "Recognised"}
												</span>
											</span>
											<span
												className={cn(
													"num text-[15px] font-semibold",
													u.type === "earning" ? "text-income" : "text-ink",
												)}
											>
												{Money.format(
													u.type === "earning" ? u.amount : -u.amount,
													true,
												)}
											</span>
										</div>
									))}
								</div>
							</Card>
						)}

						<Card className="flex flex-col gap-2.5 p-5">
							<h2 className="text-[17px] font-semibold text-ink">
								If you spend as usual
							</h2>
							<Line title="Spending by month end" value={f.projectedSpent} />
							{f.projectedCash !== null && (
								<Line
									title="In the bank at month end"
									value={f.projectedCash}
								/>
							)}
							<p className="text-[12px] text-ink-2">
								Everyday spending has been{" "}
								<span className="num">{Money.compact(f.dailyUsual)}</span> a day
								lately, bills aside.
							</p>
						</Card>

						<button
							type="button"
							onClick={() => {
								haptic(6);
								setSubscriptions(true);
							}}
							className="pressable flex min-h-[56px] w-full items-center gap-3 rounded-card bg-surface px-5 text-left text-[16px] font-medium text-ink"
						>
							<span className="flex-1">Subscriptions and bills</span>
							<ChevronRight
								className="h-4 w-4 text-ink-3"
								strokeWidth={2.6}
								aria-hidden
							/>
						</button>
					</>
				)}
			</div>
		</Sheet>
	);
}

function Line({
	title,
	value,
	dot,
}: {
	title: ReactNode;
	value: number;
	dot?: string;
}) {
	return (
		<p className="flex items-center justify-between gap-3 text-[15px]">
			<span className="flex items-center gap-2 font-medium text-ink-2">
				{dot && <span className={cn("h-2 w-2 rounded-full", dot)} />}
				{title}
			</span>
			<span className="num font-semibold text-ink">{Money.format(value)}</span>
		</p>
	);
}
