import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "../lib/utils";
import { haptic } from "../stores/toast";
import { ui, useUi } from "../stores/ui";
import { Month, type MonthKey } from "./format";

/** Month switcher used by Home, Activity and Stats: one shared month. */
export default function MonthSwitcher({
	well,
	compact,
	className,
}: {
	/** On a white card, sit on the grey well instead. */
	well?: boolean;
	compact?: boolean;
	className?: string;
}) {
	const month = useUi((s) => s.month);
	const atCurrent = Month.compare(month, Month.current()) >= 0;
	const recent: MonthKey[] = [];
	let cursor = Month.current();
	for (let i = 0; i < 36; i++) {
		recent.push(cursor);
		cursor = Month.previous(cursor);
	}

	const select = (m: MonthKey) => {
		haptic(5);
		ui.setMonth(m);
	};

	return (
		<div
			className={cn(
				"inline-flex h-10 items-center gap-1 rounded-full px-1.5 text-[13px] font-bold text-ink",
				well ? "bg-well" : "bg-surface",
				className,
			)}
		>
			<button
				type="button"
				aria-label="Previous month"
				onClick={() => select(Month.previous(month))}
				className="grid h-[30px] w-[30px] place-items-center rounded-full active:bg-chip"
			>
				<ChevronLeft className="h-4 w-4" strokeWidth={2.8} />
			</button>
			<label className="relative">
				<span
					className={cn(
						"block whitespace-nowrap text-center text-[15px] font-semibold",
						compact ? "min-w-[76px]" : "min-w-[112px]",
					)}
				>
					{compact ? `${Month.short(month)} ${month.year}` : Month.title(month)}
				</span>
				<select
					aria-label="Month"
					value={Month.id(month)}
					onChange={(e) => {
						const [y, m] = e.target.value.split("-").map(Number);
						select({ year: y, month: m });
					}}
					className="absolute inset-0 cursor-pointer opacity-0"
				>
					{recent.map((m) => (
						<option key={Month.id(m)} value={Month.id(m)}>
							{Month.title(m)}
						</option>
					))}
				</select>
			</label>
			<button
				type="button"
				aria-label="Next month"
				disabled={atCurrent}
				onClick={() => !atCurrent && select(Month.next(month))}
				className="grid h-[30px] w-[30px] place-items-center rounded-full active:bg-chip disabled:opacity-30"
			>
				<ChevronRight className="h-4 w-4" strokeWidth={2.8} />
			</button>
		</div>
	);
}
