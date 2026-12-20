import * as Dialog from "@radix-ui/react-dialog";
import type { ReactNode } from "react";
import { cn } from "../lib/utils";

/**
 * iOS-style sheet: slides up from the bottom with a grabber, 34px corners,
 * full width on phones and a centered column on wider screens.
 */
export function Sheet({
	open,
	onOpenChange,
	title,
	children,
	className,
	height = "auto",
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** For screen readers; draw the visible header yourself. */
	title: string;
	children: ReactNode;
	className?: string;
	height?: "auto" | "large";
}) {
	return (
		<Dialog.Root open={open} onOpenChange={onOpenChange}>
			<Dialog.Portal>
				<Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in" />
				<Dialog.Content
					aria-describedby={undefined}
					className={cn(
						"fixed inset-x-0 bottom-0 z-50 mx-auto flex w-full max-w-[560px] flex-col overflow-hidden rounded-t-[34px] bg-canvas text-ink shadow-float outline-none",
						"data-[state=closed]:animate-sheet-out data-[state=open]:animate-sheet-in",
						height === "large" ? "h-[94dvh]" : "max-h-[94dvh]",
						className,
					)}
				>
					<Dialog.Title className="sr-only">{title}</Dialog.Title>
					<div className="flex shrink-0 justify-center pb-1 pt-2">
						<span className="h-[5px] w-9 rounded-full bg-ink-3/50" />
					</div>
					{children}
				</Dialog.Content>
			</Dialog.Portal>
		</Dialog.Root>
	);
}

export const SheetClose = Dialog.Close;
