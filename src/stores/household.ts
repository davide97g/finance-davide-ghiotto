import { create } from "zustand";
import { api } from "../api/http";

/**
 * Who shares the ledger, and the optional even settle-up between them
 * (`backend/src/routes/household.ts`). Members are cached for offline use.
 */
export interface Member {
	uid: string;
	name: string;
	photoURL: string | null;
}

export interface Household {
	members: Member[];
	settleUp: boolean;
	settledAt: number | null;
	paid: Record<string, number>;
	transfers: { from: string; to: string; amount: number }[];
}

const KEY = "finance.members";
const cached = (): Member[] => {
	try {
		return JSON.parse(localStorage.getItem(KEY) ?? "[]") as Member[];
	} catch {
		return [];
	}
};

export const useHousehold = create<Household>(() => ({
	members: cached(),
	settleUp: false,
	settledAt: null,
	paid: {},
	transfers: [],
}));

const adopt = (value: Household) => {
	useHousehold.setState(value);
	try {
		localStorage.setItem(KEY, JSON.stringify(value.members));
	} catch {
		// Only the offline copy is lost.
	}
};

export const loadHousehold = async () => {
	try {
		adopt(await api.get<Household>("/household"));
	} catch (error) {
		console.error("failed to read the household", error);
	}
};

export const setSettleUp = async (settleUp: boolean) =>
	adopt(await api.put<Household>("/household", { settleUp }));

export const settleNow = async () =>
	adopt(await api.post<Household>("/household/settle"));
