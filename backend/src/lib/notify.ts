/**
 * What deserves a push, and to whom.
 *
 * - `budget`: the month's spending crosses 80% or 100% of a budget. Sent to
 *   everyone but the person who logged it (their app already said so).
 * - `partner`: someone else logged an expense at or above the device's
 *   threshold (default €100).
 * - `bank`: new bank movements are waiting to be reviewed.
 * - `digest`: Monday morning, last week's spending against the usual.
 * - `consent`: a bank's access ends in 7 days, then 1 day.
 *
 * Each device chooses kinds in `push_devices.prefs`. `notifications_sent`
 * makes every alert go out once, whatever runs it again.
 */
import { and, eq, gt, gte, lt, lte, ne, sql } from "drizzle-orm";
import { db } from "../db/client";
import {
	bankSessions,
	bankTransactions,
	categories,
	notificationsSent,
	pushDevices,
	settings,
	transactions,
	users,
} from "../db/schema";
import { type ApnsAlert, apnsConfigured, sendPush } from "./apns";
import {
	addDays,
	DIGEST_WEEKS,
	localClock,
	weekDigest,
	weekdayOf,
} from "./digest";

export type NotificationKind =
	| "budget"
	| "partner"
	| "bank"
	| "consent"
	| "digest";

export interface PushPrefs {
	budget?: boolean;
	partner?: boolean;
	bank?: boolean;
	consent?: boolean;
	digest?: boolean;
	/** Euros; the "large expense" line for `partner`. */
	largeExpense?: number;
}

export const DEFAULT_LARGE_EXPENSE = 100;

const MONTHS = [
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

const euro = new Intl.NumberFormat("en-IE", {
	style: "currency",
	currency: "EUR",
	maximumFractionDigits: 2,
});
export const money = (value: number) => euro.format(value).replace(/\.00$/, "");

/** "groceries 🛒" → "🛒 Groceries". */
export const categoryLabel = (name: string | null | undefined) => {
	if (!name) return "Expense";
	const emoji = name.match(/\p{Extended_Pictographic}/u)?.[0];
	const words = name
		.replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, "")
		.trim()
		.replace(/\s+/g, " ");
	const title = words ? words[0].toUpperCase() + words.slice(1) : name;
	return emoji ? `${emoji} ${title}` : title;
};

/** True the first time a key is seen, false ever after. */
const firstTime = async (key: string) => {
	const rows = await db
		.insert(notificationsSent)
		.values({ key })
		.onConflictDoNothing()
		.returning({ key: notificationsSent.key });
	return rows.length > 0;
};

const deliver = async (
	kind: NotificationKind,
	alert: ApnsAlert,
	options: { exceptUid?: string; accept?: (prefs: PushPrefs) => boolean } = {},
) => {
	if (!apnsConfigured) return 0;
	const devices = await db
		.select()
		.from(pushDevices)
		.where(
			options.exceptUid ? ne(pushDevices.uid, options.exceptUid) : undefined,
		);
	let sent = 0;
	for (const device of devices) {
		const prefs = (device.prefs ?? {}) as PushPrefs;
		if (prefs[kind] === false) continue;
		if (options.accept && !options.accept(prefs)) continue;
		const result = await sendPush(
			device.token,
			device.environment === "production" ? "production" : "sandbox",
			alert,
		);
		if (result.ok) sent++;
		else if (result.gone)
			await db.delete(pushDevices).where(eq(pushDevices.token, device.token));
		else console.warn(`push: ${kind} not sent: ${result.reason}`);
	}
	return sent;
};

interface WrittenTransaction {
	amount: string | number;
	type: "expense" | "earning";
	categoryId: string;
	description: string;
	year: string;
	month: string;
}

/**
 * Runs after a transaction is created. Never throws: a failed push must not
 * fail the write, so callers fire and forget.
 */
export const afterTransactionCreated = async (
	row: WrittenTransaction,
	actorUid: string,
) => {
	if (!apnsConfigured || row.type !== "expense") return;
	try {
		// API tokens (other services) aren't a person: nobody is "the other one".
		const person = actorUid.startsWith("token:") ? undefined : actorUid;
		const amount = Number(row.amount);
		const [category] = await db
			.select()
			.from(categories)
			.where(eq(categories.id, row.categoryId));

		if (person) {
			const [actor] = await db.select().from(users).where(eq(users.id, person));
			const who =
				actor?.displayName?.split(" ")[0] ?? actor?.email ?? "Someone";
			await deliver(
				"partner",
				{
					title: `${who} spent ${money(amount)}`,
					body: [row.description, categoryLabel(category?.name)]
						.filter(Boolean)
						.join(" · "),
					data: { open: "activity" },
					threadId: "partner",
				},
				{
					exceptUid: person,
					accept: (prefs) =>
						amount >= (prefs.largeExpense ?? DEFAULT_LARGE_EXPENSE),
				},
			);
		}

		if (!category?.excludeFromBudget) await checkBudgets(row, amount, person);
	} catch (error) {
		console.warn("push: after transaction failed", error);
	}
};

/** Alerts when this expense pushed the month past 80% or 100% of a budget. */
const checkBudgets = async (
	row: WrittenTransaction,
	amount: number,
	actorUid: string | undefined,
) => {
	const now = new Date();
	// Back-dated entries for past months don't warrant an alert.
	if (
		row.year !== String(now.getFullYear()) ||
		row.month !== MONTHS[now.getMonth()]
	)
		return;
	const [setting] = await db
		.select()
		.from(settings)
		.where(eq(settings.key, "budgets"));
	const limits = ((setting?.value as { limits?: Record<string, number> })
		?.limits ?? {}) as Record<string, number>;
	const keys = ["total", row.categoryId].filter((key) => limits[key] > 0);
	if (!keys.length) return;

	const spent = await db
		.select({
			categoryId: transactions.categoryId,
			total: sql<string>`sum(${transactions.amount})`,
		})
		.from(transactions)
		.innerJoin(categories, eq(categories.id, transactions.categoryId))
		.where(
			and(
				eq(transactions.year, row.year),
				eq(transactions.month, row.month),
				eq(transactions.type, "expense"),
				eq(categories.excludeFromBudget, false),
			),
		)
		.groupBy(transactions.categoryId);
	const byCategory = new Map(spent.map((s) => [s.categoryId, Number(s.total)]));
	const total = [...byCategory.values()].reduce((a, b) => a + b, 0);

	const period = `${row.year}-${String(now.getMonth() + 1).padStart(2, "0")}`;
	for (const key of keys) {
		const after = key === "total" ? total : (byCategory.get(key) ?? 0);
		const before = after - amount;
		const limit = limits[key];
		const level = after >= limit ? 100 : after >= limit * 0.8 ? 80 : 0;
		if (!level || before >= (level === 100 ? limit : limit * 0.8)) continue;
		if (!(await firstTime(`budget:${period}:${key}:${level}`))) continue;

		let name = "Monthly budget";
		if (key !== "total") {
			const [category] = await db
				.select()
				.from(categories)
				.where(eq(categories.id, key));
			name = categoryLabel(category?.name);
		}
		await deliver(
			"budget",
			{
				title:
					level === 100
						? `${name}: over budget`
						: `${name}: 80% of the budget used`,
				body:
					level === 100
						? `${money(after)} of ${money(limit)}, ${money(after - limit)} over.`
						: `${money(after)} of ${money(limit)}, ${money(limit - after)} left this month.`,
				collapseId: `budget-${period}-${key}`,
				data: { open: "budgets" },
				threadId: "budget",
			},
			{ exceptUid: actorUid },
		);
	}
};

/** New movements nobody reviewed yet, and bank access running out. */
export const checkBank = async () => {
	if (!apnsConfigured) return;
	try {
		const since = new Date(Date.now() - 3 * 86_400_000);
		const fresh = await db
			.select()
			.from(bankTransactions)
			.where(
				and(
					eq(bankTransactions.status, "new"),
					gt(bankTransactions.createdAt, since),
				),
			);
		const unseen = [];
		for (const movement of fresh)
			if (await firstTime(`bank:${movement.id}`)) unseen.push(movement);
		if (unseen.length) {
			const first = unseen
				.slice(0, 2)
				.map(
					(m) =>
						`${m.counterparty || m.description || "Movement"} ${m.type === "expense" ? "−" : "+"}${money(Number(m.amount))}`,
				);
			await deliver("bank", {
				title:
					unseen.length === 1
						? "1 bank movement to review"
						: `${unseen.length} bank movements to review`,
				body:
					first.join(", ") +
					(unseen.length > 2 ? ` and ${unseen.length - 2} more` : ""),
				collapseId: "bank-inbox",
				data: { open: "inbox" },
				threadId: "bank",
			});
		}

		const soon = await db
			.select()
			.from(bankSessions)
			.where(
				and(
					gte(bankSessions.validUntil, new Date()),
					lte(bankSessions.validUntil, new Date(Date.now() + 7 * 86_400_000)),
				),
			);
		for (const session of soon) {
			const days = Math.ceil(
				(session.validUntil.getTime() - Date.now()) / 86_400_000,
			);
			const step = days <= 1 ? 1 : 7;
			if (!(await firstTime(`consent:${session.id}:${step}`))) continue;
			await deliver("consent", {
				title: `${session.aspspName} access ends ${days <= 1 ? "tomorrow" : `in ${days} days`}`,
				body: "Reconnect it from the Bank page to keep movements coming in.",
				collapseId: `consent-${session.id}`,
				data: { open: "bank" },
				threadId: "bank",
			});
		}
	} catch (error) {
		console.warn("push: bank check failed", error);
	}
};

/** Monday from 9:00, household time: last week's spending against the usual. */
export const checkDigest = async (now = new Date()) => {
	if (!apnsConfigured) return;
	try {
		const { date, hour } = localClock(now);
		if (weekdayOf(date) !== 1 || hour < 9) return;
		if (!(await firstTime(`digest:${date}`))) return;
		const rows = await db
			.select({
				date: transactions.date,
				amount: transactions.amount,
				categoryId: transactions.categoryId,
				name: categories.name,
			})
			.from(transactions)
			.innerJoin(categories, eq(categories.id, transactions.categoryId))
			.where(
				and(
					eq(transactions.type, "expense"),
					eq(categories.excludeFromBudget, false),
					gte(transactions.date, addDays(date, -7 * (DIGEST_WEEKS + 1))),
					lt(transactions.date, date),
				),
			);
		const digest = weekDigest(
			rows.map((r) => ({ ...r, amount: Number(r.amount) })),
			date,
		);
		if (!digest) return;
		await deliver("digest", {
			title: `Last week: ${money(digest.spent)} spent`,
			body: [
				digest.usual === null
					? null
					: Math.abs(digest.spent - digest.usual) < digest.usual * 0.05
						? "About the usual"
						: `${money(Math.abs(digest.spent - digest.usual))} ${digest.spent > digest.usual ? "more" : "less"} than usual`,
				digest.top
					? `most on ${categoryLabel(digest.top.name)}, ${money(digest.top.total)}`
					: null,
			]
				.filter(Boolean)
				.join(" · "),
			collapseId: "digest",
			data: { open: "activity" },
			threadId: "digest",
		});
	} catch (error) {
		console.warn("push: digest failed", error);
	}
};

export const startNotifyScheduler = () => {
	if (!apnsConfigured) {
		console.log("push: APNs not configured, notifications off");
		return;
	}
	console.log("push: APNs configured");
	setTimeout(checkBank, 60_000);
	setInterval(checkBank, 10 * 60_000);
	setInterval(() => void checkDigest(), 10 * 60_000);
};
