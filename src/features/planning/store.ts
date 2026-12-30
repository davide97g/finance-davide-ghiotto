import { useEffect } from "react";
import { create } from "zustand";
import { api } from "../../api/http";
import { type Collection, onCollectionChange } from "../../api/realtime";

/** Forecast and subscriptions (`backend/src/routes/forecast.ts`). */
export interface Upcoming {
	label: string;
	date: string;
	amount: number;
	type: "expense" | "earning";
	categoryId: string | null;
	source: "template" | "detected";
}

export interface Forecast {
	month: string;
	basis: "budget" | "income";
	available: number;
	income: number;
	expectedIncome: number;
	spent: number;
	bills: number;
	safe: number;
	daysLeft: number;
	perDay: number;
	dailyUsual: number;
	projectedSpent: number;
	projectedCash: number | null;
	upcoming: Upcoming[];
}

export interface Subscription {
	key: string;
	label: string;
	everyMonths: number;
	amount: number;
	fixed: boolean;
	lastDate: string;
	nextDate: string;
	categoryId: string | null;
	priceChange: { from: number; to: number; date: string } | null;
	yearly: number;
	templateId: string | null;
	ignored: boolean;
}

export const usePlanning = create<{
	forecast: Forecast | null;
	subscriptions: Subscription[] | null;
}>(() => ({ forecast: null, subscriptions: null }));

export const loadForecast = async () => {
	try {
		usePlanning.setState({ forecast: await api.get<Forecast>("/forecast") });
	} catch (error) {
		console.error("failed to read the forecast", error);
	}
};

export const loadSubscriptions = async () =>
	usePlanning.setState({
		subscriptions: await api.get<Subscription[]>("/subscriptions"),
	});

export const ignoreSubscription = async (key: string, ignored: boolean) => {
	await api.post("/subscriptions/ignore", { key, ignored });
	await loadSubscriptions();
};

export const trackSubscription = async (key: string, category?: string) => {
	await api.post("/subscriptions/track", { key, category });
	await loadSubscriptions();
};

const SOURCES: Collection[] = [
	"transactions",
	"recurring",
	"settings",
	"bank",
	"categories",
];

/** Keeps the forecast fresh; a burst of changes costs one read. */
export function useForecast() {
	useEffect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const soon = () => {
			clearTimeout(timer);
			timer = setTimeout(() => void loadForecast(), 600);
		};
		void loadForecast();
		const stops = SOURCES.map((c) => onCollectionChange(c, soon));
		return () => {
			clearTimeout(timer);
			for (const stop of stops) stop();
		};
	}, []);
	return usePlanning((s) => s.forecast);
}
