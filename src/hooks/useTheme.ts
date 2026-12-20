import { useCallback, useSyncExternalStore } from "react";

/** Same choice as the iOS Appearance setting: follow the system, or force one. */
export type Appearance = "system" | "light" | "dark";

const STORAGE_KEY = "theme";
const media = window.matchMedia("(prefers-color-scheme: dark)");

function stored(): Appearance {
	const value = localStorage.getItem(STORAGE_KEY);
	return value === "light" || value === "dark" || value === "system"
		? value
		: "system";
}

let current: Appearance = stored();
let listeners: Array<() => void> = [];

const isDark = (appearance: Appearance) =>
	appearance === "dark" || (appearance === "system" && media.matches);

function apply() {
	const dark = isDark(current);
	document.documentElement.classList.toggle("dark", dark);
	document
		.querySelector('meta[name="theme-color"]')
		?.setAttribute("content", dark ? "#0D0E0C" : "#EFF0EC");
}

function subscribe(listener: () => void) {
	listeners = [...listeners, listener];
	return () => {
		listeners = listeners.filter((l) => l !== listener);
	};
}

function set(appearance: Appearance) {
	current = appearance;
	localStorage.setItem(STORAGE_KEY, appearance);
	apply();
	for (const listener of listeners) listener();
}

media.addEventListener("change", () => {
	if (current === "system") {
		apply();
		for (const listener of listeners) listener();
	}
});
apply();

export function useTheme() {
	const appearance = useSyncExternalStore(subscribe, () => current);
	return {
		appearance,
		/** What is on screen right now. */
		theme: (isDark(appearance) ? "dark" : "light") as "light" | "dark",
		setAppearance: useCallback((a: Appearance) => set(a), []),
		/** Kept for the old Profile page. */
		setTheme: useCallback((t: "light" | "dark") => set(t), []),
	};
}
