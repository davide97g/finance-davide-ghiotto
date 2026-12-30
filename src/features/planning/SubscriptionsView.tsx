import {
	CalendarClock,
	ChevronLeft,
	Eye,
	EyeOff,
	Loader2,
	Repeat,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useCategoriesFor } from "../../app/Composer";
import { useCategoryStore } from "../../stores/category";
import { haptic, toast } from "../../stores/toast";
import { categoryTitle, Dates, Money } from "../../ui/format";
import { CategoryAvatar, EmptyState, RoundIcon } from "../../ui/kit";
import { Sheet } from "../../ui/Sheet";
import { errorText } from "../bank/store";
import {
	ignoreSubscription,
	loadSubscriptions,
	type Subscription,
	trackSubscription,
	usePlanning,
} from "./store";

const cadence = (s: Subscription) => {
	const every =
		s.everyMonths === 1
			? "Monthly"
			: s.everyMonths === 12
				? "Yearly"
				: `Every ${s.everyMonths} months`;
	return `${every} · next ${Dates.short(Dates.parse(s.nextDate))}`;
};

/** Charges that come back on their own, recognised from ledger and bank. */
export default function SubscriptionsView({ onBack }: { onBack: () => void }) {
	const all = usePlanning((s) => s.subscriptions);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [picking, setPicking] = useState<Subscription | null>(null);
	const choices = useCategoriesFor("expense");

	useEffect(() => {
		loadSubscriptions().catch((e) => setError(errorText(e)));
	}, []);

	const run = async (
		s: Subscription,
		action: () => Promise<void>,
		done: string,
	) => {
		if (busy) return;
		setBusy(s.key);
		try {
			await action();
			haptic(10);
			toast.success(done);
		} catch (e) {
			toast.error(errorText(e));
		} finally {
			setBusy(null);
		}
	};
	const track = (s: Subscription, category?: string) =>
		run(
			s,
			() => trackSubscription(s.key, category),
			`${s.label} repeats every month`,
		);

	const shown = all?.filter((s) => !s.ignored) ?? [];
	const hidden = all?.filter((s) => s.ignored) ?? [];
	const yearly = shown.reduce((sum, s) => sum + s.yearly, 0);

	const row = (s: Subscription) => (
		<Row
			key={s.key}
			item={s}
			busy={busy === s.key}
			onTrack={() => (s.categoryId ? void track(s) : setPicking(s))}
			onIgnore={() =>
				void run(
					s,
					() => ignoreSubscription(s.key, !s.ignored),
					s.ignored ? "Back in the list" : "Hidden",
				)
			}
		/>
	);

	return (
		<div className="flex flex-col gap-4 pb-6 animate-fade-in">
			<RoundIcon icon={ChevronLeft} size={40} label="Back" onClick={onBack} />
			<h1 className="text-[26px] font-semibold tracking-[-0.02em] text-ink">
				Subscriptions and bills
			</h1>
			{all === null ? (
				error ? (
					<p className="text-[14px] font-medium text-expense">{error}</p>
				) : (
					<Loader2 className="mx-auto mt-6 h-5 w-5 animate-spin text-ink-3" />
				)
			) : (
				<>
					{shown.length > 0 ? (
						<>
							<div className="flex items-baseline justify-between rounded-card bg-surface p-5">
								<span>
									<span className="num block text-[26px] font-semibold text-ink">
										{Money.format(yearly / 12)}
									</span>
									<span className="text-[13px] font-medium text-ink-2">
										a month
									</span>
								</span>
								<span className="text-right">
									<span className="num block text-[17px] font-semibold text-ink">
										{Money.compact(yearly)}
									</span>
									<span className="text-[13px] font-medium text-ink-2">
										a year
									</span>
								</span>
							</div>
							<div className="divide-y divide-line rounded-card bg-surface px-4">
								{shown.map(row)}
							</div>
						</>
					) : (
						<div className="rounded-card bg-surface">
							<EmptyState
								icon={CalendarClock}
								title="Nothing found yet"
								message="A charge shows up here once it has come back at least three times."
							/>
						</div>
					)}
					{hidden.length > 0 && (
						<>
							<p className="text-[13px] font-semibold text-ink-3">Hidden</p>
							<div className="divide-y divide-line rounded-card bg-surface px-4">
								{hidden.map(row)}
							</div>
						</>
					)}
				</>
			)}

			<Sheet
				open={!!picking}
				onOpenChange={(open) => !open && setPicking(null)}
				title="Choose a category"
			>
				<div className="overflow-y-auto px-5 pb-[max(24px,env(safe-area-inset-bottom))] pt-2">
					<p className="mb-4 text-[17px] font-semibold text-ink">
						Category for {picking?.label}
					</p>
					<div className="grid grid-cols-4 gap-x-2 gap-y-3.5">
						{choices.map((c) => (
							<button
								key={c.id}
								type="button"
								onClick={() => {
									if (picking) void track(picking, c.id);
									setPicking(null);
								}}
								className="pressable flex min-w-0 flex-col items-center gap-1.5"
							>
								<CategoryAvatar category={c} size={50} />
								<span className="w-full truncate text-center text-[12px] font-medium text-ink-2">
									{categoryTitle(c)}
								</span>
							</button>
						))}
					</div>
				</div>
			</Sheet>
		</div>
	);
}

function Row({
	item: s,
	busy,
	onTrack,
	onIgnore,
}: {
	item: Subscription;
	busy: boolean;
	onTrack: () => void;
	onIgnore: () => void;
}) {
	const category = useCategoryStore((state) =>
		state.categories.find((c) => c.id === s.categoryId),
	);
	return (
		<div className={busy ? "py-3 opacity-50" : "py-3"}>
			<div className="flex items-center gap-3.5">
				<CategoryAvatar category={category} size={42} />
				<span className="min-w-0 flex-1">
					<span className="block truncate text-[16px] font-semibold text-ink">
						{s.label}
					</span>
					<span className="block truncate text-[13px] font-medium text-ink-2">
						{cadence(s)}
					</span>
				</span>
				<span className="num shrink-0 text-[16px] font-semibold text-ink">
					{!s.fixed && (
						<span className="text-[12px] font-medium text-ink-3">about </span>
					)}
					{Money.format(s.amount)}
				</span>
			</div>
			<div className="mt-2 flex items-center gap-2 pl-14">
				{s.priceChange && (
					<span
						className={
							s.priceChange.to > s.priceChange.from
								? "rounded-full bg-expense/10 px-2.5 py-1 text-[12px] font-semibold text-expense"
								: "rounded-full bg-income/10 px-2.5 py-1 text-[12px] font-semibold text-income"
						}
					>
						Was {Money.format(s.priceChange.from)}
					</span>
				)}
				<span className="flex-1" />
				{s.everyMonths === 1 && !s.templateId && !s.ignored && (
					<button
						type="button"
						disabled={busy}
						onClick={onTrack}
						title="Log it on its own every month"
						className="pressable flex h-8 items-center gap-1.5 rounded-full bg-well px-3 text-[13px] font-semibold text-ink"
					>
						<Repeat className="h-3.5 w-3.5" strokeWidth={2.6} />
						Repeat
					</button>
				)}
				<button
					type="button"
					disabled={busy}
					onClick={onIgnore}
					className="pressable flex h-8 items-center gap-1.5 rounded-full bg-well px-3 text-[13px] font-semibold text-ink-2"
				>
					{s.ignored ? (
						<Eye className="h-3.5 w-3.5" strokeWidth={2.4} />
					) : (
						<EyeOff className="h-3.5 w-3.5" strokeWidth={2.4} />
					)}
					{s.ignored ? "Show again" : "Hide"}
				</button>
			</div>
		</div>
	);
}
