import {
	BadgeCheck,
	ChevronLeft,
	Download,
	EyeOff,
	Inbox as InboxIcon,
	Link2,
	Loader2,
	RotateCcw,
	Tag as TagIcon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Bank, type BankMovement } from "../../api/bank";
import { onCollectionChange } from "../../api/realtime";
import { Toggle, useCategoriesFor } from "../../app/Composer";
import {
	adoptTransaction,
	BankName,
	errorText,
} from "../../features/bank/store";
import { cn } from "../../lib/utils";
import { useCategoryStore } from "../../stores/category";
import { useTagStore } from "../../stores/tag";
import { haptic, toast } from "../../stores/toast";
import { categoryEmoji, categoryTitle, tint } from "../../ui/format";
import {
	CategoryAvatar,
	EmptyState,
	PrimaryButton,
	RoundIcon,
	Segmented,
} from "../../ui/kit";
import { Sheet } from "../../ui/Sheet";
import {
	amountText,
	dayMedium,
	dayShort,
	eur,
	foreignText,
	memo,
	payee,
} from "./format";

/**
 * The inbox of BankView.swift (`InboxView`): new bank movements to import,
 * link to a hand-typed match, or dismiss; dismissed ones can be restored.
 * Swipe actions become visible buttons on the web.
 */
export default function Inbox({
	onBack,
	onChanged,
}: {
	onBack: () => void;
	/** Something moved: the page re-reads the status and the month. */
	onChanged: () => void;
}) {
	const [showDismissed, setShowDismissed] = useState(false);
	const [rows, setRows] = useState<BankMovement[] | null>(null);
	const [busy, setBusy] = useState<Record<string, true>>({});
	const [importing, setImporting] = useState<BankMovement | null>(null);

	const load = useCallback(async () => {
		try {
			setRows(await Bank.movements(showDismissed ? "dismissed" : "new"));
		} catch (error) {
			toast.error(errorText(error));
			setRows((r) => r ?? []);
		}
	}, [showDismissed]);

	useEffect(() => {
		setRows(null);
		void load();
		return onCollectionChange("bank", () => void load());
	}, [load]);

	const drop = (ids: string[]) =>
		setRows((r) => r?.filter((m) => !ids.includes(m.id)) ?? r);

	const run = async (ids: string[], action: () => Promise<unknown>) => {
		setBusy((b) => ({
			...b,
			...Object.fromEntries(ids.map((i) => [i, true])),
		}));
		try {
			await action();
			haptic(10);
			drop(ids);
			onChanged();
		} catch (error) {
			toast.error(errorText(error));
		} finally {
			setBusy((b) => {
				const next = { ...b };
				for (const id of ids) delete next[id];
				return next;
			});
		}
	};

	const setStatus = (ids: string[], status: "new" | "dismissed") =>
		run(ids, () => Bank.setStatus(ids, status));

	const list = rows ?? [];

	return (
		<div className="flex flex-col gap-[18px] text-left animate-fade-in">
			<div className="flex items-center justify-between">
				<RoundIcon icon={ChevronLeft} size={40} label="Back" onClick={onBack} />
				{!showDismissed && list.length > 1 && (
					<button
						type="button"
						onClick={() => {
							if (window.confirm(`Dismiss all ${list.length} movements?`))
								void setStatus(
									list.map((m) => m.id),
									"dismissed",
								);
						}}
						className="pressable h-10 rounded-full bg-surface px-4 text-[15px] font-semibold text-expense"
					>
						Dismiss all
					</button>
				)}
			</div>
			<div className="flex items-center justify-between gap-3">
				<h1 className="text-[30px] font-semibold tracking-[-0.02em] text-ink">
					{showDismissed ? "Dismissed" : "To review"}
				</h1>
				<Segmented
					value={showDismissed ? "dismissed" : "new"}
					onChange={(v) => setShowDismissed(v === "dismissed")}
					options={[
						{ value: "new", label: "To review" },
						{ value: "dismissed", label: "Dismissed" },
					]}
				/>
			</div>

			{rows === null ? (
				<div className="flex justify-center pt-10">
					<Loader2 className="h-5 w-5 animate-spin text-ink-3" />
				</div>
			) : list.length === 0 ? (
				<EmptyState
					icon={showDismissed ? InboxIcon : BadgeCheck}
					title={showDismissed ? "Nothing dismissed" : "All reviewed"}
					message={
						showDismissed
							? "Dismissed movements show up here."
							: "New bank movements land here after each sync."
					}
				/>
			) : (
				<div className="overflow-hidden rounded-card bg-surface">
					{list.map((m, i) => (
						<div key={m.id}>
							{i > 0 && <div className="ml-4 h-px bg-line" />}
							<InboxRow
								movement={m}
								dismissed={showDismissed}
								busy={!!busy[m.id]}
								onOpen={() => {
									haptic(4);
									setImporting(m);
								}}
								onLink={() => {
									const match = m.match;
									if (match) void run([m.id], () => Bank.link(m.id, match.id));
								}}
								onDismiss={() => void setStatus([m.id], "dismissed")}
								onRestore={() => void setStatus([m.id], "new")}
							/>
						</div>
					))}
				</div>
			)}

			<ReviewSheet
				movement={importing}
				onClose={() => setImporting(null)}
				onDone={(id) => {
					drop([id]);
					onChanged();
				}}
			/>
		</div>
	);
}

function InboxRow({
	movement: m,
	dismissed,
	busy,
	onOpen,
	onLink,
	onDismiss,
	onRestore,
}: {
	movement: BankMovement;
	dismissed: boolean;
	busy: boolean;
	/** The detail sheet, where it is imported or dismissed. */
	onOpen: () => void;
	onLink: () => void;
	onDismiss: () => void;
	onRestore: () => void;
}) {
	const color = BankName.color(m.aspspName);
	const categories = useCategoryStore((s) => s.categories);
	const suggested = m.suggestedCategory
		? categories.find((c) => c.id === m.suggestedCategory)
		: undefined;
	const matchCategory = m.match
		? categories.find((c) => c.id === m.match?.category)
		: undefined;
	const matchName = m.match
		? m.match.description || categoryTitle(matchCategory) || "entry"
		: "";

	return (
		<div className={cn("px-4 py-3.5", busy && "opacity-50")}>
			<button
				type="button"
				disabled={busy}
				onClick={onOpen}
				className="flex w-full items-center gap-3 text-left transition-opacity active:opacity-70"
			>
				<span
					className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-full text-[16px] font-bold"
					style={{ background: tint(color, 0.14), color }}
					aria-hidden
				>
					{BankName.initial(m.aspspName)}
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
					<span className="mt-[3px] block truncate text-[12px] font-medium text-ink-3">
						{BankName.short(m.aspspName)} · {dayShort(m.date)}
					</span>
				</span>
				<span className="flex shrink-0 flex-col items-end gap-0.5">
					<span
						className={cn(
							"num text-[16px] font-semibold",
							m.type === "earning" ? "text-income" : "text-ink",
						)}
					>
						{amountText(m)}
					</span>
					{foreignText(m) && (
						<span className="text-[11px] font-semibold text-ink-3">
							{foreignText(m)}
						</span>
					)}
				</span>
			</button>
			<div className="mt-3 flex items-center gap-2">
				{dismissed ? (
					<button
						type="button"
						disabled={busy}
						onClick={onRestore}
						className="pressable flex h-[34px] items-center gap-1.5 rounded-full bg-violet-soft px-3 text-[13px] font-semibold text-violet"
					>
						<RotateCcw className="h-3.5 w-3.5" strokeWidth={2.6} />
						Restore
					</button>
				) : (
					<>
						{m.match && (
							<button
								type="button"
								disabled={busy}
								onClick={onLink}
								className="pressable flex h-[34px] min-w-0 items-center gap-1.5 rounded-full bg-lime px-3 text-[13px] font-semibold text-on-lime"
							>
								<Link2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2.6} />
								<span className="truncate">Same as “{matchName}”</span>
							</button>
						)}
						<button
							type="button"
							disabled={busy}
							onClick={onOpen}
							className={cn(
								"pressable flex h-[34px] min-w-0 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold",
								m.match ? "bg-well text-ink" : "bg-lime text-on-lime",
							)}
						>
							{suggested ? (
								<>
									<span>{categoryEmoji(suggested) ?? "•"}</span>
									<span className="max-w-[150px] truncate">
										Import as {categoryTitle(suggested)}
									</span>
								</>
							) : (
								<>
									<Download className="h-3.5 w-3.5" strokeWidth={2.6} />
									Import
								</>
							)}
						</button>
						<span className="flex-1" />
						<button
							type="button"
							disabled={busy}
							onClick={onDismiss}
							aria-label="Dismiss"
							title="Dismiss (e.g. a transfer between your own accounts)"
							className="pressable grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full bg-well text-ink-2 hover:text-ink"
						>
							<EyeOff className="h-4 w-4" strokeWidth={2.4} />
						</button>
					</>
				)}
			</div>
		</div>
	);
}

/**
 * One movement up close: amount, bank, date and the bank's text, with
 * everything that can be done about it. Import takes a category (preselected
 * from the last import of the same payee), description and tag; a dismissed
 * movement can only be restored.
 */
export function ReviewSheet({
	movement,
	onClose,
	onDone,
}: {
	movement: BankMovement | null;
	onClose: () => void;
	onDone: (id: string) => void;
}) {
	return (
		<Sheet
			open={!!movement}
			onOpenChange={(open) => !open && onClose()}
			title={movement ? payee(movement) : "Movement"}
			height="large"
		>
			{movement && (
				<ReviewForm
					key={movement.id}
					movement={movement}
					onClose={onClose}
					onDone={onDone}
				/>
			)}
		</Sheet>
	);
}

function ReviewForm({
	movement: m,
	onClose,
	onDone,
}: {
	movement: BankMovement;
	onClose: () => void;
	onDone: (id: string) => void;
}) {
	const [category, setCategory] = useState<string | null>(m.suggestedCategory);
	const [note, setNote] = useState(payee(m));
	const [tag, setTag] = useState<string | null>(null);
	const [always, setAlways] = useState(false);
	const [saving, setSaving] = useState(false);
	const categories = useCategoriesFor(m.type);
	const tags = useTagStore((s) => s.tags);

	const dismissed = m.status === "dismissed";
	const match = m.match;

	const act = async (action: () => Promise<unknown>, done: string) => {
		if (saving) return;
		setSaving(true);
		try {
			await action();
			haptic(12);
			toast.success(done);
			if (done === "Dismissed") await remember("dismiss");
			if (done === "Imported") await remember("import");
			onDone(m.id);
			onClose();
		} catch (error) {
			toast.error(errorText(error));
			setSaving(false);
		}
	};

	/** Remembers the choice for this payee; the movement itself is done already. */
	const remember = async (action: "import" | "dismiss") => {
		const pattern = m.counterparty?.trim();
		if (!always || !pattern) return;
		try {
			const { applied } = await Bank.saveRule({
				pattern,
				type: m.type,
				action,
				category: action === "import" ? category : null,
				tag: action === "import" ? tag : null,
			});
			toast.success(
				applied ? `Rule saved, ${applied} more handled` : "Rule saved",
			);
		} catch (error) {
			toast.error(`Rule not saved: ${errorText(error)}`);
		}
	};

	const save = () => {
		if (!category) return;
		void act(async () => {
			adoptTransaction(
				await Bank.importMovement(m.id, {
					category,
					description: note.trim(),
					tag,
				}),
			);
		}, "Imported");
	};
	// The server refuses patterns under three characters: they match too much.
	const canRemember = !dismissed && (m.counterparty?.trim().length ?? 0) >= 3;

	return (
		<div className="flex min-h-0 flex-1 flex-col text-left">
			<div className="relative flex h-11 shrink-0 items-center justify-center px-5">
				<button
					type="button"
					onClick={onClose}
					className="absolute left-5 text-[17px] text-ink-2 hover:text-ink"
				>
					Cancel
				</button>
				<p className="max-w-[60%] truncate text-[17px] font-semibold text-ink">
					{payee(m)}
				</p>
			</div>
			<div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6">
				<div className="flex flex-col items-center gap-1.5 pt-2">
					<p
						className={cn(
							"num text-[40px] font-semibold",
							m.type === "earning" ? "text-income" : "text-ink",
						)}
					>
						{amountText(m)}
					</p>
					<p className="text-[13px] font-medium text-ink-2">
						{BankName.short(m.aspspName)} · {dayMedium(m.date)}
					</p>
					{eur(m) === null ? (
						<p className="text-[12px] font-medium text-expense">
							Booked in {m.currency} with no exchange rate yet: the amount is
							imported as is.
						</p>
					) : (
						m.original && (
							<p className="text-[12px] font-medium text-ink-3">
								Paid {foreignText(m)}, imported in euros
							</p>
						)
					)}
				</div>

				<div className="mt-5 rounded-card bg-surface px-[18px] py-3.5">
					<p className="text-[12px] font-medium text-ink-3">From the bank</p>
					<p className="mt-1 select-text break-words text-[15px] text-ink">
						{m.description.trim() || "No description"}
					</p>
				</div>

				{!dismissed && match && (
					<button
						type="button"
						disabled={saving}
						onClick={() => void act(() => Bank.link(m.id, match.id), "Linked")}
						className="pressable mt-3 flex h-11 max-w-full items-center gap-2 rounded-full bg-surface px-4 text-[15px] font-medium text-ink"
					>
						<Link2 className="h-4 w-4 shrink-0" strokeWidth={2.4} />
						<span className="truncate">
							Same as “
							{match.description ||
								categoryTitle(
									categories.find((c) => c.id === match.category),
								) ||
								"entry"}
							”
						</span>
					</button>
				)}

				{!dismissed && (
					<>
						<input
							value={note}
							onChange={(e) => setNote(e.target.value)}
							placeholder="Description"
							aria-label="Description"
							className="mt-5 h-[52px] w-full rounded-full bg-surface px-[18px] text-[16px] text-ink outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-lime"
						/>

						<p className="mt-5 text-[13px] font-semibold text-ink-3">
							Category
						</p>
						<div className="mt-3 grid grid-cols-4 gap-x-2.5 gap-y-3.5">
							{categories.map((c) => {
								const on = category === c.id;
								return (
									<button
										key={c.id}
										type="button"
										aria-pressed={on}
										onClick={() => {
											haptic(4);
											setCategory(c.id);
										}}
										className="pressable flex min-w-0 flex-col items-center gap-1.5"
									>
										<span
											className={cn(
												"rounded-full ring-offset-[3px] ring-offset-canvas transition-shadow",
												on ? "ring-[3px] ring-lime" : "ring-0",
											)}
										>
											<CategoryAvatar category={c} size={50} />
										</span>
										<span
											className={cn(
												"w-full truncate text-center text-[12px]",
												on
													? "font-semibold text-ink"
													: "font-medium text-ink-2",
											)}
										>
											{categoryTitle(c)}
										</span>
									</button>
								);
							})}
						</div>

						{tags.length > 0 && (
							<label className="pressable relative mt-5 inline-flex h-11 items-center gap-2 rounded-full bg-surface px-4 text-[15px] font-medium text-ink">
								<TagIcon className="h-4 w-4 text-ink-2" strokeWidth={2.4} />
								{tags.find((t) => t.id === tag)?.name ?? "Add a tag"}
								<select
									aria-label="Tag"
									value={tag ?? ""}
									onChange={(e) => setTag(e.target.value || null)}
									className="absolute inset-0 cursor-pointer opacity-0"
								>
									<option value="">No tag</option>
									{tags.map((t) => (
										<option key={t.id} value={t.id}>
											{t.name}
										</option>
									))}
								</select>
							</label>
						)}
					</>
				)}
			</div>
			<div className="shrink-0 px-5 pb-[max(12px,env(safe-area-inset-bottom))] pt-2">
				{canRemember && (
					<div className="flex items-center justify-between gap-3 pb-3">
						<span className="min-w-0 truncate text-[15px] font-medium text-ink">
							Always do this for “{m.counterparty?.trim()}”
						</span>
						<Toggle
							on={always}
							onChange={setAlways}
							label="Always do this for this payee"
						/>
					</div>
				)}
				{dismissed ? (
					<PrimaryButton
						disabled={saving}
						onClick={() =>
							void act(() => Bank.setStatus([m.id], "new"), "Back in To review")
						}
					>
						Restore
					</PrimaryButton>
				) : (
					<div className="flex gap-2.5">
						<PrimaryButton
							className="flex-1 bg-surface text-ink"
							disabled={saving}
							onClick={() =>
								void act(() => Bank.setStatus([m.id], "dismissed"), "Dismissed")
							}
						>
							Dismiss
						</PrimaryButton>
						<PrimaryButton
							className="flex-1"
							disabled={!category || saving}
							onClick={save}
						>
							{saving ? <Loader2 className="h-5 w-5 animate-spin" /> : "Import"}
						</PrimaryButton>
					</div>
				)}
			</div>
		</div>
	);
}
