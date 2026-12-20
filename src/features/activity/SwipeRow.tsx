import { Pencil, Trash2 } from "lucide-react";
import { type PointerEvent, useRef, useState } from "react";
import { cn } from "../../lib/utils";
import type { Transaction } from "../../models/transaction";
import { haptic } from "../../stores/toast";
import { TransactionRow } from "../../ui/kit";

const ACTION = 74;
const REVEAL = ACTION * 2;

/**
 * A transaction row with the iOS trailing swipe actions (Edit, Delete) for
 * touch, a full swipe deleting at once; with a mouse, a trash button slides
 * in on hover. A tap opens the editor, or closes the row if it is open.
 */
export default function SwipeRow({
	transaction,
	open,
	onOpenChange,
	onEdit,
	onDelete,
}: {
	transaction: Transaction;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onEdit: () => void;
	onDelete: () => void;
}) {
	const [drag, setDrag] = useState<number | null>(null);
	const latest = useRef(0);
	const suppressClick = useRef(false);
	const gesture = useRef<{
		x: number;
		y: number;
		base: number;
		decided: boolean;
		swiping: boolean;
	} | null>(null);

	const offset = drag ?? (open ? -REVEAL : 0);

	const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
		// A swipe may end without a click; never swallow the next real tap.
		suppressClick.current = false;
		if (e.pointerType === "mouse") return;
		gesture.current = {
			x: e.clientX,
			y: e.clientY,
			base: offset,
			decided: false,
			swiping: false,
		};
	};

	const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
		const g = gesture.current;
		if (!g) return;
		const dx = e.clientX - g.x;
		const dy = e.clientY - g.y;
		if (!g.decided) {
			if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
			g.decided = true;
			g.swiping = Math.abs(dx) > Math.abs(dy);
			if (!g.swiping) {
				gesture.current = null;
				return;
			}
			e.currentTarget.setPointerCapture(e.pointerId);
		}
		const x = Math.min(0, g.base + dx);
		latest.current = x;
		setDrag(x);
	};

	const end = (e: PointerEvent<HTMLDivElement>) => {
		const g = gesture.current;
		gesture.current = null;
		if (!g?.swiping) return;
		suppressClick.current = true;
		const x = latest.current;
		const width = e.currentTarget.offsetWidth;
		setDrag(null);
		if (x < -width * 0.6) {
			haptic(12);
			onOpenChange(false);
			onDelete();
		} else if (x < -REVEAL / 2) {
			if (!open) haptic(6);
			onOpenChange(true);
		} else onOpenChange(false);
	};

	const tap = () => {
		if (suppressClick.current) {
			suppressClick.current = false;
			return;
		}
		if (open) onOpenChange(false);
		else onEdit();
	};

	return (
		<div className="group relative overflow-hidden">
			{offset < 0 && (
				<div className="absolute inset-y-0 right-0 flex">
					<button
						type="button"
						onClick={() => {
							onOpenChange(false);
							onEdit();
						}}
						className="flex flex-col items-center justify-center gap-1 bg-ink-2 text-[12px] font-semibold text-surface"
						style={{ width: ACTION }}
					>
						<Pencil className="h-[18px] w-[18px]" strokeWidth={2.3} />
						Edit
					</button>
					<button
						type="button"
						onClick={() => {
							onOpenChange(false);
							onDelete();
						}}
						className="flex flex-col items-center justify-center gap-1 bg-expense text-[12px] font-semibold text-white"
						style={{ width: Math.max(ACTION, -offset - ACTION) }}
					>
						<Trash2 className="h-[18px] w-[18px]" strokeWidth={2.3} />
						Delete
					</button>
				</div>
			)}
			<div
				role="presentation"
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={end}
				onPointerCancel={end}
				className={cn(
					"relative flex touch-pan-y items-center bg-surface px-4",
					drag === null &&
						"transition-transform duration-300 ease-[cubic-bezier(.32,.72,0,1)]",
				)}
				style={{ transform: `translateX(${offset}px)` }}
			>
				<div className="pressable min-w-0 flex-1">
					<TransactionRow transaction={transaction} onClick={tap} />
				</div>
				<button
					type="button"
					aria-label="Delete"
					title="Delete"
					onClick={onDelete}
					className="hidden h-9 w-0 shrink-0 place-items-center overflow-hidden rounded-full text-ink-3 transition-[width,margin,color,background-color] duration-200 hover:bg-expense/10 hover:text-expense focus-visible:ml-2 focus-visible:w-9 group-hover:ml-2 group-hover:w-9 [@media(hover:hover)]:grid"
				>
					<Trash2 className="h-[17px] w-[17px] shrink-0" strokeWidth={2.2} />
				</button>
			</div>
		</div>
	);
}
