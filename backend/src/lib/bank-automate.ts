/**
 * Works the inbox without a tap: dismisses transfers between own accounts,
 * then applies the household's bank rules. Runs after the matcher at every
 * sync, and when a rule is created. Shares the matcher's lock, so nothing is
 * linked or imported twice; `unlinked` movements are left alone.
 */
import { and, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import { db } from "../db/client";
import {
	bankAccounts,
	bankRules,
	bankTransactions,
	transactions,
	users,
} from "../db/schema";
import { pairTransfers, ruleFor } from "./bank-auto";
import { daysBefore, monthName } from "./bank-map";
import { lockLinks } from "./bank-match";
import { collapseSplits } from "./bank-pair";
import { newId } from "./id";
import { publish } from "./realtime";

/** A typed transaction this close with the same amount may be the same payment. */
const DOUBT_DAYS = 4;

export const automateInbox = async () => {
	const result = await db.transaction(async (tx) => {
		await lockLinks(tx);
		const done = { transfers: 0, imported: 0, dismissed: 0 };
		const inbox = (
			await tx
				.select()
				.from(bankTransactions)
				.where(eq(bankTransactions.status, "new"))
		).filter((m) => m.matchedBy !== "unlinked");
		if (!inbox.length) return done;

		const [accounts, people, rules] = await Promise.all([
			tx.select().from(bankAccounts),
			tx.select({ name: users.displayName }).from(users),
			tx.select().from(bankRules),
		]);
		const eur = (m: (typeof inbox)[number]) =>
			m.amountEur !== null
				? Number(m.amountEur)
				: m.currency === "EUR"
					? Number(m.amount)
					: null;

		const pairs = pairTransfers(
			inbox.map((m) => {
				const value = eur(m);
				return {
					id: m.id,
					accountId: m.accountId,
					date: m.date,
					type: m.type,
					cents: value === null ? null : Math.round(value * 100),
					text: `${m.counterparty ?? ""} ${m.description} ${JSON.stringify(m.raw)}`,
				};
			}),
			accounts,
			people.flatMap((p) => (p.name ? [p.name] : [])),
		);
		const moved = new Set(pairs.flat());
		if (moved.size) {
			await tx
				.update(bankTransactions)
				.set({ status: "dismissed", matchedBy: "transfer" })
				.where(inArray(bankTransactions.id, [...moved]));
			done.transfers = moved.size;
		}

		const hits = inbox.flatMap((m) => {
			if (moved.has(m.id)) return [];
			const rule = ruleFor(m, rules);
			return rule ? [{ m, rule }] : [];
		});
		if (!hits.length) return done;

		const shift = (date: string, days: number) =>
			daysBefore(-days, new Date(`${date}T00:00:00Z`));
		const dates = hits.map(({ m }) => m.date).sort();
		const [typed, linked] = await Promise.all([
			tx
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
						gte(transactions.date, shift(dates[0], -DOUBT_DAYS)),
						lte(transactions.date, shift(dates[dates.length - 1], DOUBT_DAYS)),
					),
				),
			tx
				.select({ id: bankTransactions.transactionId })
				.from(bankTransactions)
				.where(isNotNull(bankTransactions.transactionId)),
		]);
		const taken = new Set(linked.map((l) => l.id as string));
		const loose = collapseSplits(typed, taken).filter((t) => !taken.has(t.id));
		const owners = new Map(accounts.map((a) => [a.id, a.ownerId]));

		for (const { m, rule } of hits) {
			if (rule.action === "dismiss") {
				await tx
					.update(bankTransactions)
					.set({ status: "dismissed", matchedBy: "rule" })
					.where(eq(bankTransactions.id, m.id));
				done.dismissed++;
				continue;
			}
			const amount = eur(m);
			// No category, no euro amount, or perhaps already typed: a person decides.
			if (!rule.categoryId || amount === null) continue;
			const doubt = loose.some(
				(t) =>
					t.type === m.type &&
					Math.round(Number(t.amount) * 100) === Math.round(amount * 100) &&
					t.date >= shift(m.date, -DOUBT_DAYS) &&
					t.date <= shift(m.date, DOUBT_DAYS),
			);
			if (doubt) continue;
			const id = newId();
			await tx.insert(transactions).values({
				id,
				date: m.date,
				month: monthName(m.date),
				year: m.date.slice(0, 4),
				amount: amount.toFixed(2),
				description: m.counterparty ?? m.description,
				categoryId: rule.categoryId,
				type: m.type,
				tagId: rule.tagId,
				paidBy: owners.get(m.accountId) ?? null,
				createdAt: Date.now(),
			});
			await tx
				.update(bankTransactions)
				.set({ status: "imported", transactionId: id, matchedBy: "rule" })
				.where(eq(bankTransactions.id, m.id));
			done.imported++;
		}
		return done;
	});
	if (result.imported) publish("transactions", "create");
	if (result.imported + result.dismissed + result.transfers)
		publish("bank", "update");
	return result;
};
