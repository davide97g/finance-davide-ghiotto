import {
	ChevronLeft,
	ChevronRight,
	Hash,
	Plus,
	RefreshCw,
	Repeat,
	Trash2,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { DataBaseClient } from "../../api/db";
import { Toggle } from "../../app/Composer";
import NewCategoryPopup from "../../components/Family/Settings/NewCategoryPopup";
import NewTagPopup from "../../components/Family/Settings/NewTagPopup";
import UpdateCategoryPopup from "../../components/Family/Settings/UpdateCategoryPopup";
import UpdateTagPopup from "../../components/Family/Settings/UpdateTagPopup";
import { cn } from "../../lib/utils";
import type { Category } from "../../models/category";
import type { Recurring } from "../../models/recurring";
import type { Tag } from "../../models/tag";
import { useCategoryStore } from "../../stores/category";
import { useCategoryUsageStore } from "../../stores/categoryUsage";
import { useTagStore } from "../../stores/tag";
import { haptic, toast } from "../../stores/toast";
import { categoryTitle, colorOf, MONTHS, Money } from "../../ui/format";
import { CategoryAvatar, EmptyState, RoundIcon } from "../../ui/kit";
import { Sheet } from "../../ui/Sheet";

/**
 * Web-only management the iOS app delegates to the web (pushed inside the
 * Profile sheet like a NavigationLink). The create/edit dialogs are the
 * existing ones, so their validation and writes are unchanged.
 */

function Header({
	title,
	onBack,
	action,
}: {
	title: string;
	onBack: () => void;
	action?: ReactNode;
}) {
	return (
		<>
			<div className="flex items-center justify-between pt-2">
				<RoundIcon icon={ChevronLeft} size={40} label="Back" onClick={onBack} />
				{action}
			</div>
			<h1 className="text-[30px] font-semibold tracking-[-0.02em] text-ink">
				{title}
			</h1>
		</>
	);
}

function Screen({ children }: { children: ReactNode }) {
	return (
		<div className="flex flex-col gap-4 px-5 pb-[max(24px,env(safe-area-inset-bottom))] animate-fade-in">
			{children}
		</div>
	);
}

function Label({ children }: { children: ReactNode }) {
	return (
		<p className="-mb-2 px-1 text-[12px] font-semibold uppercase tracking-[0.05em] text-ink-3">
			{children}
		</p>
	);
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
	return (
		<button
			type="button"
			aria-label={label}
			title={label}
			onClick={onClick}
			className="pressable grid h-10 w-10 place-items-center rounded-full bg-lime text-on-lime"
		>
			<Plus className="h-[18px] w-[18px]" strokeWidth={2.8} />
		</button>
	);
}

// MARK: Categories

export function CategoriesView({ onBack }: { onBack: () => void }) {
	const categories = useCategoryStore((s) => s.categories);
	const [creating, setCreating] = useState(false);
	const [editing, setEditing] = useState<Category | null>(null);

	const sorted = (type: Category["type"]) =>
		categories
			.filter((c) => c.type === type)
			.sort((a, b) => categoryTitle(a).localeCompare(categoryTitle(b)));

	return (
		<Screen>
			<Header
				title="Categories"
				onBack={onBack}
				action={
					<AddButton label="New category" onClick={() => setCreating(true)} />
				}
			/>
			{(["expense", "earning"] as const).map((type) => {
				const rows = sorted(type);
				if (!rows.length) return null;
				return (
					<section key={type} className="flex flex-col gap-4">
						<Label>{type === "expense" ? "Expenses" : "Income"}</Label>
						<div className="overflow-hidden rounded-card bg-surface">
							{rows.map((c, i) => (
								<div key={c.id}>
									{i > 0 && <div className="ml-[66px] h-px bg-line" />}
									<button
										type="button"
										onClick={() => setEditing(c)}
										className="flex w-full items-center gap-3.5 px-4 py-2.5 text-left transition-colors hover:bg-well/60 active:bg-well"
									>
										<CategoryAvatar category={c} size={38} />
										<span className="min-w-0 flex-1">
											<span className="block truncate text-[16px] font-medium text-ink">
												{categoryTitle(c)}
											</span>
											{(c.excludeFromBudget || c.description) && (
												<span className="block truncate text-[12px] font-medium text-ink-3">
													{c.excludeFromBudget
														? "Left out of budgets"
														: c.description}
												</span>
											)}
										</span>
										<ChevronRight
											className="h-4 w-4 shrink-0 text-ink-3"
											strokeWidth={2.6}
										/>
									</button>
								</div>
							))}
						</div>
					</section>
				);
			})}
			<UsageRefresh />
			<NewCategoryPopup open={creating} onOpenChange={setCreating} />
			{editing && (
				<UpdateCategoryPopup
					key={editing.id}
					open={!!editing}
					onOpenChange={(o) => !o && setEditing(null)}
					category={editing}
				/>
			)}
		</Screen>
	);
}

/**
 * Recounts how often each category was used in the last three months, which
 * orders the composer's category grid (`CategoryUsageRefresh`).
 */
function UsageRefresh() {
	const [loading, setLoading] = useState(false);
	const lastRefreshed = useCategoryUsageStore((s) => s.lastRefreshed);

	const refresh = async () => {
		setLoading(true);
		try {
			const now = new Date();
			const windows = [0, 1, 2].map((i) => {
				const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
				return { month: MONTHS[d.getMonth()], year: String(d.getFullYear()) };
			});
			const lists = await Promise.all(
				windows.map((w) =>
					DataBaseClient.Transaction.get({ type: "expense", ...w }),
				),
			);
			const counts: Record<string, number> = {};
			for (const list of lists)
				for (const t of list)
					counts[t.category] = (counts[t.category] ?? 0) + 1;
			const stamp = new Date().toISOString();
			await DataBaseClient.CategoryUsage.set({ counts, lastRefreshed: stamp });
			useCategoryUsageStore.getState().setCategoryUsage(counts, stamp);
			toast.success("Category usage refreshed");
		} catch (error) {
			console.error(error);
			toast.error("Couldn't refresh category usage");
		} finally {
			setLoading(false);
		}
	};

	const days = lastRefreshed
		? Math.floor((Date.now() - Date.parse(lastRefreshed)) / 86_400_000)
		: null;
	const caption =
		days === null
			? "Never refreshed"
			: days === 0
				? "Refreshed today"
				: days === 1
					? "Refreshed yesterday"
					: `Refreshed ${days} days ago`;

	return (
		<button
			type="button"
			onClick={refresh}
			disabled={loading}
			className="flex min-h-[56px] w-full items-center gap-3.5 rounded-card bg-surface px-4 py-2.5 text-left transition-colors hover:bg-well/60 active:bg-well"
		>
			<RefreshCw
				className={cn(
					"h-[18px] w-[22px] shrink-0 text-ink-2",
					loading && "animate-spin",
				)}
				strokeWidth={2.2}
			/>
			<span className="min-w-0 flex-1">
				<span className="block text-[16px] font-medium text-ink">
					Refresh usage order
				</span>
				<span className="block text-[12px] font-medium text-ink-3">
					{caption}
				</span>
			</span>
		</button>
	);
}

// MARK: Tags

export function TagsView({ onBack }: { onBack: () => void }) {
	const tags = useTagStore((s) => s.tags);
	const [creating, setCreating] = useState(false);
	const [editing, setEditing] = useState<Tag | null>(null);
	const sorted = [...tags].sort((a, b) => a.name.localeCompare(b.name));

	return (
		<Screen>
			<Header
				title="Tags"
				onBack={onBack}
				action={<AddButton label="New tag" onClick={() => setCreating(true)} />}
			/>
			{sorted.length === 0 ? (
				<div className="rounded-card bg-surface">
					<EmptyState
						icon={Hash}
						title="No tags yet"
						message="Tags group transactions across categories, like a trip."
					/>
				</div>
			) : (
				<div className="overflow-hidden rounded-card bg-surface">
					{sorted.map((t, i) => {
						const color = colorOf(t.color) ?? "rgb(var(--ink2))";
						return (
							<div key={t.id}>
								{i > 0 && <div className="ml-[52px] h-px bg-line" />}
								<button
									type="button"
									onClick={() => setEditing(t)}
									className="flex min-h-[52px] w-full items-center gap-3.5 px-4 py-2 text-left transition-colors hover:bg-well/60 active:bg-well"
								>
									<span className="grid w-[22px] shrink-0 place-items-center">
										<span
											className="h-3 w-3 rounded-full"
											style={{ background: color }}
										/>
									</span>
									<span className="min-w-0 flex-1">
										<span className="block truncate text-[16px] font-medium text-ink">
											{t.name}
										</span>
										{t.description && (
											<span className="block truncate text-[12px] font-medium text-ink-3">
												{t.description}
											</span>
										)}
									</span>
									<ChevronRight
										className="h-4 w-4 shrink-0 text-ink-3"
										strokeWidth={2.6}
									/>
								</button>
							</div>
						);
					})}
				</div>
			)}
			<NewTagPopup open={creating} onOpenChange={setCreating} />
			{editing && (
				<UpdateTagPopup
					key={editing.id}
					open={!!editing}
					onOpenChange={(o) => !o && setEditing(null)}
					tag={editing}
				/>
			)}
		</Screen>
	);
}

// MARK: Recurring

/** Monthly templates: pause or delete (existing transactions stay). */
/** This month once its due day has passed, else last month (YYYY-MM). */
const resumePeriod = (day: number, today = new Date()): string => {
	const at =
		today.getDate() < day
			? new Date(today.getFullYear(), today.getMonth() - 1, 1)
			: today;
	return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}`;
};

export function RecurringView({ onBack }: { onBack: () => void }) {
	const [rows, setRows] = useState<Recurring[] | null>(null);
	const [deleting, setDeleting] = useState<Recurring | null>(null);
	const categories = useCategoryStore((s) => s.categories);

	useEffect(() => {
		DataBaseClient.Recurring.get()
			.then(setRows)
			.catch((error) => {
				console.error(error);
				setRows([]);
				toast.error("Couldn't load recurring transactions");
			});
	}, []);

	const setActive = (recurring: Recurring, active: boolean) => {
		// The server back-fills every month after lastPeriod, so resuming a
		// template paused for months would add them all at once. Mark the
		// months in between as done (same rule as iOS `resumePeriod`).
		const updated = {
			...recurring,
			active,
			lastPeriod:
				active && !recurring.active
					? resumePeriod(recurring.dayOfMonth)
					: recurring.lastPeriod,
		};
		setRows(
			(prev) => prev?.map((r) => (r.id === recurring.id ? updated : r)) ?? prev,
		);
		DataBaseClient.Recurring.update(updated).catch((error) => {
			console.error(error);
			setRows(
				(prev) =>
					prev?.map((r) => (r.id === recurring.id ? recurring : r)) ?? prev,
			);
			toast.error("Couldn't save that — try again.");
		});
	};

	const remove = (recurring: Recurring) => {
		setDeleting(null);
		DataBaseClient.Recurring.delete(recurring.id)
			.then(() => {
				haptic(10);
				setRows((prev) => prev?.filter((r) => r.id !== recurring.id) ?? prev);
				toast.success("Recurring removed");
			})
			.catch((error) => {
				console.error(error);
				toast.error("Couldn't delete the recurring transaction");
			});
	};

	return (
		<Screen>
			<Header title="Recurring" onBack={onBack} />
			{rows === null ? (
				<div className="h-[120px] animate-pulse rounded-card bg-surface/70" />
			) : rows.length === 0 ? (
				<div className="rounded-card bg-surface">
					<EmptyState
						icon={Repeat}
						title="Nothing repeats yet"
						message="Turn on “Repeat monthly” when adding a transaction."
					/>
				</div>
			) : (
				<div className="overflow-hidden rounded-card bg-surface">
					{rows.map((r, i) => {
						const category = categories.find((c) => c.id === r.category);
						return (
							<div key={r.id}>
								{i > 0 && <div className="ml-[66px] h-px bg-line" />}
								<div className="flex items-center gap-3 py-2.5 pl-4 pr-3">
									<span className={cn(!r.active && "opacity-45")}>
										<CategoryAvatar category={category} size={38} />
									</span>
									<span
										className={cn("min-w-0 flex-1", !r.active && "opacity-45")}
									>
										<span className="block truncate text-[16px] font-medium text-ink">
											{r.description || categoryTitle(category) || "—"}
										</span>
										<span className="block truncate text-[12px] font-medium text-ink-3">
											<span
												className={cn(
													"num font-semibold",
													r.type === "earning" ? "text-income" : "text-ink-2",
												)}
											>
												{Money.format(
													r.type === "expense" ? -r.amount : r.amount,
													true,
												)}
											</span>{" "}
											· day {r.dayOfMonth} · last {r.lastPeriod}
										</span>
									</span>
									<Toggle
										on={r.active}
										onChange={(on) => setActive(r, on)}
										label={`${r.description} active`}
									/>
									<button
										type="button"
										aria-label="Delete recurring"
										onClick={() => setDeleting(r)}
										className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-3 hover:bg-well hover:text-expense"
									>
										<Trash2 className="h-4 w-4" strokeWidth={2.2} />
									</button>
								</div>
							</div>
						);
					})}
				</div>
			)}

			<Sheet
				open={!!deleting}
				onOpenChange={(o) => !o && setDeleting(null)}
				title="Delete this recurring?"
			>
				<div className="flex flex-col gap-2.5 px-5 pb-[max(20px,env(safe-area-inset-bottom))] pt-2 text-center">
					<p className="text-[17px] font-semibold text-ink">
						Delete this recurring?
					</p>
					<p className="text-[14px] text-ink-2">
						Transactions it already created stay.
					</p>
					<button
						type="button"
						onClick={() => deleting && remove(deleting)}
						className="pressable mt-2 h-[54px] w-full rounded-full bg-surface text-[17px] font-semibold text-expense"
					>
						Delete
					</button>
					<button
						type="button"
						onClick={() => setDeleting(null)}
						className="pressable h-[54px] w-full rounded-full text-[17px] font-semibold text-ink"
					>
						Cancel
					</button>
				</div>
			</Sheet>
		</Screen>
	);
}
