/**
 * `GET /api/networth?months=12`: net worth at the end of each month (the
 * current month: today): cash (bank balances, else the ledger) plus the
 * investments typed in on the Investments screen, each point split into
 * `cash` and `investments`. Works without bank feeds too, from the ledger; see
 * `lib/networth.ts` for what is actual and what is estimated.
 *
 * The savings goal is a plain setting (`GET/PUT /api/settings/goal`,
 * `{ amount, date?, label? }`), so it is not served here.
 */
import { and, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { db } from "../db/client";
import {
	balanceSnapshots,
	bankAccounts,
	bankTransactions,
	categories,
	holdings,
	transactions,
} from "../db/schema";
import { recordBalanceSnapshots } from "../lib/balance-snapshots";
import { isConfigured } from "../lib/enablebanking";
import { valuate } from "../lib/investments";
import {
	monthEndInvestments,
	positionOf,
	todayIso,
} from "../lib/investments-sync";
import {
	bankSeries,
	firstFullMonth,
	lastMonths,
	ledgerSeries,
	monthEndTotals,
	type Period,
	periodOf,
} from "../lib/networth";
import { today } from "../lib/periods";

export const networthRoutes = new Hono();

const pad = (n: number) => `${n}`.padStart(2, "0");

/**
 * Euro value of a balance or movement: the converted column, or the amount
 * itself when it is already in euros. Null (left out of totals, as the Bank
 * page does) while no rate is known.
 */
const euros = (
	converted: string | null,
	amount: string | null,
	currency: string | null,
) =>
	converted !== null
		? Number(converted)
		: amount !== null && (currency ?? "EUR") === "EUR"
			? Number(amount)
			: null;

/** Income − expenses per month, budget-excluded categories left out. */
const ledgerFlows = async () => {
	const period = sql<string>`to_char(${transactions.date}, 'YYYY-MM')`;
	const rows = await db
		.select({
			period,
			net: sql<string>`sum(case when ${transactions.type} = 'earning' then ${transactions.amount} else -${transactions.amount} end)`,
		})
		.from(transactions)
		.innerJoin(categories, eq(categories.id, transactions.categoryId))
		.where(eq(categories.excludeFromBudget, false))
		.groupBy(period);
	return new Map(rows.map((r) => [r.period, Number(r.net)]));
};

networthRoutes.get("/", async (c) => {
	const count = Math.min(
		Math.max(Number(c.req.query("months") ?? 12) || 12, 2),
		60,
	);
	return c.json(await withInvestments(await cashSeries(count)));
});

interface CashSeries {
	source: "bank" | "ledger";
	asOf: string;
	current: number;
	accounts: number;
	since: string | null;
	points: { month: Period; value: number; estimated: boolean }[];
}

/**
 * Adds the holdings to the cash series: `cash` and `investments` per point,
 * `value` their sum. Investments come from the daily snapshots (the current
 * month: today's prices); months before the first snapshot have none, so
 * `investments` is null there rather than a guess.
 */
const withInvestments = async (series: CashSeries) => {
	const rows = await db.select().from(holdings);
	const live = rows.length
		? rows.reduce((sum, h) => sum + (valuate(positionOf(h)).value ?? 0), 0)
		: null;
	const monthEnds = await monthEndInvestments();
	const since = [...monthEnds.keys()].sort()[0] ?? null;
	// No cash history at all (empty ledger): today's investments still count.
	const base =
		!series.points.length && live !== null
			? [{ month: periodOf(todayIso()), value: 0, estimated: false }]
			: series.points;
	const last = base.length - 1;
	const points = base.map((p, i) => {
		const investments =
			i === last && live !== null
				? Math.round(live * 100) / 100
				: (monthEnds.get(p.month) ?? null);
		return {
			...p,
			cash: p.value,
			investments,
			value: Math.round((p.value + (investments ?? 0)) * 100) / 100,
		};
	});
	return {
		...series,
		cash: series.current,
		investments: live === null ? null : Math.round(live * 100) / 100,
		investmentsSince: since ?? (live !== null ? periodOf(todayIso()) : null),
		current: points.at(-1)?.value ?? series.current,
		points,
	};
};

/** Bank balances (or the ledger's savings) month by month. */
export const cashSeries = async (count: number): Promise<CashSeries> => {
	const now = today();
	const current: Period = `${now.year}-${pad(now.month)}`;
	const months = lastMonths(current, count);
	const from = `${months[0]}-01`;
	const ledgerFlow = await ledgerFlows();
	const ledgerFrom = [...ledgerFlow.keys()].sort()[0] ?? null;

	// Every enabled account with a euro value, whatever its currency.
	const accounts = isConfigured()
		? (
				await db
					.select()
					.from(bankAccounts)
					.where(
						and(
							eq(bankAccounts.enabled, true),
							isNotNull(bankAccounts.balance),
						),
					)
			)
				.map((a) => ({
					...a,
					euros: euros(a.balanceEur, a.balance, a.currency),
				}))
				.filter((a) => a.euros !== null)
		: [];

	if (!accounts.length) {
		const points = ledgerSeries(months, ledgerFlow);
		return {
			source: "ledger",
			asOf: `${current}-${pad(now.day)}`,
			current: points.at(-1)?.value ?? 0,
			accounts: 0,
			since: ledgerFrom,
			points,
		};
	}

	// History starts with the first read after this feature ships, not the next sync.
	await recordBalanceSnapshots().catch((error) =>
		console.error("networth: snapshot failed", error),
	);

	const ids = accounts.map((a) => a.id);
	const [snapshots, movements, oldest] = await Promise.all([
		db
			.select()
			.from(balanceSnapshots)
			.where(
				and(
					inArray(balanceSnapshots.accountId, ids),
					gte(balanceSnapshots.date, from),
				),
			),
		db
			.select({
				accountId: bankTransactions.accountId,
				date: bankTransactions.date,
				amount: bankTransactions.amount,
				amountEur: bankTransactions.amountEur,
				currency: bankTransactions.currency,
				type: bankTransactions.type,
			})
			.from(bankTransactions)
			.where(
				and(
					inArray(bankTransactions.accountId, ids),
					gte(bankTransactions.date, from),
				),
			),
		db
			.select({
				accountId: bankTransactions.accountId,
				oldest: sql<string>`min(${bankTransactions.date})`,
			})
			.from(bankTransactions)
			.where(inArray(bankTransactions.accountId, ids))
			.groupBy(bankTransactions.accountId),
	]);

	const signed = movements.flatMap((m) => {
		const value = euros(m.amountEur, m.amount, m.currency);
		if (value === null) return [];
		return [
			{
				accountId: m.accountId,
				date: m.date,
				signed: m.type === "earning" ? value : -value,
			},
		];
	});
	const bankFlow = new Map<Period, number>();
	for (const m of signed)
		bankFlow.set(
			periodOf(m.date),
			(bankFlow.get(periodOf(m.date)) ?? 0) + m.signed,
		);
	// Covered once every account's history is: the latest of their first full months.
	const bankFrom =
		oldest.length > 0
			? (oldest
					.map((o) => firstFullMonth(o.oldest))
					.sort()
					.at(-1) ?? null)
			: null;

	const total = accounts.reduce((sum, a) => sum + (a.euros ?? 0), 0);
	const points = bankSeries({
		months,
		current: total,
		monthEnds: monthEndTotals({
			accounts: ids,
			snapshots: snapshots.flatMap((s) => {
				const balance = euros(s.balanceEur, s.balance, s.currency);
				return balance === null
					? []
					: [{ accountId: s.accountId, date: s.date, balance }];
			}),
			movements: signed,
			current,
		}),
		bankFlow,
		bankFrom,
		ledgerFlow,
		ledgerFrom,
	});
	const asOf = accounts
		.map((a) => a.balanceAt?.toISOString().slice(0, 10))
		.filter(Boolean)
		.sort()
		.at(-1);

	return {
		source: "bank",
		asOf: asOf ?? `${current}-${pad(now.day)}`,
		current: points.at(-1)?.value ?? 0,
		accounts: accounts.length,
		since: bankFrom,
		points,
	};
};
