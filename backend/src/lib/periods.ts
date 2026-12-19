/**
 * Date maths for the recurring catch-up, free of the database so it can be
 * tested on its own.
 */
export const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];

/** Max months generated per template in one run; guards a malformed lastPeriod. */
const MAX_CATCH_UP = 24;

/** "Today" where the household lives, not in the container's UTC. */
const TIME_ZONE = process.env.RECURRING_TZ ?? "Europe/Rome";

const pad = (n: number) => `${n}`.padStart(2, "0");

export const today = (now = new Date()) => {
	const parts = new Intl.DateTimeFormat("en-CA", {
		timeZone: TIME_ZONE,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).formatToParts(now);
	const get = (type: string) =>
		Number(parts.find((part) => part.type === type)?.value);
	return { year: get("year"), month: get("month"), day: get("day") };
};

export const nextPeriod = (period: string) => {
	const [year, month] = period.split("-").map(Number);
	if (!year || !month) return "9999-99";
	return month === 12 ? `${year + 1}-01` : `${year}-${pad(month + 1)}`;
};

/** Dates due for one template, from the month after `lastPeriod` up to today. */
export const duePeriods = (
	template: { dayOfMonth: number; lastPeriod: string },
	now = today(),
) => {
	const current = `${now.year}-${pad(now.month)}`;
	const due: { period: string; date: string; month: string; year: string }[] =
		[];
	let period = nextPeriod(template.lastPeriod);
	while (period <= current && due.length < MAX_CATCH_UP) {
		const [year, month] = period.split("-").map(Number);
		const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
		const day = Math.min(template.dayOfMonth, daysInMonth);
		if (period === current && day > now.day) break;
		due.push({
			period,
			date: `${period}-${pad(day)}`,
			month: MONTHS[month - 1],
			year: `${year}`,
		});
		period = nextPeriod(period);
	}
	return due;
};
