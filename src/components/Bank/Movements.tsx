import {
	ChevronLeft,
	ChevronRight,
	Download,
	Inbox,
	Link2,
	Loader2,
	RotateCcw,
	Sparkles,
	Wand2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Bank, type BankMovement, type MovementsPage } from "../../api/bank";
import { onCollectionChange } from "../../api/realtime";
import { BankName, errorText, last4 } from "../../features/bank/store";
import { cn } from "../../lib/utils";
import type { Category } from "../../models/category";
import { useCategoryStore } from "../../stores/category";
import { useLedger } from "../../stores/ledger";
import { haptic, toast } from "../../stores/toast";
import {
	categoryEmoji,
	categoryTitle,
	Dates,
	Money,
	Month,
	type MonthKey,
	tint,
} from "../../ui/format";
import { categoryColor, DayHeader, EmptyState } from "../../ui/kit";
import {
	amountText,
	dayLong,
	eur,
	foreignText,
	isEuro,
	memo,
	payee,
	signedAmount,
} from "./format";
import { ReviewSheet } from "./Inbox";

type Movement = MovementsPage["movements"][number];

/**
 * "Movements" of BankView.swift: month switcher (no future), In/Out/Net
 * tiles and the day-grouped list. A row opens for details; one still to
 * review opens the sheet that imports or dismisses it.
 */
export default function Movements({
	month,
	onMonth,
	account,
	query,
	version,
	onChanged,
}: {
	month: MonthKey;
	onMonth: (month: MonthKey) => void;
	account: string | null;
	query: string;
	/** Bumped by the page after its own writes (the change feed skips them). */
	version: number;
	/** After an unlink or a review: the page re-reads the status (inbox count). */
	onChanged?: () => void;
}) {
	const [q, setQ] = useState(query.trim());
	const [page, setPage] = useState<MovementsPage | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [expanded, setExpanded] = useState<string | null>(null);
	const [reviewing, setReviewing] = useState<BankMovement | null>(null);
	/** Inbox rows by id: they carry the category guess and the match. */
	const [inbox, setInbox] = useState<Map<string, BankMovement>>(new Map());
	const categories = useCategoryStore((s) => s.categories);

	// Search hits the server a beat after typing stops.
	useEffect(() => {
		const next = query.trim();
		if (!next) {
			setQ("");
			return;
		}
		const timer = setTimeout(() => setQ(next), 300);
		return () => clearTimeout(timer);
	}, [query]);

	const load = useCallback(async () => {
		setLoading(true);
		try {
			const next = await Bank.monthMovements({
				month: Month.id(month),
				account: account ?? undefined,
				q: q || undefined,
			});
			setPage(next);
			setError(null);
			// Only a help for the review sheet: without it, no suggestions.
			if (next.movements.some((m) => m.status === "new"))
				Bank.movements("new")
					.then((rows) => setInbox(new Map(rows.map((r) => [r.id, r]))))
					.catch(() => {});
		} catch (err) {
			setError(errorText(err));
		} finally {
			setLoading(false);
		}
	}, [month, account, q]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: `version` is a reload trigger
	useEffect(() => {
		void load();
		return onCollectionChange("bank", () => void load());
	}, [load, version]);

	const byId = useMemo(
		() => new Map(categories.map((c) => [c.id, c])),
		[categories],
	);

	const days = useMemo(() => {
		const groups = new Map<string, Movement[]>();
		for (const m of page?.movements ?? []) {
			const list = groups.get(m.date) ?? [];
			list.push(m);
			groups.set(m.date, list);
		}
		return [...groups.entries()]
			.sort(([a], [b]) => b.localeCompare(a))
			.map(([date, rows]) => ({
				date,
				rows,
				total: rows
					.filter((m) => eur(m) !== null)
					.reduce((s, m) => s + signedAmount(m), 0),
			}));
	}, [page]);

	const unlink = async (m: Movement) => {
		haptic(10);
		// At once, like the phone; the server's answer only confirms it.
		setPage((p) =>
			p
				? {
						...p,
						movements: p.movements.map((x) =>
							x.id === m.id
								? {
										...x,
										status: "new",
										transactionId: null,
										category: null,
										matchedBy: "unlinked",
									}
								: x,
						),
					}
				: p,
		);
		try {
			await Bank.unlink(m.id);
			onChanged?.();
		} catch (err) {
			toast.error(errorText(err));
			void load();
		}
	};

	const atCurrent = Month.compare(month, Month.current()) >= 0;
	const shown = page;

	return (
		<>
			<div className="flex items-center justify-between">
				<h2 className="text-[20px] font-semibold text-ink">Movements</h2>
				<div className="flex h-[38px] items-center gap-1 rounded-full bg-surface px-1 text-[13px] font-semibold text-ink">
					<button
						type="button"
						aria-label="Previous month"
						onClick={() => {
							haptic(5);
							onMonth(Month.previous(month));
						}}
						className="grid h-[30px] w-[30px] place-items-center rounded-full hover:bg-well active:bg-chip"
					>
						<ChevronLeft className="h-4 w-4" strokeWidth={2.6} />
					</button>
					<span className="num min-w-[72px] text-center text-[14px]">
						{Month.short(month)} {month.year}
					</span>
					<button
						type="button"
						aria-label="Next month"
						disabled={atCurrent}
						onClick={() => {
							haptic(5);
							onMonth(Month.next(month));
						}}
						className="grid h-[30px] w-[30px] place-items-center rounded-full hover:bg-well active:bg-chip disabled:opacity-30 disabled:hover:bg-transparent"
					>
						<ChevronRight className="h-4 w-4" strokeWidth={2.6} />
					</button>
				</div>
			</div>

			{shown && <Totals page={shown} />}

			{error && (
				<p className="px-1 text-[13px] font-medium text-expense">{error}</p>
			)}

			{shown && days.length > 0 ? (
				<div>
					{days.map((day) => (
						<section key={day.date}>
							<div className="px-1">
								<DayHeader date={Dates.parse(day.date)} total={day.total} />
							</div>
							<div className="overflow-hidden rounded-card bg-surface">
								{day.rows.map((m, i) => (
									<div key={m.id}>
										{i > 0 && <div className="ml-[70px] h-px bg-line" />}
										<Row
											movement={m}
											category={m.category ? byId.get(m.category) : undefined}
											open={expanded === m.id}
											onToggle={() => {
												haptic(4);
												if (m.status === "new")
													setReviewing(
														inbox.get(m.id) ?? {
															...m,
															suggestedCategory: null,
															match: null,
														},
													);
												else setExpanded(expanded === m.id ? null : m.id);
											}}
											onUnlink={() => void unlink(m)}
										/>
									</div>
								))}
							</div>
						</section>
					))}
				</div>
			) : !shown && loading ? (
				<div className="flex justify-center pt-10">
					<Loader2 className="h-5 w-5 animate-spin text-ink-3" />
				</div>
			) : (
				<EmptyState
					icon={Inbox}
					title={q ? "Nothing found" : "No movements"}
					message={
						q
							? "Try another payee or word."
							: `Nothing booked in ${Month.name(month)} yet.`
					}
					className="pt-5"
				/>
			)}

			<ReviewSheet
				movement={reviewing}
				onClose={() => setReviewing(null)}
				onDone={() => {
					void load();
					onChanged?.();
				}}
			/>
		</>
	);
}

function Totals({ page }: { page: MovementsPage }) {
	const net = page.totals.in - page.totals.out;
	return (
		<div className="grid grid-cols-3 gap-2.5">
			<Tile title="In" value={Money.compact(page.totals.in)} tone="income" />
			<Tile title="Out" value={Money.compact(page.totals.out)} tone="expense" />
			<Tile
				title="Net"
				value={(net > 0 ? "+" : "") + Money.compact(net)}
				tone={net >= 0 ? "income" : "expense"}
			/>
		</div>
	);
}

function Tile({
	title,
	value,
	tone,
}: {
	title: string;
	value: string;
	tone: "income" | "expense";
}) {
	return (
		<div className="min-w-0 rounded-card bg-surface p-3.5">
			<p className="text-[12px] font-medium text-ink-2">{title}</p>
			<p
				className={cn(
					"num mt-1 truncate text-[17px] font-semibold",
					tone === "income" ? "text-income" : "text-expense",
				)}
			>
				{value}
			</p>
		</div>
	);
}

function Row({
	movement: m,
	category,
	open,
	onToggle,
	onUnlink,
}: {
	movement: Movement;
	category?: Category;
	open: boolean;
	onToggle: () => void;
	onUnlink: () => void;
}) {
	const color = BankName.color(m.aspspName);
	const foreign = foreignText(m);
	const entry = useLedger((s) =>
		open && m.transactionId
			? Object.values(s.byYear)
					.flat()
					.find((t) => t.id === m.transactionId)
			: undefined,
	);
	const emoji = categoryEmoji(category);
	const tail = last4(m.iban);
	return (
		<div className="px-3.5 py-3">
			<button
				type="button"
				onClick={onToggle}
				aria-expanded={open}
				className="flex w-full items-center gap-3 text-left transition-opacity active:opacity-70"
			>
				<span
					className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-full"
					style={{ background: tint(color, 0.14), color }}
					aria-hidden
				>
					{emoji ? (
						<span className="text-[18px] leading-none">{emoji}</span>
					) : (
						<span className="text-[16px] font-bold">
							{BankName.initial(m.aspspName)}
						</span>
					)}
				</span>
				<span className="min-w-0 flex-1">
					<span
						className={cn(
							"text-[15px] font-semibold text-ink",
							// No payee: the title is the bank's text, which runs long.
							m.counterparty?.trim() ? "block truncate" : "line-clamp-2",
						)}
					>
						{payee(m)}
					</span>
					{memo(m) && (
						<span className="mt-0.5 block truncate text-[13px] text-ink-2">
							{memo(m)}
						</span>
					)}
					<span className="mt-[3px] flex min-w-0 items-center gap-1.5 text-[12px] font-medium text-ink-3">
						<span className="shrink-0">
							{BankName.short(m.aspspName)}
							{tail ? ` ·${tail}` : ""}
						</span>
						<StatusBadge movement={m} category={category} />
					</span>
				</span>
				<span className="flex shrink-0 flex-col items-end gap-0.5">
					<span
						className={cn(
							"num text-[16px] font-semibold",
							m.type === "earning" ? "text-income" : "text-ink",
							m.status === "dismissed" && "opacity-45",
						)}
					>
						{amountText(m)}
					</span>
					{foreign && (
						<span className="text-[11px] font-semibold text-ink-3">
							{foreign}
						</span>
					)}
				</span>
			</button>
			{open && (
				<div className="flex flex-col gap-1.5 pl-[54px] pt-2.5 text-[12px] font-medium animate-fade-in">
					<Detail title="Description" value={m.description || "—"} />
					<Detail
						title="Account"
						value={m.accountName ?? BankName.short(m.aspspName)}
					/>
					{m.iban && <Detail title="IBAN" value={m.iban} />}
					<Detail title="Booked" value={dayLong(m.date)} />
					{eur(m) === null ? (
						<Detail
							title="Note"
							value={`In ${m.currency}, no exchange rate yet: left out of the € totals`}
						/>
					) : (
						m.original && (
							<Detail
								title="Paid"
								value={`${foreignText(m)}, ${isEuro(m) ? "charged in €" : "at the ECB rate of the day"}`}
							/>
						)
					)}
					{entry && (
						<Detail
							title="Entry"
							value={`${entry.description || "—"} · ${Money.format(entry.amount)}`}
						/>
					)}
					{m.status === "imported" && (
						<MatchLine movement={m} onUnlink={onUnlink} />
					)}
				</div>
			)}
		</div>
	);
}

/** How the movement got its transaction, and the way back for a link. */
function MatchLine({
	movement: m,
	onUnlink,
}: {
	movement: Movement;
	onUnlink: () => void;
}) {
	const [Icon, text] =
		m.matchedBy === "auto"
			? [Sparkles, "Matched automatically"]
			: m.matchedBy === "manual"
				? [Link2, "Linked by you"]
				: m.matchedBy === "rule"
					? [Wand2, "By rule"]
					: [Download, "Imported"];
	const canUnlink =
		!!m.transactionId && ["auto", "manual", "rule"].includes(m.matchedBy ?? "");
	return (
		<div className="flex items-center gap-2.5 pt-1">
			<span className="flex min-w-0 flex-1 items-center gap-1.5 font-semibold text-ink-2">
				<Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={2.4} />
				{text}
			</span>
			{canUnlink && (
				<button
					type="button"
					onClick={onUnlink}
					title="Puts it back in To review"
					className="pressable flex h-[30px] shrink-0 items-center gap-1.5 rounded-full bg-well px-3 font-semibold text-ink"
				>
					<RotateCcw className="h-3.5 w-3.5" strokeWidth={2.6} />
					Unlink
				</button>
			)}
		</div>
	);
}

function Detail({ title, value }: { title: string; value: string }) {
	return (
		<div className="flex items-start">
			<span className="w-[86px] shrink-0 text-ink-3">{title}</span>
			<span className="min-w-0 select-text break-words text-ink-2">
				{value}
			</span>
		</div>
	);
}

function StatusBadge({
	movement,
	category,
}: {
	movement: Movement;
	category?: Category;
}) {
	if (movement.status === "imported")
		return (
			<span className="flex min-w-0 items-center gap-1">
				<span
					className="h-1.5 w-1.5 shrink-0 rounded-full"
					style={{
						background: category ? categoryColor(category) : "rgb(var(--ink3))",
					}}
				/>
				<span className="truncate">
					{category ? categoryTitle(category) : "Imported"}
				</span>
				{movement.matchedBy === "auto" && (
					<Sparkles
						className="h-2.5 w-2.5 shrink-0"
						strokeWidth={2.8}
						aria-label="matched automatically"
					/>
				)}
			</span>
		);
	if (movement.status === "dismissed")
		return (
			<span>
				{movement.matchedBy === "transfer"
					? "Transfer"
					: movement.matchedBy === "rule"
						? "Dismissed by rule"
						: "dismissed"}
			</span>
		);
	return (
		<span className="shrink-0 rounded-full bg-warn-soft px-[7px] py-0.5 text-[11px] font-bold text-warn">
			to review
		</span>
	);
}
