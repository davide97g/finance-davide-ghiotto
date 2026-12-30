/**
 * Links bank movements to the transactions typed in by hand, so the inbox
 * only holds what is really new.
 *
 * Conservative on purpose: same type, same euro amount to the cent, booking
 * date within `AUTO_MATCH_DAYS` of the transaction date (banks book card
 * payments a day or two late), the transaction not linked to any movement
 * yet, and exactly one candidate on each side. Anything ambiguous (two
 * coffees of the same price) stays in the inbox for a person.
 *
 * Runs after every bank sync and after a transaction is created or edited.
 * A Postgres advisory lock serialises it with itself and with the manual
 * import / link routes, so a transaction never gets linked twice.
 */
import { and, eq, gte, isNotNull, lte, sql } from "drizzle-orm";
import { db } from "../db/client";
import { bankTransactions, transactions } from "../db/schema";
import { daysBefore } from "./bank-map";
import { AUTO_MATCH_DAYS, collapseSplits, pairUp } from "./bank-pair";
import { publish } from "./realtime";

/** Arbitrary key for `pg_advisory_xact_lock`, shared by every link writer. */
const LOCK_KEY = 7_281_500_101;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Holds the bank-link lock until the surrounding transaction ends. */
export const lockLinks = (tx: Tx) =>
	tx.execute(sql.raw(`select pg_advisory_xact_lock(${LOCK_KEY})`));

/**
 * Matches the `new` movements booked between `from` and `to` (every one
 * when omitted). Returns how many were linked.
 */
export const autoMatch = async (
	range: { from: string; to: string } | null = null,
): Promise<number> => {
	const linked = await db.transaction(async (tx) => {
		await lockLinks(tx);

		// Rivals of a candidate sit up to two windows away from the range.
		const shift = (date: string, days: number) =>
			daysBefore(-days, new Date(`${date}T00:00:00Z`));
		let from = range?.from;
		let to = range?.to;
		if (!range) {
			const [span] = await tx
				.select({
					from: sql<string | null>`min(${bankTransactions.date})`,
					to: sql<string | null>`max(${bankTransactions.date})`,
				})
				.from(bankTransactions)
				.where(eq(bankTransactions.status, "new"));
			if (!span?.from || !span.to) return 0;
			from = span.from;
			to = span.to;
		}
		if (!from || !to) return 0;

		const rows = await tx
			.select({
				id: bankTransactions.id,
				date: bankTransactions.date,
				type: bankTransactions.type,
				amount: bankTransactions.amount,
				currency: bankTransactions.currency,
				amountEur: bankTransactions.amountEur,
				matchedBy: bankTransactions.matchedBy,
			})
			.from(bankTransactions)
			.where(
				and(
					eq(bankTransactions.status, "new"),
					gte(bankTransactions.date, shift(from, -2 * AUTO_MATCH_DAYS)),
					lte(bankTransactions.date, shift(to, 2 * AUTO_MATCH_DAYS)),
				),
			);
		const inRange = new Set(
			rows.filter((r) => r.date >= from && r.date <= to).map((r) => r.id),
		);
		if (!inRange.size) return 0;

		const candidates = await tx
			.select({
				id: transactions.id,
				date: transactions.date,
				type: transactions.type,
				amount: transactions.amount,
				splitId: transactions.splitId,
			})
			.from(transactions)
			.where(
				and(
					gte(transactions.date, shift(from, -AUTO_MATCH_DAYS)),
					lte(transactions.date, shift(to, AUTO_MATCH_DAYS)),
				),
			);
		if (!candidates.length) return 0;
		const taken = await tx
			.select({ id: bankTransactions.transactionId })
			.from(bankTransactions)
			.where(isNotNull(bankTransactions.transactionId));

		const takenIds = new Set(taken.map((t) => t.id as string));
		const pairs = pairUp(
			rows.map((r) => ({
				id: r.id,
				date: r.date,
				type: r.type,
				amountEur: r.amountEur ?? (r.currency === "EUR" ? r.amount : null),
				// Only the range is ours to link; the rest only competes.
				eligible: r.matchedBy !== "unlinked" && inRange.has(r.id),
			})),
			collapseSplits(candidates, takenIds),
			takenIds,
		);

		let count = 0;
		for (const pair of pairs) {
			const updated = await tx
				.update(bankTransactions)
				.set({
					status: "imported",
					transactionId: pair.transactionId,
					matchedBy: "auto",
				})
				.where(
					and(
						eq(bankTransactions.id, pair.movementId),
						eq(bankTransactions.status, "new"),
					),
				)
				.returning({ id: bankTransactions.id });
			count += updated.length;
		}
		return count;
	});
	if (linked) publish("bank", "update");
	return linked;
};

/** After a transaction write: the movements a match could involve. */
export const autoMatchAround = (dates: string[]) => {
	const valid = dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
	if (!valid.length) return Promise.resolve(0);
	const shift = (date: string, days: number) =>
		daysBefore(-days, new Date(`${date}T00:00:00Z`));
	return autoMatch({
		from: shift(valid[0], -AUTO_MATCH_DAYS),
		to: shift(valid[valid.length - 1], AUTO_MATCH_DAYS),
	});
};

/** Fire and forget from the transaction routes: never delays or fails a write. */
export const matchAfterWrite = (dates: string[]) => {
	void autoMatchAround(dates).catch((error) =>
		console.error("bank: automatic matching failed", error),
	);
};
