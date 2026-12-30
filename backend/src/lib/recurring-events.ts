/**
 * Every payment of the last two years as `MoneyEvent`s for `cadence.ts`:
 * bank movements by payee, plus ledger rows no movement covers. A linked pair
 * counts once, under the bank's payee, with the ledger's category.
 */
import { and, eq, gte, ne } from "drizzle-orm";
import { db } from "../db/client";
import { bankTransactions, transactions } from "../db/schema";
import { detect, type MoneyEvent, payeeKey } from "./cadence";
import { addDays } from "./digest";

const HISTORY_DAYS = 760;

type Ledger = typeof transactions.$inferSelect;

export const loadRecurring = async (today: string) => {
	const from = addDays(today, -HISTORY_DAYS);
	const [ledger, movements] = await Promise.all([
		db.select().from(transactions).where(gte(transactions.date, from)),
		db
			.select({
				id: bankTransactions.id,
				date: bankTransactions.date,
				type: bankTransactions.type,
				amount: bankTransactions.amount,
				amountEur: bankTransactions.amountEur,
				counterparty: bankTransactions.counterparty,
				description: bankTransactions.description,
				transactionId: bankTransactions.transactionId,
			})
			.from(bankTransactions)
			.where(
				and(
					gte(bankTransactions.date, from),
					// Dismissed: transfers between own accounts and noise.
					ne(bankTransactions.status, "dismissed"),
				),
			),
	]);

	// Rows of one split payment are one event.
	const payments = new Map<string, Ledger[]>();
	for (const row of ledger) {
		const id = row.splitId ?? row.id;
		payments.set(id, [...(payments.get(id) ?? []), row]);
	}
	const paymentOf = new Map(
		ledger.map((row) => [row.id, row.splitId ?? row.id]),
	);

	const events: MoneyEvent[] = [];
	/** Ledger row id → detection key, to tell bills from everyday spending. */
	const keys = new Map<string, string>();
	const covered = new Set<string>();
	const add = (event: MoneyEvent, rows: Ledger[]) => {
		events.push(event);
		for (const row of rows)
			keys.set(row.id, `${event.type}|${payeeKey(event.label)}`);
	};

	for (const m of movements) {
		const payment = m.transactionId ? paymentOf.get(m.transactionId) : null;
		const rows = payment ? (payments.get(payment) ?? []) : [];
		if (payment) covered.add(payment);
		const label = m.counterparty || m.description || rows[0]?.description;
		if (!label) continue;
		add(
			{
				date: m.date,
				amount: Number(m.amountEur ?? m.amount),
				type: m.type,
				label,
				categoryId: rows[0]?.categoryId ?? null,
				paidBy: rows[0]?.paidBy ?? null,
				recurringId: rows[0]?.recurringId ?? null,
			},
			rows,
		);
	}
	for (const [id, rows] of payments) {
		if (covered.has(id)) continue;
		const [first] = rows;
		add(
			{
				date: first.date,
				amount: rows.reduce((sum, r) => sum + Number(r.amount), 0),
				type: first.type,
				label: first.description,
				categoryId: first.categoryId,
				paidBy: first.paidBy,
				recurringId: first.recurringId,
			},
			rows,
		);
	}
	return { ledger, keys, detected: detect(events, today) };
};

/** A template already generates this charge. */
export const coveredBy = <
	T extends { id: string; description: string; type: string },
>(
	item: { key: string; recurringId: string | null },
	templates: T[],
) =>
	templates.find(
		(t) =>
			t.id === item.recurringId ||
			`${t.type}|${payeeKey(t.description)}` === item.key,
	);
