import {
	ChevronDown,
	Inbox,
	Loader2,
	Search,
	WifiOff,
	XCircle,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Page } from "../../app/Shell";
import { cn } from "../../lib/utils";
import type { Category } from "../../models/category";
import type { Transaction } from "../../models/transaction";
import { csvFileName } from "../../services/export";
import { useCategoryStore } from "../../stores/category";
import { useCategoryUsageStore } from "../../stores/categoryUsage";
import { deleteTransaction, ensureYear, useLedger } from "../../stores/ledger";
import { useSyncStore } from "../../stores/sync";
import { useTagStore } from "../../stores/tag";
import { haptic } from "../../stores/toast";
import { ui, useUi } from "../../stores/ui";
import {
	categoryEmoji,
	categoryTitle,
	Dates,
	Money,
	Month,
	signed,
} from "../../ui/format";
import { Chip, categoryColor, DayHeader, EmptyState } from "../../ui/kit";
import MonthSwitcher from "../../ui/MonthSwitcher";
import ExportButton from "../export/ExportButton";
import SwipeRow from "./SwipeRow";

type Kind = "expense" | "earning";

/** Port of `ios/Finance/Features/ActivityView.swift`. */
export default function ActivityScreen() {
	const month = useUi((s) => s.month);
	const routerCategory = useUi((s) => s.activityCategory);
	const routerType = useUi((s) => s.activityType);
	const byYear = useLedger((s) => s.byYear);
	const hidden = useLedger((s) => s.hidden);
	const loadedYears = useLedger((s) => s.loadedYears);
	const categories = useCategoryStore((s) => s.categories);
	const tags = useTagStore((s) => s.tags);
	const isOnline = useSyncStore((s) => s.isOnline);
	const [params, setParams] = useSearchParams();

	const [query, setQuery] = useState("");
	const [type, setType] = useState<Kind | null>(null);
	const [categoryId, setCategoryId] = useState<string | null>(null);
	const [openRow, setOpenRow] = useState<string | null>(null);
	const [olderYear, setOlderYear] = useState<number | null>(null);
	const input = useRef<HTMLInputElement>(null);

	const needle = query.trim().toLowerCase();
	const isSearching = needle !== "";

	// Stats and Home set a filter before switching here.
	useEffect(() => {
		if (!routerCategory && routerType === "all") return;
		setCategoryId(routerCategory);
		setType(routerType === "all" ? null : routerType);
		useUi.setState({ activityCategory: null, activityType: "all" });
	}, [routerCategory, routerType]);

	// Home's Search action: `/activity?search=1` focuses the field.
	useEffect(() => {
		if (!params.get("search")) return;
		input.current?.focus();
		setParams({}, { replace: true });
	}, [params, setParams]);

	// "/" focuses the search, as on most web apps.
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
			const target = e.target as HTMLElement | null;
			if (target?.closest("input, textarea, select, [contenteditable='true']"))
				return;
			e.preventDefault();
			input.current?.focus();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	// Search spans every loaded year; pull last year too so it is useful.
	useEffect(() => {
		if (isSearching) ensureYear(Month.current().year - 1);
	}, [isSearching]);

	const index = useMemo(
		() => new Map(categories.map((c) => [c.id, c])),
		[categories],
	);

	const rows = useMemo(() => {
		const base: Transaction[] = isSearching
			? Object.keys(byYear)
					.map(Number)
					.sort((a, b) => b - a)
					.flatMap((y) => byYear[y].filter((t) => !hidden[t.id]))
			: (byYear[month.year] ?? []).filter(
					(t) => Month.contains(month, t) && !hidden[t.id],
				);
		const tagNames = new Map(tags.map((t) => [t.id, t.name.toLowerCase()]));
		return base.filter((t) => {
			if (type && t.type !== type) return false;
			if (categoryId && t.category !== categoryId) return false;
			if (!needle) return true;
			return (
				t.description.toLowerCase().includes(needle) ||
				!!index.get(t.category)?.name.toLowerCase().includes(needle) ||
				!!(t.tag && tagNames.get(t.tag)?.includes(needle)) ||
				Money.format(t.amount).includes(needle)
			);
		});
	}, [
		isSearching,
		byYear,
		hidden,
		month,
		tags,
		type,
		categoryId,
		needle,
		index,
	]);

	const days = useMemo(() => {
		const groups: { date: string; items: Transaction[] }[] = [];
		for (const t of rows) {
			const last = groups[groups.length - 1];
			if (last?.date === t.date) last.items.push(t);
			else groups.push({ date: t.date, items: [t] });
		}
		return groups;
	}, [rows]);

	const monthLoaded = !!loadedYears[month.year];
	const loadedList = Object.keys(loadedYears)
		.map(Number)
		.filter((y) => loadedYears[y]);
	const oldest = loadedList.length ? Math.min(...loadedList) : null;
	const olderLoading = olderYear !== null && !loadedYears[olderYear];
	const exhausted =
		oldest !== null &&
		oldest < Month.current().year - 1 &&
		(byYear[oldest]?.length ?? 0) === 0;

	return (
		<Page className="pt-0">
			<header className="sticky top-0 z-20 -mx-5 flex flex-col gap-3.5 bg-canvas px-5 pb-1 pt-[calc(env(safe-area-inset-top)+20px)]">
				<div className="flex min-h-10 items-center justify-between gap-3">
					<h1 className="text-[30px] font-semibold tracking-[-0.6px] text-ink">
						Activity
					</h1>
					<div className="flex items-center gap-2">
						{!isSearching && (
							<MonthSwitcher compact className="animate-fade-in" />
						)}
						<ExportButton
							rows={rows}
							filename={
								isSearching ? "finance-search.csv" : csvFileName.month(month)
							}
						/>
					</div>
				</div>

				<label className="flex h-12 items-center gap-2.5 rounded-full bg-surface px-4 text-[16px] focus-within:ring-2 focus-within:ring-line">
					<Search className="h-[18px] w-[18px] shrink-0 text-ink-2" />
					<input
						ref={input}
						type="search"
						enterKeyHint="search"
						autoComplete="off"
						autoCorrect="off"
						spellCheck={false}
						aria-label="Search"
						value={query}
						onChange={(e) => {
							setQuery(e.target.value);
							setOpenRow(null);
						}}
						onKeyDown={(e) => {
							if (e.key !== "Escape") return;
							if (query) setQuery("");
							else e.currentTarget.blur();
						}}
						placeholder="Search description, category, tag"
						className="min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-ink-3 [&::-webkit-search-cancel-button]:appearance-none"
					/>
					{query && (
						<button
							type="button"
							aria-label="Clear search"
							onClick={() => {
								setQuery("");
								input.current?.focus();
							}}
							className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-ink-3 hover:text-ink-2"
						>
							<XCircle
								className="h-[19px] w-[19px] fill-ink-3 text-surface"
								strokeWidth={2.2}
							/>
						</button>
					)}
				</label>

				<div className="scrollbar-hide -mx-5 flex gap-2 overflow-x-auto px-5">
					<Chip
						title="All"
						selected={type === null && categoryId === null}
						onClick={() => {
							haptic(5);
							setType(null);
							setCategoryId(null);
						}}
					/>
					<Chip
						title="Income"
						selected={type === "earning" && categoryId === null}
						onClick={() => {
							haptic(5);
							setType("earning");
							setCategoryId(null);
						}}
					/>
					<Chip
						title="Expenses"
						selected={type === "expense" && categoryId === null}
						onClick={() => {
							haptic(5);
							setType("expense");
							setCategoryId(null);
						}}
					/>
					<CategoryMenu
						categories={categories}
						selected={categoryId ? index.get(categoryId) : undefined}
						onPick={(c) => {
							haptic(5);
							setCategoryId(c?.id ?? null);
							if (c) setType(c.type);
						}}
					/>
				</div>
			</header>

			<div className="flex flex-col gap-1.5 pb-6 pt-1">
				{rows.length === 0 ? (
					<div className="rounded-card bg-surface">
						{!monthLoaded && !isSearching && isOnline ? (
							<div className="grid place-items-center py-10 text-ink-3">
								<Loader2
									className="h-6 w-6 animate-spin"
									aria-label="Loading"
								/>
							</div>
						) : (
							<EmptyState
								icon={
									isSearching
										? Search
										: !monthLoaded && !isOnline
											? WifiOff
											: Inbox
								}
								title={isSearching ? "No matches" : "No transactions"}
								message={
									isSearching
										? `Nothing in the loaded years matches “${query.trim()}”.`
										: `Nothing matches these filters in ${Month.name(month)}.`
								}
							/>
						)}
					</div>
				) : (
					<>
						<SummaryRow rows={rows} />
						{days.map((day) => (
							<section key={day.date}>
								<div className="px-4">
									<DayHeader
										date={Dates.parse(day.date)}
										total={day.items.reduce((sum, t) => sum + signed(t), 0)}
									/>
								</div>
								<div className="overflow-hidden rounded-card bg-surface">
									{day.items.map((t) => (
										<SwipeRow
											key={t.id}
											transaction={t}
											open={openRow === t.id}
											onOpenChange={(open) =>
												setOpenRow((current) =>
													open ? t.id : current === t.id ? null : current,
												)
											}
											onEdit={() => ui.edit(t)}
											onDelete={() => deleteTransaction(t)}
										/>
									))}
								</div>
							</section>
						))}
					</>
				)}

				{isSearching && oldest !== null && (
					<div className="flex flex-col items-center gap-2 pt-4 text-center">
						<p className="text-[13px] font-medium text-ink-3">
							{exhausted
								? `Searched everything back to ${oldest + 1}.`
								: `Searching ${oldest}–${Month.current().year}.`}
						</p>
						{!exhausted && (
							<button
								type="button"
								disabled={olderLoading}
								onClick={() => {
									const year = oldest - 1;
									setOlderYear(year);
									ensureYear(year);
								}}
								className="pressable flex h-10 items-center gap-2 rounded-full bg-surface px-4 text-[15px] font-medium text-ink ring-1 ring-inset ring-line disabled:opacity-60"
							>
								{olderLoading && (
									<Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.4} />
								)}
								Search {oldest - 1} too
							</button>
						)}
					</div>
				)}
			</div>
		</Page>
	);
}

// MARK: Category menu

function CategoryMenu({
	categories,
	selected,
	onPick,
}: {
	categories: Category[];
	selected?: Category;
	onPick: (category: Category | null) => void;
}) {
	const usage = useCategoryUsageStore((s) => s.counts);
	const sorted = (type: Kind) =>
		categories
			.filter((c) => c.type === type)
			.sort((a, b) => {
				const ua = usage[a.id] ?? 0;
				const ub = usage[b.id] ?? 0;
				return ua === ub
					? a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
					: ub - ua;
			});
	const label = selected
		? `${categoryEmoji(selected) ?? ""} ${categoryTitle(selected)}`.trim()
		: "Category";

	return (
		<label
			className={cn(
				"pressable relative flex h-10 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-[15px] focus-within:ring-2 focus-within:ring-ink-3",
				selected
					? "bg-lime font-semibold text-on-lime"
					: "bg-surface font-medium text-ink ring-1 ring-inset ring-line",
			)}
		>
			{selected && (
				<span
					className="h-2 w-2 rounded-full"
					style={{ background: categoryColor(selected) }}
				/>
			)}
			{label}
			<ChevronDown className="h-3.5 w-3.5" strokeWidth={3} />
			<select
				aria-label="Category"
				value={selected?.id ?? ""}
				onChange={(e) =>
					onPick(categories.find((c) => c.id === e.target.value) ?? null)
				}
				className="absolute inset-0 cursor-pointer opacity-0"
			>
				<option value="">Any category</option>
				<optgroup label="Expenses">
					{sorted("expense").map((c) => (
						<option key={c.id} value={c.id}>
							{c.name}
						</option>
					))}
				</optgroup>
				<optgroup label="Income">
					{sorted("earning").map((c) => (
						<option key={c.id} value={c.id}>
							{c.name}
						</option>
					))}
				</optgroup>
			</select>
		</label>
	);
}

// MARK: Summary

function SummaryRow({ rows }: { rows: Transaction[] }) {
	let income = 0;
	let expenses = 0;
	for (const t of rows) {
		if (t.type === "earning") income += t.amount;
		else expenses += t.amount;
	}
	return (
		<div className="flex items-center rounded-card bg-surface px-2 py-3">
			<Stat title="In" value={Money.compact(income)} className="text-income" />
			<span className="h-[30px] w-px bg-line" />
			<Stat
				title="Out"
				value={Money.compact(expenses)}
				className="text-expense"
			/>
			<span className="h-[30px] w-px bg-line" />
			<Stat title="Count" value={String(rows.length)} className="text-ink" />
		</div>
	);
}

function Stat({
	title,
	value,
	className,
}: {
	title: string;
	value: string;
	className: string;
}) {
	return (
		<div className="flex flex-1 flex-col items-center gap-[3px]">
			<span className="text-[11px] font-semibold uppercase tracking-[0.6px] text-ink-3">
				{title}
			</span>
			<span className={cn("num text-[16px] font-semibold", className)}>
				{value}
			</span>
		</div>
	);
}
