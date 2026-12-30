import {
	AlignLeft,
	Calendar,
	Check,
	ChevronLeft,
	Delete,
	Hash,
	Loader2,
	Pencil,
	Repeat,
	Split,
	Trash2,
	UserRound,
	X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { makeId } from "../lib/outbox";
import { splitParts, splitValid } from "../lib/split";
import { cn } from "../lib/utils";
import type { Category } from "../models/category";
import { useCategoryStore } from "../stores/category";
import { useCategoryUsageStore } from "../stores/categoryUsage";
import { useHousehold } from "../stores/household";
import {
	deleteTransaction,
	saveTransactions,
	suggestions,
	useLedger,
} from "../stores/ledger";
import { useTagStore } from "../stores/tag";
import { haptic, toast } from "../stores/toast";
import { type ComposerState, ui, useUi } from "../stores/ui";
import { useUserStore } from "../stores/user";
import { categoryTitle, Dates, Money } from "../ui/format";
import {
	AmountView,
	CategoryAvatar,
	PrimaryButton,
	RoundIcon,
} from "../ui/kit";
import { Sheet } from "../ui/Sheet";

/**
 * Two steps, like a payments app (ported from iOS `ComposerView`): amount on a
 * big keypad, then the details. Editing opens on the details; tapping the
 * amount goes back. The physical keyboard works on the keypad too.
 */
export default function Composer() {
	const composer = useUi((s) => s.composer);
	return (
		<Sheet
			open={!!composer}
			onOpenChange={(open) => !open && ui.closeComposer()}
			title={composer?.editing ? "Edit transaction" : "New transaction"}
			height="large"
		>
			{composer && <ComposerBody composer={composer} />}
		</Sheet>
	);
}

const typeLabel = (t: "expense" | "earning") =>
	t === "expense" ? "Expense" : "Income";

export const Keypad = {
	value: (text: string) => Number(text.replace(",", ".")) || 0,
	text(value: number) {
		const r = Math.round(value * 100) / 100;
		return Number.isInteger(r) ? String(r) : r.toFixed(2).replace(".", ",");
	},
	grouped: (digits: string) =>
		/^\d+$/.test(digits)
			? new Intl.NumberFormat("de-DE").format(Number(digits))
			: digits,
	press(text: string, key: string) {
		if (key === "⌫") return text.slice(0, -1);
		if (key === ",") return text.includes(",") ? text : `${text || "0"},`;
		const parts = text.split(",");
		if (parts.length === 2 && parts[1].length >= 2) return text;
		if (parts.length === 1 && parts[0].length >= 7) return text;
		return text === "0" ? key : text + key;
	},
};

/** Categories of a type, most used first (like iOS `categories(for:)`). */
export function useCategoriesFor(type: "expense" | "earning") {
	const categories = useCategoryStore((s) => s.categories);
	const usage = useCategoryUsageStore((s) => s.counts);
	return useMemo(
		() =>
			categories
				.filter((c) => c.type === type)
				.sort(
					(a, b) =>
						(usage[b.id] ?? 0) - (usage[a.id] ?? 0) ||
						categoryTitle(a).localeCompare(categoryTitle(b)),
				),
		[categories, usage, type],
	);
}

function ComposerBody({ composer }: { composer: ComposerState }) {
	const editing = composer.editing ?? null;
	const [step, setStep] = useState<"amount" | "details">(
		editing || composer.startOnDetails ? "details" : "amount",
	);
	const [type, setType] = useState(editing?.type ?? composer.type);
	const [amountText, setAmountText] = useState(
		editing ? Keypad.text(editing.amount) : "",
	);
	const [categoryId, setCategoryId] = useState<string | null>(
		editing?.category ?? null,
	);
	const [note, setNote] = useState(editing?.description ?? "");
	const [date, setDate] = useState(
		editing ? Dates.parse(editing.date) : new Date(),
	);
	const [tagId, setTagId] = useState<string | null>(editing?.tag ?? null);
	const [repeatMonthly, setRepeatMonthly] = useState(false);
	const members = useHousehold((s) => s.members);
	const me = useUserStore((s) => s.user?.uid);
	/** Empty = shared. */
	const [paidBy, setPaidBy] = useState(
		editing ? (editing.paidBy ?? "") : (me ?? ""),
	);
	/** Split mode: the other categories with their typed amounts. */
	const [others, setOthers] = useState<
		{ category: string; text: string }[] | null
	>(null);
	const [saving, setSaving] = useState(false);
	const [noteFocused, setNoteFocused] = useState(false);

	const amount = Keypad.value(amountText);
	const categories = useCategoriesFor(type);
	const allCategories = useCategoryStore((s) => s.categories);
	const tags = useTagStore((s) => s.tags);
	// Re-render suggestions when the ledger changes.
	useLedger((s) => s.byYear);

	const parts =
		others && categoryId
			? splitParts(
					amount,
					others.map((o) => ({
						category: o.category,
						amount: Keypad.value(o.text),
					})),
					categoryId,
				)
			: null;
	const valid =
		!!categoryId && amount > 0 && (!others || (!!parts && splitValid(parts)));
	const canSplit = type === "expense" && !editing?.splitId;

	const pick = (id: string) => {
		haptic(5);
		if (!others || !categoryId) return setCategoryId(id);
		if (id === categoryId) {
			// The first part goes away: the next one takes its place.
			setCategoryId(others[0]?.category ?? null);
			setOthers(others.slice(1));
		} else if (others.some((o) => o.category === id))
			setOthers(others.filter((o) => o.category !== id));
		else setOthers([...others, { category: id, text: "" }]);
	};

	const switchType = (next: "expense" | "earning") => {
		if (next === type) return;
		setOthers(null);
		haptic(5);
		setType(next);
		if (
			categoryId &&
			allCategories.find((c) => c.id === categoryId)?.type !== next
		)
			setCategoryId(null);
	};

	// Physical keyboard on the amount step.
	useEffect(() => {
		if (step !== "amount") return;
		const onKey = (e: KeyboardEvent) => {
			if (e.metaKey || e.ctrlKey || e.altKey) return;
			if (/^\d$/.test(e.key)) setAmountText((t) => Keypad.press(t, e.key));
			else if (e.key === "," || e.key === ".")
				setAmountText((t) => Keypad.press(t, ","));
			else if (e.key === "Backspace")
				setAmountText((t) => Keypad.press(t, "⌫"));
			else if (e.key === "Enter" && Keypad.value(amountText) > 0)
				setStep("details");
			else return;
			e.preventDefault();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [step, amountText]);

	const save = async () => {
		if (!valid || !categoryId || saving) return;
		setSaving(true);
		const isEditing = !!editing;
		const done = isEditing ? "Saved" : `${typeLabel(type)} added`;
		ui.closeComposer();
		try {
			const splitId = parts ? makeId() : editing?.splitId;
			const { alert, delivery } = await saveTransactions(
				(parts ?? [{ category: categoryId, amount }]).map((part) => ({
					date: Dates.iso(date),
					month: "",
					year: "",
					amount: part.amount,
					description: note.trim(),
					category: part.category,
					type,
					tag: tagId ?? undefined,
					recurringId: editing?.recurringId,
					createdAt: editing?.createdAt ?? Date.now(),
					// Unknown household (never loaded): let the server decide.
					paidBy: members.length ? paidBy || null : editing?.paidBy,
					splitId,
				})),
				editing,
				repeatMonthly && !parts,
			);
			if (delivery === "waiting") {
				haptic(10);
				toast.info("Saved here. It syncs when you're back online.");
			} else if (alert) {
				haptic([10, 40, 10]);
				alert.over ? toast.error(alert.message) : toast.info(alert.message);
			} else {
				haptic(10);
				toast.success(done);
			}
		} catch {
			// saveTransactions already rolled back and told the user.
		}
	};

	if (step === "amount")
		return (
			<div className="flex flex-1 flex-col overflow-y-auto px-5 pb-[max(12px,env(safe-area-inset-bottom))] animate-fade-in">
				<div className="flex items-center justify-between pt-3">
					<RoundIcon
						icon={X}
						size={44}
						label="Close"
						onClick={ui.closeComposer}
					/>
					<TypeToggle type={type} onChange={switchType} />
					<span className="w-11" />
				</div>

				<div className="flex flex-1 items-center py-3">
					<div className="flex w-full flex-col items-center gap-2.5 rounded-[32px] bg-surface px-5 py-[30px]">
						<AmountDisplay text={amountText} type={type} />
						<p className="text-[15px] font-medium text-ink-2">
							{type === "expense"
								? "How much did you spend?"
								: "How much came in?"}
						</p>
					</div>
				</div>

				<div className="flex gap-2">
					{[5, 10, 20, 50, 100].map((n) => (
						<button
							key={n}
							type="button"
							onClick={() => {
								haptic(5);
								setAmountText(Keypad.text(amount + n));
							}}
							className="pressable h-[38px] flex-1 rounded-full bg-surface text-[15px] font-semibold text-ink"
						>
							+{n}
						</button>
					))}
				</div>

				<div className="mt-3.5 grid grid-cols-3 gap-2.5">
					{["1", "2", "3", "4", "5", "6", "7", "8", "9", ",", "0", "⌫"].map(
						(key) => (
							<button
								key={key}
								type="button"
								aria-label={key === "⌫" ? "Delete" : key}
								onClick={() => {
									haptic(4);
									setAmountText((t) => Keypad.press(t, key));
								}}
								onContextMenu={(e) => {
									if (key !== "⌫") return;
									e.preventDefault();
									setAmountText("");
								}}
								className="pressable grid h-[58px] place-items-center rounded-full bg-surface text-[28px] font-medium text-ink"
							>
								{key === "⌫" ? (
									<Delete className="h-6 w-6" strokeWidth={2} />
								) : (
									key
								)}
							</button>
						),
					)}
				</div>

				<PrimaryButton
					className="mt-3.5"
					disabled={amount <= 0}
					onClick={() => {
						haptic(6);
						setStep("details");
					}}
				>
					{editing ? "Done" : "Continue"}
				</PrimaryButton>
			</div>
		);

	const hits = noteFocused ? suggestions(note, type) : [];
	const day = date.getDate();
	const today = new Date();
	const yesterday = new Date(Date.now() - 86_400_000);

	return (
		<div className="flex min-h-0 flex-1 flex-col animate-fade-in">
			<div className="flex items-center justify-between px-5 pb-3 pt-3">
				<RoundIcon
					icon={ChevronLeft}
					size={44}
					label="Back to amount"
					onClick={() => setStep("amount")}
				/>
				<h2 className="text-[18px] font-semibold">
					{editing ? "Edit" : "New"} {typeLabel(type).toLowerCase()}
				</h2>
				<RoundIcon
					icon={X}
					size={44}
					label="Close"
					onClick={ui.closeComposer}
				/>
			</div>

			<div className="flex-1 space-y-3.5 overflow-y-auto px-5 pb-5">
				<button
					type="button"
					onClick={() => setStep("amount")}
					className="pressable flex w-full items-center justify-between rounded-card bg-surface p-[18px] text-left"
				>
					<span className="flex flex-col gap-1">
						<span className="text-[14px] font-medium text-ink-2">
							{type === "expense" ? "You spent" : "You received"}
						</span>
						<AmountView value={amount} size={32} />
					</span>
					<span className="grid h-10 w-10 place-items-center rounded-full bg-well text-ink-2">
						<Pencil className="h-4 w-4" strokeWidth={2.4} />
					</span>
				</button>

				<div className="rounded-card bg-surface p-[18px]">
					<div className="mb-3.5 flex items-center justify-between">
						<p className="text-[15px] font-semibold">
							{others ? "Categories" : "Category"}
						</p>
						{canSplit && (
							<button
								type="button"
								aria-pressed={!!others}
								onClick={() => {
									haptic(5);
									setOthers(others ? null : []);
								}}
								className={cn(
									"pressable flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold",
									others ? "bg-lime text-on-lime" : "bg-well text-ink",
								)}
							>
								<Split className="h-3.5 w-3.5" strokeWidth={2.6} />
								Split
							</button>
						)}
					</div>
					{categories.length === 0 && (
						<p className="text-[14px] text-ink-2">
							No {typeLabel(type).toLowerCase()} categories yet. Add them from
							Profile → Categories.
						</p>
					)}
					<div className="grid grid-cols-4 gap-x-1.5 gap-y-3.5 sm:grid-cols-5">
						{categories.map((c) => (
							<CategoryOption
								key={c.id}
								category={c}
								selected={
									categoryId === c.id ||
									!!others?.some((o) => o.category === c.id)
								}
								onSelect={() => pick(c.id)}
							/>
						))}
					</div>
				</div>

				{others && (
					<div className="rounded-card bg-surface p-[18px]">
						{!parts || parts.length < 2 ? (
							<p className="text-[14px] text-ink-2">
								Choose two or more categories, then type how much went to each.
							</p>
						) : (
							parts.map((part, i) => (
								<div
									key={part.category}
									className="flex items-center gap-3 py-1.5"
								>
									<CategoryAvatar
										category={allCategories.find((c) => c.id === part.category)}
										size={34}
									/>
									<span className="min-w-0 flex-1 truncate text-[15px] font-medium">
										{categoryTitle(
											allCategories.find((c) => c.id === part.category),
										)}
									</span>
									{i === 0 ? (
										<span
											className={cn(
												"num text-[16px] font-semibold",
												part.amount <= 0 && "text-expense",
											)}
											title="What the others leave"
										>
											{Money.format(part.amount)}
										</span>
									) : (
										<span className="flex h-10 items-center gap-1 rounded-full bg-well px-3.5">
											<span className="text-ink-3">€</span>
											<input
												inputMode="decimal"
												aria-label={`Amount for ${categoryTitle(allCategories.find((c) => c.id === part.category))}`}
												placeholder="0"
												value={others[i - 1].text}
												onChange={(e) => {
													const text = typedAmount(e.target.value);
													setOthers(
														others.map((o, n) =>
															n === i - 1 ? { ...o, text } : o,
														),
													);
												}}
												className="num w-20 bg-transparent text-right text-[16px] font-semibold text-ink outline-none placeholder:text-ink-3"
											/>
										</span>
									)}
								</div>
							))
						)}
					</div>
				)}

				<div className="rounded-card bg-surface py-1 text-[16px] font-medium">
					<Row icon={AlignLeft}>
						<input
							value={note}
							onChange={(e) => setNote(e.target.value)}
							onFocus={() => setNoteFocused(true)}
							onBlur={() => setTimeout(() => setNoteFocused(false), 150)}
							onKeyDown={(e) =>
								e.key === "Enter" && (e.target as HTMLInputElement).blur()
							}
							placeholder="Description"
							autoComplete="off"
							enterKeyHint="done"
							className="h-full w-full bg-transparent text-ink outline-none placeholder:text-ink-3"
						/>
					</Row>
					{hits.length > 0 && (
						<div className="scrollbar-hide flex gap-2 overflow-x-auto px-4 pb-2.5 animate-fade-in">
							{hits.map((hit) => (
								<button
									key={hit.text}
									type="button"
									onMouseDown={(e) => e.preventDefault()}
									onClick={() => {
										haptic(5);
										setNote(hit.text);
										setCategoryId(hit.category);
										if (amount <= 0) setAmountText(Keypad.text(hit.amount));
										setNoteFocused(false);
									}}
									className="pressable flex h-[34px] shrink-0 items-center gap-1.5 rounded-full bg-well pl-1.5 pr-3 text-[14px] font-medium"
								>
									<CategoryAvatar
										category={allCategories.find((c) => c.id === hit.category)}
										size={22}
									/>
									<span className="max-w-[160px] truncate">{hit.text}</span>
									<span className="num text-ink-3">
										{Money.compact(hit.amount)}
									</span>
								</button>
							))}
						</div>
					)}
					<Divider />
					<Row icon={Calendar}>
						<div className="flex w-full items-center gap-2">
							<QuickDate
								label="Today"
								selected={sameDay(date, today)}
								onClick={() => setDate(new Date())}
							/>
							<QuickDate
								label="Yesterday"
								selected={sameDay(date, yesterday)}
								onClick={() => setDate(yesterday)}
							/>
							<input
								type="date"
								value={Dates.iso(date)}
								onChange={(e) =>
									e.target.value && setDate(Dates.parse(e.target.value))
								}
								className="ml-auto rounded-full bg-well px-3 py-1 text-[14px] font-medium text-ink outline-none"
							/>
						</div>
					</Row>
					<Divider />
					<Row icon={Hash}>
						<select
							value={tagId ?? ""}
							onChange={(e) => setTagId(e.target.value || null)}
							className={cn(
								"h-full w-full appearance-none bg-transparent outline-none",
								tagId ? "text-ink" : "text-ink-3",
							)}
						>
							<option value="">Add a tag</option>
							{tags.map((t) => (
								<option key={t.id} value={t.id}>
									{t.name}
								</option>
							))}
						</select>
					</Row>
					{members.length > 1 && (
						<>
							<Divider />
							<Row icon={UserRound}>
								<div className="flex w-full items-center gap-2">
									<span className="flex-1 truncate text-ink">
										{type === "expense" ? "Paid by" : "Received by"}
									</span>
									{[...members, { uid: "", name: "Shared" }].map((m) => (
										<QuickDate
											key={m.uid}
											label={m.name}
											selected={paidBy === m.uid}
											onClick={() => setPaidBy(m.uid)}
										/>
									))}
								</div>
							</Row>
						</>
					)}
					{!editing && !others && (
						<>
							<Divider />
							<Row icon={Repeat}>
								<div className="flex w-full items-center justify-between gap-3">
									<span className="flex flex-col">
										<span className="text-ink">Repeat monthly</span>
										<span className="text-[12px] font-normal text-ink-2">
											On day {day} of every month
										</span>
									</span>
									<Toggle
										on={repeatMonthly}
										onChange={setRepeatMonthly}
										label="Repeat monthly"
									/>
								</div>
							</Row>
						</>
					)}
				</div>

				{editing && (
					<button
						type="button"
						onClick={() => {
							// No confirm: the toast offers Undo for a few seconds instead.
							ui.closeComposer();
							deleteTransaction(editing);
						}}
						className="pressable flex h-[52px] w-full items-center justify-center gap-2 rounded-full bg-expense/10 text-[16px] font-semibold text-expense"
					>
						<Trash2 className="h-[18px] w-[18px]" strokeWidth={2.2} />
						Delete transaction
					</button>
				)}
			</div>

			<div className="bg-canvas px-5 pb-[max(12px,env(safe-area-inset-bottom))] pt-2.5">
				<PrimaryButton disabled={!valid || saving} onClick={save}>
					{saving ? (
						<Loader2 className="h-5 w-5 animate-spin" />
					) : editing ? (
						"Save changes"
					) : (
						`Add ${typeLabel(type).toLowerCase()}`
					)}
				</PrimaryButton>
			</div>
		</div>
	);
}

/** What the keypad allows, for a plain text field. */
const typedAmount = (raw: string) => {
	const [whole, ...rest] = raw
		.replace(/\./g, ",")
		.replace(/[^\d,]/g, "")
		.split(",");
	return rest.length
		? `${whole.slice(0, 7)},${rest.join("").slice(0, 2)}`
		: whole.slice(0, 7);
};

const sameDay = (a: Date, b: Date) => Dates.iso(a) === Dates.iso(b);

function TypeToggle({
	type,
	onChange,
}: {
	type: "expense" | "earning";
	onChange: (t: "expense" | "earning") => void;
}) {
	return (
		<div className="flex gap-1 rounded-full bg-surface p-1">
			{(["expense", "earning"] as const).map((option) => (
				<button
					key={option}
					type="button"
					onClick={() => onChange(option)}
					className={cn(
						"h-[38px] rounded-full px-[18px] text-[15px] font-semibold transition-colors duration-200",
						type === option ? "bg-lime text-on-lime" : "text-ink-2",
					)}
				>
					{typeLabel(option)}
				</button>
			))}
		</div>
	);
}

function AmountDisplay({
	text,
	type,
}: {
	text: string;
	type: "expense" | "earning";
}) {
	const [wholeRaw, cents] = text.split(",");
	const whole = Keypad.grouped(wholeRaw || "0");
	const hasComma = text.includes(",");
	return (
		<div
			className="num flex max-w-full items-baseline overflow-hidden whitespace-nowrap font-semibold"
			style={{ fontSize: "clamp(36px, 13vw, 54px)", letterSpacing: "-1.4px" }}
		>
			<span className="text-ink-3">{type === "expense" ? "−" : "+"}</span>
			<span className="mr-1 text-ink-3" style={{ fontSize: "0.63em" }}>
				€
			</span>
			<span className={text ? "text-ink" : "text-ink-3"}>{whole}</span>
			{hasComma && <span className="text-ink">,{cents}</span>}
			<span className="mx-[3px] inline-block h-[0.85em] w-[3px] translate-y-[0.1em] animate-blink rounded-full bg-lime" />
			{!hasComma && <span className="text-ink-3/60">,00</span>}
		</div>
	);
}

function CategoryOption({
	category,
	selected,
	onSelect,
}: {
	category: Category;
	selected: boolean;
	onSelect: () => void;
}) {
	return (
		<button
			type="button"
			onClick={onSelect}
			aria-pressed={selected}
			className="pressable flex flex-col items-center gap-[7px] pt-1"
		>
			<span className="relative">
				<CategoryAvatar category={category} size={52} />
				<span
					className={cn(
						"absolute -inset-1 rounded-full ring-[2.5px] transition-colors",
						selected ? "ring-ink" : "ring-transparent",
					)}
				/>
				{selected && (
					<span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-lime text-on-lime animate-bounce-in">
						<Check className="h-3 w-3" strokeWidth={4} />
					</span>
				)}
			</span>
			<span
				className={cn(
					"w-full truncate text-center text-[12px]",
					selected ? "font-semibold text-ink" : "font-medium text-ink-2",
				)}
			>
				{categoryTitle(category)}
			</span>
		</button>
	);
}

function Row({
	icon: Icon,
	children,
}: {
	icon: typeof Calendar;
	children: React.ReactNode;
}) {
	return (
		<div className="flex min-h-14 items-center gap-3.5 px-4">
			<Icon
				className="h-[18px] w-[22px] shrink-0 text-ink-2"
				strokeWidth={2.2}
			/>
			{children}
		</div>
	);
}

const Divider = () => <div className="ml-[52px] h-px bg-line" />;

function QuickDate({
	label,
	selected,
	onClick,
}: {
	label: string;
	selected: boolean;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			onClick={() => {
				haptic(5);
				onClick();
			}}
			className={cn(
				"h-[30px] rounded-full px-[11px] text-[13px] font-semibold",
				selected ? "bg-lime text-on-lime" : "bg-well text-ink",
			)}
		>
			{label}
		</button>
	);
}

export function Toggle({
	on,
	onChange,
	label,
}: {
	on: boolean;
	onChange: (on: boolean) => void;
	/** Accessible name when no visible label sits next to it. */
	label?: string;
}) {
	return (
		<button
			type="button"
			role="switch"
			aria-checked={on}
			aria-label={label}
			onClick={() => {
				haptic(5);
				onChange(!on);
			}}
			className={cn(
				"relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors duration-200",
				on ? "bg-income" : "bg-chip",
			)}
		>
			<span
				className={cn(
					"absolute left-0 top-[2px] h-[27px] w-[27px] rounded-full bg-white shadow-[0_3px_8px_rgb(0_0_0/0.15)] transition-transform duration-200",
					on ? "translate-x-[22px]" : "translate-x-[2px]",
				)}
			/>
		</button>
	);
}
