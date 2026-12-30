/** The weekly digest's maths, free of the database so it can be tested. */
export const DIGEST_WEEKS = 8;

const TIME_ZONE = process.env.RECURRING_TZ ?? "Europe/Rome";

/** Date and hour where the household lives. */
export const localClock = (now: Date) => {
	const parts = new Intl.DateTimeFormat("en-CA", {
		timeZone: TIME_ZONE,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		hourCycle: "h23",
	}).formatToParts(now);
	const get = (type: string) =>
		parts.find((part) => part.type === type)?.value ?? "";
	return {
		date: `${get("year")}-${get("month")}-${get("day")}`,
		hour: Number(get("hour")),
	};
};

export const addDays = (date: string, days: number) =>
	new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
		.toISOString()
		.slice(0, 10);

/** 0 = Sunday, 1 = Monday, … */
export const weekdayOf = (date: string) =>
	new Date(`${date}T00:00:00Z`).getUTCDay();

export interface DigestRow {
	date: string;
	amount: number;
	categoryId: string;
	name: string;
}

/**
 * The 7 days before `monday` against the average of the weeks before them.
 * Weeks before the first row don't count; null when nothing was spent.
 */
export const weekDigest = (rows: DigestRow[], monday: string) => {
	const start = addDays(monday, -7);
	const week = rows.filter((r) => r.date >= start && r.date < monday);
	if (!week.length) return null;
	const spent = week.reduce((sum, r) => sum + r.amount, 0);

	const before = rows.filter((r) => r.date < start);
	let usual: number | null = null;
	if (before.length) {
		const first = before.map((r) => r.date).sort()[0];
		const weeks = Math.min(
			DIGEST_WEEKS,
			Math.ceil((Date.parse(start) - Date.parse(first)) / (7 * 86_400_000)),
		);
		usual = before.reduce((sum, r) => sum + r.amount, 0) / weeks;
	}

	const totals = new Map<string, { name: string; total: number }>();
	for (const r of week) {
		const entry = totals.get(r.categoryId) ?? { name: r.name, total: 0 };
		entry.total += r.amount;
		totals.set(r.categoryId, entry);
	}
	const top = [...totals.values()].sort((a, b) => b.total - a.total)[0] ?? null;
	return { spent, usual, top };
};
