import { Share } from "lucide-react";
import { useMemo } from "react";
import { cn } from "../../lib/utils";
import type { Transaction } from "../../models/transaction";
import {
	buildTransactionsCsv,
	csvFileName,
	shareOrDownloadCsv,
} from "../../services/export";
import { useCategoryStore } from "../../stores/category";
import { useLedger } from "../../stores/ledger";
import { useTagStore } from "../../stores/tag";
import { haptic } from "../../stores/toast";
import { useStats } from "../stats/state";

/**
 * Exports `rows` as a CSV (share sheet on phones, download elsewhere). Round
 * icon in Activity, a labelled capsule in Stats, as on iOS.
 */
export default function ExportButton({
	rows,
	filename,
	labelled = false,
}: {
	rows: Transaction[];
	filename: string;
	labelled?: boolean;
}) {
	const empty = rows.length === 0;
	const exportCsv = () => {
		haptic(5);
		const { categories } = useCategoryStore.getState();
		const { tags } = useTagStore.getState();
		shareOrDownloadCsv(filename, buildTransactionsCsv(rows, categories, tags));
	};

	return (
		<button
			type="button"
			aria-label={labelled ? `Export ${filename}` : "Export CSV"}
			title={`Export ${filename}`}
			disabled={empty}
			onClick={exportCsv}
			className={cn(
				"pressable flex h-10 shrink-0 items-center justify-center rounded-full bg-surface text-ink disabled:opacity-40",
				labelled ? "gap-1.5 px-3.5 text-[14px] font-semibold" : "w-10",
			)}
		>
			<Share
				className={labelled ? "h-4 w-4" : "h-[17px] w-[17px]"}
				strokeWidth={2.2}
			/>
			{labelled && "Export"}
		</button>
	);
}

/** Stats › Year: every transaction of the selected year. */
export function YearExportButton() {
	const year = useStats((s) => s.year);
	const byYear = useLedger((s) => s.byYear);
	const hidden = useLedger((s) => s.hidden);
	const rows = useMemo(
		() => (byYear[year] ?? []).filter((t) => !hidden[t.id]),
		[byYear, hidden, year],
	);
	return (
		<ExportButton rows={rows} filename={csvFileName.year(year)} labelled />
	);
}
