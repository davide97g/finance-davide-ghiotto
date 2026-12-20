import * as Dialog from "@radix-ui/react-dialog";
import {
	Check,
	ChevronRight,
	CloudOff,
	ListChecks,
	Pencil,
	Plus,
	ShoppingCart,
	Trash2,
} from "lucide-react";
import {
	type FormEvent,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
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

/**
 * Groceries and to-dos (`ListsView.swift`), the lists used in a shop with bad
 * signal: every tick lands at once and the write follows behind it.
 */
type Kind = "groceries" | "todo";

const KINDS: { value: Kind; title: string; placeholder: string }[] = [
	{ value: "groceries", title: "Groceries", placeholder: "Add an item…" },
	{ value: "todo", title: "To-do", placeholder: "Add a task…" },
];

const STORAGE_KEY = "lists.kind";

const isKind = (v: string | null): v is Kind =>
	v === "groceries" || v === "todo";

/** The hook plus rename, which it doesn't do: a PUT with the whole row. */
function useList<T extends ChecklistRecord>(
	source: ChecklistSource<T> & { update(row: T): Promise<boolean> },
) {
	const list = useChecklist<T>(source);
	/** Labels renamed here; our own write doesn't come back over the change feed. */
	const [renamed, setRenamed] = useState<Record<string, string>>({});

	// Once the server says the same thing (or the row is gone), let it go.
	useEffect(() => {
		const stale = Object.keys(renamed).filter((id) => {
			const row = list.items.find((i) => i.id === id);
			return !row || row.label === renamed[id];
		});
		if (!stale.length) return;
		setRenamed((r) => {
			const next = { ...r };
			for (const id of stale) delete next[id];
			return next;
		});
	}, [list.items, renamed]);

	// The hook reports failed writes; the app's toast says it.
	const { error, dismissError } = list;
	useEffect(() => {
		if (!error) return;
		toast.error(error);
		dismissError();
	}, [error, dismissError]);

	const items = useMemo(
		() =>
			list.items.map((i) =>
				renamed[i.id] !== undefined ? { ...i, label: renamed[i.id] } : i,
			),
		[list.items, renamed],
	);

	const rename = useCallback(
		(item: ChecklistItemView, label: string) => {
			const { unsaved: _unsaved, ...row } = item;
			const previous = renamed[item.id];
			setRenamed((r) => ({ ...r, [item.id]: label }));
			source.update({ ...row, label } as unknown as T).catch(() => {
				setRenamed((r) => {
					const next = { ...r };
					if (previous === undefined) delete next[item.id];
					else next[item.id] = previous;
					return next;
				});
				toast.error("Couldn't rename that — try again.");
			});
		},
		[source, renamed],
	);

	return { ...list, items, rename };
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
	const [renaming, setRenaming] = useState<ChecklistItemView | null>(null);
	const input = useRef<HTMLInputElement>(null);

	const select = (next: Kind) => {
		if (next === kind) return;
		haptic(5);
		localStorage.setItem(STORAGE_KEY, next);
		setParams({ list: next }, { replace: true });
	};

	const open = list.items.filter((i) => !i.checked);
	const done = list.items.filter((i) => i.checked);

	const add = (event?: FormEvent) => {
		event?.preventDefault();
		const label = text.trim();
		if (!label) return;
		haptic(6);
		list.add(label).catch(() => undefined);
		setText("");
		input.current?.focus(); // keep the keyboard up for the next item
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
					<input
						ref={input}
						value={text}
						onChange={(e) => setText(e.target.value)}
						placeholder={meta.placeholder}
						aria-label={meta.placeholder}
						enterKeyHint="done"
						className="h-[50px] min-w-0 flex-1 rounded-full bg-surface px-[18px] text-[16px] text-ink outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-lime"
					/>
					<button
						type="submit"
						aria-label="Add"
						disabled={!text.trim()}
						// Keep focus in the field so the keyboard stays up on phones.
						onPointerDown={(e) => e.preventDefault()}
						className="pressable grid h-[50px] w-[50px] shrink-0 place-items-center rounded-full bg-lime text-on-lime disabled:opacity-50"
					>
						<Plus className="h-5 w-5" strokeWidth={3} />
					</button>
				</form>
			</div>

			<div className="mt-3 flex flex-col gap-2.5 pb-6">
				{list.items.length === 0 && (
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
						onToggle={list.toggle}
						onRename={setRenaming}
						onDelete={list.remove}
					/>
				)}

				{done.length > 0 && (
					<section>
						<div className="flex items-center justify-between px-4 pb-1.5 pt-2 text-[12px] font-semibold tracking-[0.04em] text-ink-3">
							<button
								type="button"
								aria-expanded={showDone}
								onClick={() => setShowDone((s) => !s)}
								className="flex items-center gap-1.5 hover:text-ink-2"
							>
								DONE · {done.length}
								<ChevronRight
									className={cn(
										"h-3.5 w-3.5 transition-transform duration-200",
										showDone && "rotate-90",
									)}
									strokeWidth={2.8}
								/>
							</button>
							<button
								type="button"
								onClick={clearDone}
								className="text-expense hover:opacity-80"
							>
								Clear
							</button>
						</div>
						{showDone && (
							<ItemGroup
								items={done}
								onToggle={list.toggle}
								onRename={setRenaming}
								onDelete={list.remove}
							/>
						)}
					</section>
				)}
			</div>

			<RenameDialog
				item={renaming}
				onClose={() => setRenaming(null)}
				onSave={(item, label) => list.rename(item, label)}
			/>
		</Page>
	);
}

function ItemGroup({
	items,
	onToggle,
	onRename,
	onDelete,
}: {
	items: ChecklistItemView[];
	onToggle: (item: ChecklistItemView) => void;
	onRename: (item: ChecklistItemView) => void;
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
						onRename={() => onRename(item)}
						onDelete={() => onDelete(item)}
					/>
				</div>
			))}
		</div>
	);
}

/**
 * Tap ticks. Long-press or right-click opens Rename / Delete (iOS context
 * menu); on a desktop a trash button shows on hover in place of the swipe.
 */
function ItemRow({
	item,
	onToggle,
	onRename,
	onDelete,
}: {
	item: ChecklistItemView & { category?: string };
	onToggle: () => void;
	onRename: () => void;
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
				className="flex min-h-[52px] min-w-0 flex-1 select-none items-center gap-3.5 py-1.5 pl-4 pr-3 text-left [-webkit-touch-callout:none]"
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
				className="mr-2 hidden h-8 w-8 shrink-0 place-items-center rounded-full text-ink-3 opacity-0 transition-opacity hover:bg-well hover:text-expense focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:grid"
			>
				<Trash2 className="h-4 w-4" strokeWidth={2.2} />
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
							onRename();
						}}
						className="flex w-full items-center justify-between px-4 py-3 text-[15px] font-medium text-ink hover:bg-well disabled:opacity-40"
					>
						Rename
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

/** The iOS "Rename" alert: one field, Cancel / Save. */
function RenameDialog({
	item,
	onClose,
	onSave,
}: {
	item: ChecklistItemView | null;
	onClose: () => void;
	onSave: (item: ChecklistItemView, label: string) => void;
}) {
	const [value, setValue] = useState("");
	useEffect(() => {
		if (item) setValue(item.label);
	}, [item]);

	const save = (event?: FormEvent) => {
		event?.preventDefault();
		const label = value.trim();
		if (item && label && label !== item.label) onSave(item, label);
		onClose();
	};

	return (
		<Dialog.Root open={!!item} onOpenChange={(o) => !o && onClose()}>
			<Dialog.Portal>
				<Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 data-[state=open]:animate-fade-in" />
				<Dialog.Content
					aria-describedby={undefined}
					className="fixed left-1/2 top-1/2 z-50 w-[300px] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[22px] bg-surface text-center text-ink shadow-float outline-none data-[state=open]:animate-pop-in"
				>
					<form onSubmit={save}>
						<div className="px-5 pb-4 pt-5">
							<Dialog.Title className="text-[17px] font-semibold">
								Rename
							</Dialog.Title>
							<input
								// biome-ignore lint/a11y/noAutofocus: the dialog exists to type a name
								autoFocus
								value={value}
								onChange={(e) => setValue(e.target.value)}
								placeholder="Name"
								aria-label="Name"
								className="mt-3 h-11 w-full rounded-xl bg-well px-3.5 text-[16px] text-ink outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-lime"
							/>
						</div>
						<div className="grid grid-cols-2 border-t border-line text-[17px]">
							<button
								type="button"
								onClick={onClose}
								className="h-12 text-ink-2 hover:bg-well"
							>
								Cancel
							</button>
							<button
								type="submit"
								disabled={!value.trim()}
								className="h-12 border-l border-line font-semibold text-ink hover:bg-well disabled:text-ink-3"
							>
								Save
							</button>
						</div>
					</form>
				</Dialog.Content>
			</Dialog.Portal>
		</Dialog.Root>
	);
}
