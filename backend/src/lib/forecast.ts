/**
 * "Safe to spend": what is left of the month once the bills still to come are
 * set aside. Free of the database so it can be tested.
 *
 * With a total budget it is budget − spent − upcoming bills; without one,
 * income (booked and expected) − spent − upcoming bills. The projection adds
 * the usual day-to-day spending for the days left.
 */
export interface Upcoming {
	label: string;
	date: string;
	amount: number;
	type: "expense" | "earning";
	categoryId: string | null;
	/** From a recurring template, or recognised from past charges. */
	source: "template" | "detected";
}

export interface ForecastInput {
	/** YYYY-MM-DD */
	today: string;
	income: number;
	spent: number;
	upcoming: Upcoming[];
	/** The household's total monthly budget, when set. */
	budget: number | null;
	/** Everyday spending (no bills, no subscriptions) per day, lately. */
	dailyUsual: number;
	/** Bank balances in euros; null without bank feeds. */
	cash: number | null;
}

const round = (n: number) => Math.round(n * 100) / 100;

export const daysInMonth = (date: string) => {
	const [y, m] = date.split("-").map(Number);
	return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

export const forecast = (input: ForecastInput) => {
	const total = (type: Upcoming["type"]) =>
		input.upcoming
			.filter((u) => u.type === type)
			.reduce((sum, u) => sum + u.amount, 0);
	const bills = total("expense");
	const expectedIncome = total("earning");
	const basis = input.budget ? ("budget" as const) : ("income" as const);
	const available = input.budget ?? input.income + expectedIncome;
	const safe = available - input.spent - bills;

	const after = daysInMonth(input.today) - Number(input.today.slice(8, 10));
	const everyday = input.dailyUsual * after;
	return {
		month: input.today.slice(0, 7),
		basis,
		available: round(available),
		income: round(input.income),
		expectedIncome: round(expectedIncome),
		spent: round(input.spent),
		bills: round(bills),
		safe: round(safe),
		/** Today counts as a day to spend on. */
		daysLeft: after + 1,
		perDay: round(Math.max(safe, 0) / (after + 1)),
		dailyUsual: round(input.dailyUsual),
		projectedSpent: round(input.spent + bills + everyday),
		projectedCash:
			input.cash === null
				? null
				: round(input.cash + expectedIncome - bills - everyday),
		upcoming: [...input.upcoming].sort((a, b) => a.date.localeCompare(b.date)),
	};
};
