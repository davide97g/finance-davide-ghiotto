/**
 * Daily balance history for the net worth chart: one row per account per
 * local day, upserted from `bank_accounts.balance` (the last sync of the day
 * wins). Idempotent, so it can run after every sync and on read.
 */
import { and, isNotNull, sql } from "drizzle-orm";
import { db } from "../db/client";
import { balanceSnapshots, bankAccounts } from "../db/schema";
import { today } from "./periods";

const pad = (n: number) => `${n}`.padStart(2, "0");

/** Calendar day of a timestamp where the household lives. */
const localDay = (at: Date) => {
	const { year, month, day } = today(at);
	return `${year}-${pad(month)}-${pad(day)}`;
};

export const recordBalanceSnapshots = async () => {
	const accounts = await db
		.select()
		.from(bankAccounts)
		.where(
			and(isNotNull(bankAccounts.balance), isNotNull(bankAccounts.balanceAt)),
		);
	const rows = accounts.map((a) => ({
		accountId: a.id,
		date: localDay(a.balanceAt as Date),
		balance: a.balance as string,
		currency: a.currency,
		balanceEur:
			a.balanceEur ?? ((a.currency ?? "EUR") === "EUR" ? a.balance : null),
		updatedAt: new Date(),
	}));
	if (!rows.length) return 0;
	await db
		.insert(balanceSnapshots)
		.values(rows)
		.onConflictDoUpdate({
			target: [balanceSnapshots.accountId, balanceSnapshots.date],
			set: {
				balance: sql`excluded.balance`,
				currency: sql`excluded.currency`,
				balanceEur: sql`excluded.balance_eur`,
				updatedAt: sql`excluded.updated_at`,
			},
		});
	return rows.length;
};
