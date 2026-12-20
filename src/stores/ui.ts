import { create } from "zustand";
import type { Transaction } from "../models/transaction";
import { Month, type MonthKey } from "../ui/format";

/** Screen state shared across tabs, like the iOS `Router`. */
export interface ComposerState {
	type: "expense" | "earning";
	editing?: Transaction | null;
	/** Opening an existing row skips the keypad. */
	startOnDetails?: boolean;
}

interface UiState {
	month: MonthKey;
	composer: ComposerState | null;
	profileOpen: boolean;
	budgetsOpen: boolean;
	/** Set by Stats/Home before switching to Activity. */
	activityCategory: string | null;
	activityType: "all" | "expense" | "earning";
}

export const useUi = create<UiState>(() => ({
	month: Month.current(),
	composer: null,
	profileOpen: false,
	budgetsOpen: false,
	activityCategory: null,
	activityType: "all",
}));

export const ui = {
	setMonth: (month: MonthKey) => useUi.setState({ month }),
	compose: (type: "expense" | "earning" = "expense") =>
		useUi.setState({ composer: { type } }),
	edit: (t: Transaction) =>
		useUi.setState({
			composer: { type: t.type, editing: t, startOnDetails: true },
		}),
	closeComposer: () => useUi.setState({ composer: null }),
	openProfile: (open = true) => useUi.setState({ profileOpen: open }),
	openBudgets: (open = true) => useUi.setState({ budgetsOpen: open }),
};
