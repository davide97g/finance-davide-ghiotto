import { Camera, Loader2, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type {
	ChecklistEdit,
	ChecklistItemView,
} from "../../hooks/useChecklist";
import { compressImage } from "../../lib/image";
import { cn } from "../../lib/utils";
import { haptic, toast } from "../../stores/toast";
import { Sheet } from "../../ui/Sheet";

/**
 * One item up close: name, note, photo (`ChecklistItemSheet` on iOS). There is
 * no Save: text is kept when a field is left or the sheet closes, a photo as
 * soon as it is picked.
 */
export function ItemSheet({
	item,
	onClose,
	onEdit,
	onPhoto,
	onDelete,
}: {
	item: ChecklistItemView | null;
	onClose: () => void;
	onEdit: (item: ChecklistItemView, edit: ChecklistEdit) => void;
	onPhoto: (item: ChecklistItemView, image: string | null) => void;
	onDelete: (item: ChecklistItemView) => void;
}) {
	const [label, setLabel] = useState("");
	const [note, setNote] = useState("");
	const [busy, setBusy] = useState(false);
	const file = useRef<HTMLInputElement>(null);

	/** The item stays drawn while the sheet slides away. */
	const last = useRef<ChecklistItemView | null>(null);
	if (item) last.current = item;
	const shown = item ?? last.current;

	/** Last written text: an untouched field never overwrites another device. */
	const saved = useRef({ label: "", note: "" });

	const id = item?.id;
	// biome-ignore lint/correctness/useExhaustiveDependencies: only another item resets the fields, not a refresh of this one
	useEffect(() => {
		if (!item) return;
		setLabel(item.label);
		setNote(item.note ?? "");
		setBusy(false);
		saved.current = { label: item.label, note: item.note ?? "" };
	}, [id]);

	const commit = () => {
		if (!item) return;
		const edit: ChecklistEdit = {};
		const name = label.trim();
		if (name && name !== saved.current.label) edit.label = name;
		if (note.trim() !== saved.current.note) edit.note = note.trim();
		if (!Object.keys(edit).length) return;
		saved.current = { ...saved.current, ...edit };
		onEdit(item, edit);
	};

	const close = () => {
		commit();
		onClose();
	};

	const pick = async (picked: File | undefined) => {
		if (!picked || !item) return;
		setBusy(true);
		try {
			onPhoto(item, await compressImage(picked));
			haptic(8);
		} catch (error) {
			toast.error((error as Error).message);
		} finally {
			setBusy(false);
		}
	};

	return (
		<Sheet open={!!item} onOpenChange={(o) => !o && close()} title="Edit item">
			{shown && (
				<div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-5 pb-[calc(20px+env(safe-area-inset-bottom))] pt-1 text-left">
					<div className="flex items-center justify-between">
						<button
							type="button"
							aria-label="Delete item"
							onClick={() => {
								haptic([8, 40, 8]);
								onDelete(shown);
								onClose();
							}}
							className="pressable grid h-11 w-11 place-items-center rounded-full bg-surface text-expense"
						>
							<Trash2 className="h-[18px] w-[18px]" strokeWidth={2.2} />
						</button>
						<button
							type="button"
							onClick={close}
							className="pressable h-11 rounded-full bg-lime px-5 text-[16px] font-semibold text-on-lime"
						>
							Done
						</button>
					</div>

					<div className="rounded-card bg-surface">
						<input
							value={label}
							onChange={(e) => setLabel(e.target.value)}
							onBlur={commit}
							onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
							placeholder="Name"
							aria-label="Name"
							enterKeyHint="done"
							className="h-14 w-full bg-transparent px-[18px] text-[18px] font-semibold text-ink outline-none placeholder:text-ink-3"
						/>
						<div className="ml-[18px] h-px bg-line" />
						<textarea
							value={note}
							onChange={(e) => setNote(e.target.value)}
							onBlur={commit}
							placeholder="Add a note: brand, size, how many…"
							aria-label="Note"
							rows={3}
							maxLength={2000}
							className="block w-full resize-none bg-transparent px-[18px] py-3.5 text-[16px] text-ink outline-none placeholder:text-ink-3"
						/>
					</div>

					{shown.photoURL && (
						<img
							src={shown.photoURL}
							alt={shown.label}
							className="max-h-[46dvh] w-full rounded-card bg-surface object-contain animate-fade-in"
						/>
					)}
					<div className="flex gap-2.5">
						<button
							type="button"
							disabled={busy}
							onClick={() => file.current?.click()}
							className={cn(
								"pressable flex h-[52px] flex-1 items-center justify-center gap-2 rounded-full bg-surface text-[16px] font-semibold text-ink",
								busy && "opacity-60",
							)}
						>
							{busy ? (
								<Loader2 className="h-[18px] w-[18px] animate-spin" />
							) : (
								<Camera className="h-[18px] w-[18px]" strokeWidth={2.2} />
							)}
							{shown.photoURL ? "Change photo" : "Add photo"}
						</button>
						{shown.photoURL && (
							<button
								type="button"
								disabled={busy}
								onClick={() => onPhoto(shown, null)}
								className="pressable h-[52px] rounded-full bg-surface px-6 text-[16px] font-semibold text-expense"
							>
								Remove
							</button>
						)}
					</div>
					{/* On phones the browser offers the camera or the library. */}
					<input
						ref={file}
						type="file"
						accept="image/*"
						aria-label="Photo"
						className="hidden"
						onChange={(e) => {
							const picked = e.target.files?.[0];
							e.target.value = "";
							void pick(picked);
						}}
					/>
				</div>
			)}
		</Sheet>
	);
}
