import { Loader2, WifiOff } from "lucide-react";
import { cn } from "../../lib/utils";
import { selectPendingCount, useSyncStore } from "../../stores/sync";
import { Money } from "../../ui/format";

/**
 * Small pieces of `ios/Finance/Features/HomeView.swift` that other screens
 * may reuse: TrendPill, StackedBar, SyncBadge.
 */

/** Spending more than last month is red, less is green. */
export function TrendPill({
	current,
	previous,
}: {
	current: number;
	previous: number;
}) {
	let text: string;
	let tone: string;
	if (previous <= 0) {
		text = "New";
		tone = "bg-violet/10 text-violet";
	} else {
		const change = (current - previous) / previous;
		if (Math.abs(change) < 0.01) {
			text = "Same";
			tone = "bg-ink-3/10 text-ink-3";
		} else {
			const pct = Math.min(Math.abs(change), 9.99);
			text = `${change > 0 ? "▲" : "▼"} ${Money.percent(pct)}`;
			tone =
				change > 0 ? "bg-expense/10 text-expense" : "bg-income/10 text-income";
		}
	}
	return (
		<span
			className={cn(
				"num inline-block whitespace-nowrap rounded-full px-[7px] py-0.5 text-[11px] font-bold tracking-normal",
				tone,
			)}
			title={previous > 0 ? `${text} versus last month` : "New this month"}
		>
			{text}
		</span>
	);
}

/** One bar split by value; segments keep a 4px minimum and 3px gaps. */
export function StackedBar({
	segments,
	className,
}: {
	segments: { color: string; value: number; key: string }[];
	className?: string;
}) {
	return (
		<div className={cn("flex h-[14px] gap-[3px]", className)} aria-hidden>
			{segments.map((s) => (
				<span
					key={s.key}
					className="min-w-[4px] rounded-[4px] transition-[flex-grow] duration-500"
					style={{ background: s.color, flex: `${Math.max(s.value, 0)} 1 0` }}
				/>
			))}
		</div>
	);
}

/** Header status: offline, or writes still flying to the server. */
export function SyncBadge() {
	const isOnline = useSyncStore((s) => s.isOnline);
	const pending = useSyncStore(selectPendingCount);

	if (!isOnline)
		return (
			<span className="num flex h-[30px] items-center gap-[5px] rounded-full bg-surface px-2.5 text-[12px] font-bold text-ink-2 animate-pop-in">
				<WifiOff className="h-3.5 w-3.5" strokeWidth={2.6} />
				{pending > 0 ? pending : "Offline"}
			</span>
		);
	if (pending > 0)
		return (
			<span
				className="num flex h-[30px] items-center gap-1.5 rounded-full bg-surface px-2.5 text-[12px] font-bold text-ink-2 animate-pop-in"
				title={`${pending} ${pending === 1 ? "change" : "changes"} syncing`}
			>
				<Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2.6} />
				{pending}
			</span>
		);
	return null;
}
