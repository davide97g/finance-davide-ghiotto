import { ChevronRight, Play, Sparkles } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useLedger } from "../../stores/ledger";
import { haptic } from "../../stores/toast";
import { isAvailable } from "./review";

/**
 * Ways into the year in review (`WrappedHomeCard`, `WrappedRow` in
 * WrappedView.swift). Kept apart from the story screen so Home and Stats
 * don't load it until it opens.
 */

function useYearRows(year: number) {
	return useLedger((s) => s.byYear[year]) ?? [];
}

/** Home, in December: this year's story. */
export function WrappedHomeCard() {
	const navigate = useNavigate();
	const year = new Date().getFullYear();
	const rows = useYearRows(year);
	if (!isAvailable(year) || rows.length === 0) return null;
	return (
		<button
			type="button"
			onClick={() => {
				haptic(6);
				navigate(`/wrapped/${year}`);
			}}
			className="pressable flex w-full items-center gap-3.5 rounded-card bg-[#121411] p-4 text-left ring-1 ring-inset ring-lime/20 animate-fade-in"
		>
			<span className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-[14px] bg-lime text-[22px] font-extrabold tracking-[-1px] text-on-lime">
				{String(year % 100)}
			</span>
			<span className="min-w-0 flex-1">
				<span className="block truncate text-[17px] font-semibold text-[#F2F4EF]">
					Your {year}, wrapped
				</span>
				<span className="block truncate text-[13px] font-medium text-[#A3A79F]">
					Where the money went, in a few taps
				</span>
			</span>
			<Play className="h-4 w-4 shrink-0 fill-lime text-lime" aria-hidden />
		</button>
	);
}

/** Stats, Year mode: the story of the year on screen. */
export function WrappedRow({ year }: { year: number }) {
	const navigate = useNavigate();
	const rows = useYearRows(year);
	if (!isAvailable(year) || rows.length === 0) return null;
	return (
		<button
			type="button"
			onClick={() => {
				haptic(6);
				navigate(`/wrapped/${year}`);
			}}
			className="pressable flex w-full items-center gap-3 rounded-card bg-surface p-3.5 text-left"
		>
			<span className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-full bg-lime text-on-lime">
				<Sparkles className="h-4 w-4" strokeWidth={2.6} />
			</span>
			<span className="min-w-0 flex-1">
				<span className="block text-[15px] font-semibold text-ink">
					{year} wrapped
				</span>
				<span className="block text-[12px] font-medium text-ink-2">
					Your year in review
				</span>
			</span>
			<ChevronRight className="h-4 w-4 text-ink-3" strokeWidth={2.6} />
		</button>
	);
}
