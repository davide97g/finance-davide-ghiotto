import { create } from "zustand";
import { Month } from "../../ui/format";

/**
 * Stats screen state that outlives the route, like the iOS tab keeping its
 * `@State` while you visit other tabs.
 */
interface StatsState {
	scope: "month" | "year";
	kind: "expense" | "earning";
	year: number;
}

export const useStats = create<StatsState>(() => ({
	scope: "month",
	kind: "expense",
	year: Month.current().year,
}));
