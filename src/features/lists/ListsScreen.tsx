import {
	Check,
	ChevronRight,
	CloudOff,
	Info,
	ListChecks,
	Pencil,
	Plus,
	Search,
	ShoppingCart,
	Trash2,
	X,
} from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { DataBaseClient } from "../../api/db";
import { Page } from "../../app/Shell";
import {
	type ChecklistItemView,
	type ChecklistRecord,
	type ChecklistSource,
	useChecklist,
} from "../../hooks/useChecklist";
import { cn } from "../../lib/utils";
import type { Grocery } from "../../models/grocery";
import type { Todo } from "../../models/todo";
import { haptic, toast } from "../../stores/toast";
import { EmptyState } from "../../ui/kit";
import { ItemSheet } from "./ItemSheet";
import { alphabetical, findSame, search } from "./search";

/**
 * Groceries and to-dos (`ListsView.swift`), the lists used in a shop with bad
 * signal: every tick lands at once and the write follows behind it.
 */
type Kind = "groceries" | "todo";

const KINDS: { value: Kind; title: string; placeholder: string }[] = [
	{
		value: "groceries",
		title: "Groceries",
		placeholder: "Search or add an item…",
	},
	{ value: "todo", title: "To-do", placeholder: "Search or add a task…" },
];

const STORAGE_KEY = "lists.kind";

const isKind = (v: string | null): v is Kind =>
	v === "groceries" || v === "todo";

/** The hook, with its failed writes said by the app's toast. */
function useList<T extends ChecklistRecord>(source: ChecklistSource<T>) {
	const list = useChecklist<T>(source);
	const { error, dismissError } = list;
	useEffect(() => {
		if (!error) return;
		toast.error(error);
		dismissError();
	}, [error, dismissError]);
	return list;
}

export default function ListsScreen() {
	const [params, setParams] = useSearchParams();
	const fromUrl = params.get("list");
	const kind: Kind = isKind(fromUrl)
		? fromUrl
		: ((): Kind => {
				const saved = localStorage.getItem(STORAGE_KEY);
				return isKind(saved) ? saved : "groceries";
			})();

	const groceries = useList<Grocery>(DataBaseClient.Grocery);
	const todo = useList<Todo>(DataBaseClient.Todo);
	const list = kind === "groceries" ? groceries : todo;
	const meta = KINDS.find((k) => k.value === kind) ?? KINDS[0];

	const [text, setText] = useState("");
	const [showDone, setShowDone] = useState(false);
	const [editingId, setEditingId] = useState<string | null>(null);
	const input = useRef<HTMLInputElement>(null);

	const select = (next: Kind) => {
		if (next === kind) return;
		haptic(5);
		localStorage.setItem(STORAGE_KEY, next);
		setParams({ list: next }, { replace: true });
		setText("");
		setEditingId(null);
	};

	// The field searches while you type, done items included, so what is
	// already there gets ticked or put back instead of added twice.
	const query = text.trim();
	const matches = search(list.items, query);
	// The shopping list is always A to Z; tasks keep the order they came in.
	const found = kind === "groceries" ? alphabetical(matches) : matches;
	const open = found.filter((i) => !i.checked);
	const done = found.filter((i) => i.checked);
	const same = query ? findSame(list.items, query) : undefined;
	const doneOpen = showDone || !!query;
	const editing = list.items.find((i) => i.id === editingId) ?? null;

	const nextItem = () => {
		setText("");
		input.current?.focus(); // keep the keyboard up for the next item
	};

	const toggle = (item: ChecklistItemView) => {
		list.toggle(item);
		// Put back on the list from a search: that was the "add".
		if (query && item.checked) nextItem();
	};

	const add = (event?: FormEvent) => {
		event?.preventDefault();
		if (!query) return;
		haptic(6);
		if (!same) list.add(query).catch(() => undefined);
		else if (same.checked) {
			list.toggle(same);
			toast.success(`“${same.label}” is back on the list`);
		} else toast.info(`“${same.label}” is already on the list`);
		nextItem();
	};

	const clearDone = () => {
		haptic([8, 40, 8]);
		for (const item of done) list.remove(item);
	};

	return (
		<Page className="text-left">
			<div className="flex flex-col gap-3.5 pb-1 pt-2">
				<div className="flex items-center justify-between gap-3">
					<h1 className="text-[30px] font-semibold tracking-[-0.02em] text-ink">
						Lists
					</h1>
					<div className="flex gap-0.5 rounded-full bg-surface p-[3px]">
						{KINDS.map((k) => {
							const on = kind === k.value;
							const count = (
								k.value === "groceries" ? groceries : todo
							).items.filter((i) => !i.checked).length;
							return (
								<button
									key={k.value}
									type="button"
									aria-pressed={on}
									onClick={() => select(k.value)}
									className={cn(
										"flex h-[34px] items-center gap-[5px] rounded-full px-3.5 text-[14px] font-semibold transition-colors duration-200",
										on ? "bg-lime text-on-lime" : "text-ink-2 hover:text-ink",
									)}
								>
									{k.title}
									{count > 0 && (
										<span className="num text-[12px] font-bold opacity-60">
											{count}
										</span>
									)}
								</button>
							);
						})}
					</div>
				</div>

				<form onSubmit={add} className="flex gap-2.5">
					<div className="relative min-w-0 flex-1">
						<Search
							className="pointer-events-none absolute left-[18px] top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-ink-3"
							strokeWidth={2.4}
							aria-hidden
						/>
						<input
							ref={input}
							value={text}
							onChange={(e) => setText(e.target.value)}
							onKeyDown={(e) => e.key === "Escape" && setText("")}
							placeholder={meta.placeholder}
							aria-label={meta.placeholder}
							autoComplete="off"
							enterKeyHint="done"
							className="h-[50px] w-full rounded-full bg-surface pl-[46px] pr-12 text-[16px] text-ink outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-lime"
						/>
						{text && (
							<button
								type="button"
								aria-label="Clear search"
								onPointerDown={(e) => e.preventDefault()}
								onClick={nextItem}
								className="absolute right-1.5 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center animate-fade-in"
							>
								<span className="grid h-[22px] w-[22px] place-items-center rounded-full bg-chip text-ink-2">
									<X className="h-3 w-3" strokeWidth={3} />
								</span>
							</button>
						)}
					</div>
					<button
						type="submit"
						aria-label="Add"
						disabled={!query}
						// Keep focus in the field so the keyboard stays up on phones.
						onPointerDown={(e) => e.preventDefault()}
						className="pressable grid h-[50px] w-[50px] shrink-0 place-items-center rounded-full bg-lime text-on-lime disabled:opacity-50"
					>
						<Plus className="h-5 w-5" strokeWidth={3} />
					</button>
				</form>
			</div>

			<div className="mt-3 flex flex-col gap-2.5 pb-6">
				{list.items.length === 0 && !query && (
					<div className="rounded-card bg-surface">
						<EmptyState
							icon={kind === "groceries" ? ShoppingCart : ListChecks}
							title={kind === "groceries" ? "Nothing to buy" : "All clear"}
							message={
								kind === "groceries"
									? "Add what you need; it works offline in the shop."
									: "Add a task to get started."
							}
							className="py-7"
						/>
					</div>
				)}

				{open.length > 0 && (
					<ItemGroup
						items={open}
						onToggle={toggle}
						onEdit={(item) => setEditingId(item.id)}
						onDelete={list.remove}
					/>
				)}

				{done.length > 0 && (
					<section>
						<div className="flex items-center justify-between px-4 pb-1.5 pt-2 text-[12px] font-semibold tracking-[0.04em] text-ink-3">
							<button
								type="button"
								aria-expanded={doneOpen}
								disabled={!!query}
								onClick={() => setShowDone((s) => !s)}
								className="flex items-center gap-1.5 hover:text-ink-2"
							>
								DONE · {done.length}
								<ChevronRight
									className={cn(
										"h-3.5 w-3.5 transition-transform duration-200",
										doneOpen && "rotate-90",
									)}
									strokeWidth={2.8}
								/>
							</button>
							{!query && (
								<button
									type="button"
									onClick={clearDone}
									className="text-expense hover:opacity-80"
								>
									Clear
								</button>
							)}
						</div>
						{doneOpen && (
							<ItemGroup
								items={done}
								onToggle={toggle}
								onEdit={(item) => setEditingId(item.id)}
								onDelete={list.remove}
							/>
						)}
					</section>
				)}

				{query && !same && (
					<button
						type="button"
						onPointerDown={(e) => e.preventDefault()}
						onClick={() => add()}
						className="pressable flex min-h-[56px] items-center gap-3.5 rounded-card bg-surface py-1.5 pl-4 pr-4 text-left animate-fade-in"
					>
						<span className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full bg-lime">
							<Plus className="h-3.5 w-3.5 text-on-lime" strokeWidth={3.4} />
						</span>
						<span className="min-w-0 flex-1 break-words text-[16px] font-medium text-ink">
							Add “{query}”
						</span>
					</button>
				)}
			</div>

			<ItemSheet
				item={editing}
				onClose={() => setEditingId(null)}
				onEdit={list.edit}
				onPhoto={list.setPhoto}
				onDelete={list.remove}
			/>
		</Page>
	);
}

function ItemGroup({
	items,
	onToggle,
	onEdit,
	onDelete,
}: {
	items: ChecklistItemView[];
	onToggle: (item: ChecklistItemView) => void;
	onEdit: (item: ChecklistItemView) => void;
	onDelete: (item: ChecklistItemView) => void;
}) {
	return (
		<div className="rounded-card bg-surface animate-fade-in">
			{items.map((item, i) => (
				<div key={item.id}>
					{i > 0 && <div className="ml-14 h-px bg-line" />}
					<ItemRow
						item={item}
						onToggle={() => onToggle(item)}
						onEdit={() => onEdit(item)}
						onDelete={() => onDelete(item)}
					/>
				</div>
			))}
		</div>
	);
}

/**
 * Tap ticks. The photo (or ⓘ) opens the item sheet. Long-press or right-click
 * opens Edit / Delete (iOS context menu); on a desktop a trash button shows on
 * hover in place of the swipe.
 */
function ItemRow({
	item,
	onToggle,
	onEdit,
	onDelete,
}: {
	item: ChecklistItemView & { category?: string };
	onToggle: () => void;
	onEdit: () => void;
	onDelete: () => void;
}) {
	const [menu, setMenu] = useState(false);
	const timer = useRef<ReturnType<typeof setTimeout>>();
	const longPressed = useRef(false);

	useEffect(() => {
		if (!menu) return;
		const close = () => setMenu(false);
		window.addEventListener("pointerdown", close);
		window.addEventListener("scroll", close, true);
		return () => {
			window.removeEventListener("pointerdown", close);
			window.removeEventListener("scroll", close, true);
		};
	}, [menu]);

	const openMenu = () => {
		haptic(12);
		setMenu(true);
	};

	return (
		<div className="group relative flex items-center">
			<button
				type="button"
				aria-pressed={item.checked}
				onClick={() => {
					if (longPressed.current) {
						longPressed.current = false;
						return;
					}
					haptic(item.checked ? 4 : 8);
					onToggle();
				}}
				onPointerDown={(e) => {
					longPressed.current = false;
					if (e.pointerType === "mouse") return;
					timer.current = setTimeout(() => {
						longPressed.current = true;
						openMenu();
					}, 450);
				}}
				onPointerUp={() => clearTimeout(timer.current)}
				onPointerLeave={() => clearTimeout(timer.current)}
				onPointerCancel={() => clearTimeout(timer.current)}
				onContextMenu={(e) => {
					e.preventDefault();
					openMenu();
				}}
				className="flex min-h-[52px] min-w-0 flex-1 select-none items-center gap-3.5 py-2 pl-4 pr-1 text-left [-webkit-touch-callout:none]"
			>
				<span
					className={cn(
						"grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full transition-colors duration-200",
						item.checked ? "bg-lime" : "border-2 border-ink-3",
					)}
					aria-hidden
				>
					{item.checked && (
						<Check
							className="h-3 w-3 text-on-lime animate-bounce-in"
							strokeWidth={4}
						/>
					)}
				</span>
				<span className="min-w-0 flex-1">
					<span
						className={cn(
							"block break-words text-[16px] font-medium",
							item.checked ? "text-ink-3 line-through" : "text-ink",
						)}
					>
						{item.label}
					</span>
					{item.note && (
						<span className="mt-0.5 line-clamp-2 whitespace-pre-line break-words text-[13px] text-ink-2">
							{item.note}
						</span>
					)}
					{item.category && (
						<span className="mt-0.5 block text-[12px] font-medium text-ink-3">
							{item.category}
						</span>
					)}
				</span>
				{item.unsaved && (
					<CloudOff
						className="h-3 w-3 shrink-0 text-ink-3"
						aria-label="Not saved yet"
					/>
				)}
			</button>
			<button
				type="button"
				aria-label={`Delete ${item.label}`}
				onClick={onDelete}
				className="hidden h-8 w-8 shrink-0 place-items-center rounded-full text-ink-3 opacity-0 transition-opacity hover:bg-well hover:text-expense focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:grid"
			>
				<Trash2 className="h-4 w-4" strokeWidth={2.2} />
			</button>

			<button
				type="button"
				aria-label={`Note and photo of ${item.label}`}
				disabled={item.unsaved}
				onClick={onEdit}
				className="pressable mr-1.5 grid h-12 w-12 shrink-0 place-items-center text-ink-3 hover:text-ink-2 disabled:opacity-40"
			>
				{item.photoURL ? (
					<img
						src={item.photoURL}
						alt=""
						loading="lazy"
						className={cn(
							"h-11 w-11 rounded-xl bg-well object-cover transition-opacity",
							item.checked && "opacity-50",
						)}
					/>
				) : (
					<Info className="h-5 w-5" strokeWidth={2} />
				)}
			</button>

			{menu && (
				<div
					role="menu"
					className="absolute right-3 top-[calc(100%-6px)] z-30 w-44 overflow-hidden rounded-[14px] bg-surface shadow-float animate-pop-in"
					onPointerDown={(e) => e.stopPropagation()}
				>
					<button
						type="button"
						role="menuitem"
						disabled={item.unsaved}
						onClick={() => {
							setMenu(false);
							onEdit();
						}}
						className="flex w-full items-center justify-between px-4 py-3 text-[15px] font-medium text-ink hover:bg-well disabled:opacity-40"
					>
						Edit
						<Pencil className="h-4 w-4 text-ink-2" strokeWidth={2.2} />
					</button>
					<div className="mx-3 h-px bg-line" />
					<button
						type="button"
						role="menuitem"
						onClick={() => {
							setMenu(false);
							onDelete();
						}}
						className="flex w-full items-center justify-between px-4 py-3 text-[15px] font-medium text-expense hover:bg-well"
					>
						Delete
						<Trash2 className="h-4 w-4" strokeWidth={2.2} />
					</button>
				</div>
			)}
		</div>
	);
}
