/**
 * The automatic matching rule on its own, free of the database so it can be
 * tested (see `bank-match.ts` for when it runs).
 */
export const AUTO_MATCH_DAYS = 3;

export interface MatchMovement {
	id: string;
	date: string;
	type: "expense" | "earning";
	amountEur: string | null;
	/** False for movements a person unlinked: they still compete, never pair. */
	eligible: boolean;
}

export interface MatchTransaction {
	id: string;
	date: string;
	type: "expense" | "earning";
	amount: string;
}

/**
 * A payment split over several categories is one payment for the bank: its
 * rows collapse into the first one, carrying the sum. Taken as soon as any
 * row of the group is linked.
 */
export const collapseSplits = <
	T extends MatchTransaction & { splitId: string | null },
>(
	rows: T[],
	taken: Set<string>,
): T[] => {
	const groups = new Map<string, T[]>();
	const result: T[] = [];
	for (const row of rows) {
		if (!row.splitId) result.push(row);
		else groups.set(row.splitId, [...(groups.get(row.splitId) ?? []), row]);
	}
	for (const group of groups.values()) {
		if (group.some((row) => taken.has(row.id))) continue;
		const [first] = [...group].sort((a, b) => a.id.localeCompare(b.id));
		const total = group.reduce((sum, row) => sum + Number(row.amount), 0);
		result.push({ ...first, amount: total.toFixed(2) });
	}
	return result;
};

const cents = (value: string) => Math.round(Number(value) * 100);
const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/**
 * The unambiguous pairs. `taken` are transactions already linked to some
 * movement; they are neither candidates nor rivals.
 */
export const pairUp = (
	movements: MatchMovement[],
	candidates: MatchTransaction[],
	taken: Set<string>,
	windowDays = AUTO_MATCH_DAYS,
): { movementId: string; transactionId: string }[] => {
	const key = (type: string, amount: number) => `${type}|${amount}`;
	const close = (a: string, b: string) =>
		Math.abs(day(a) - day(b)) <= windowDays;

	const free = new Map<string, MatchTransaction[]>();
	for (const t of candidates) {
		if (taken.has(t.id)) continue;
		const k = key(t.type, cents(t.amount));
		free.set(k, [...(free.get(k) ?? []), t]);
	}
	const open = new Map<string, MatchMovement[]>();
	for (const m of movements) {
		if (m.amountEur === null) continue;
		const k = key(m.type, cents(m.amountEur));
		open.set(k, [...(open.get(k) ?? []), m]);
	}

	const pairs: { movementId: string; transactionId: string }[] = [];
	for (const m of movements) {
		if (!m.eligible || m.amountEur === null) continue;
		const k = key(m.type, cents(m.amountEur));
		const mine = (free.get(k) ?? []).filter((t) => close(t.date, m.date));
		if (mine.length !== 1) continue;
		const rivals = (open.get(k) ?? []).filter((o) =>
			close(o.date, mine[0].date),
		);
		if (rivals.length !== 1) continue;
		pairs.push({ movementId: m.id, transactionId: mine[0].id });
	}
	return pairs;
};
