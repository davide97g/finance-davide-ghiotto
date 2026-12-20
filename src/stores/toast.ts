import { create } from "zustand";

/**
 * The app's one toast, like iOS: a dark pill at the bottom, optionally with
 * an action (Undo). A new toast replaces the previous one.
 */
export interface ToastItem {
	id: number;
	kind: "success" | "error" | "info";
	message: string;
	actionTitle?: string;
	action?: () => void;
	duration?: number;
}

interface ToastState {
	current: ToastItem | null;
}

export const useToast = create<ToastState>(() => ({ current: null }));

let counter = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

function show(item: Omit<ToastItem, "id">) {
	const id = ++counter;
	useToast.setState({ current: { ...item, id } });
	clearTimeout(timer);
	timer = setTimeout(
		() => {
			if (useToast.getState().current?.id === id)
				useToast.setState({ current: null });
		},
		item.duration ?? (item.action ? 4500 : 2600),
	);
}

export const toast = {
	show,
	success: (message: string) => show({ kind: "success", message }),
	error: (message: string) => show({ kind: "error", message }),
	info: (message: string) => show({ kind: "info", message }),
	dismiss: () => useToast.setState({ current: null }),
};

/** Short vibration where the browser supports it (Android); iOS Safari ignores it. */
export const haptic = (pattern: number | number[] = 8) => {
	try {
		navigator.vibrate?.(pattern);
	} catch {
		// not supported
	}
};
