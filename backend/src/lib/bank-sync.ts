/**
 * Pulls balances and booked transactions from the linked banks into
 * `bank_transactions`, where they wait in the inbox to be imported, matched
 * or dismissed. Re-running is safe: rows are unique per account and
 * external id, so a repeated window only adds what is new.
 */
import { and, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { db } from "../db/client";
import { bankAccounts, bankSessions, bankTransactions } from "../db/schema";
import { recordBalanceSnapshots } from "./balance-snapshots";
import { automateInbox } from "./bank-automate";
import { daysBefore, describe, mapTransactions, pickBalance } from "./bank-map";
import { autoMatch } from "./bank-match";
import {
	type BankTransaction,
	type CreatedSession,
	EnableBanking,
	isConfigured,
	type PsuContext,
} from "./enablebanking";
import { ecbRate, eurAmount } from "./fx";
import { newId } from "./id";
import { publish } from "./realtime";

const HOUR_MS = 60 * 60 * 1000;
/** How far back the first sync of an account reaches. */
const HISTORY_DAYS = Number(process.env.BANK_HISTORY_DAYS ?? 90);
/** Later syncs re-read this many days, for movements that book late. */
const OVERLAP_DAYS = 7;

const message = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

/** Stores a freshly authorised consent and the accounts it covers. */
export const saveSession = async (session: CreatedSession) => {
	const validUntil = new Date(session.access.valid_until);
	await db.transaction(async (tx) => {
		await tx
			.insert(bankSessions)
			.values({
				id: session.session_id,
				aspspName: session.aspsp.name,
				aspspCountry: session.aspsp.country,
				status: "AUTHORIZED",
				validUntil,
			})
			.onConflictDoNothing();

		for (const account of session.accounts) {
			const values = {
				uid: account.uid,
				sessionId: session.session_id,
				aspspName: session.aspsp.name,
				name: account.name ?? account.product ?? account.details ?? null,
				iban:
					account.account_id?.iban ??
					account.account_id?.other?.identification ??
					null,
				currency: account.currency ?? null,
				lastSyncError: null,
			};
			await tx
				.insert(bankAccounts)
				.values({
					id: newId(),
					identificationHash: account.identification_hash,
					...values,
				})
				// A renewed consent re-attaches the same account, history intact.
				.onConflictDoUpdate({
					target: bankAccounts.identificationHash,
					set: values,
				});
		}
	});
	publish("bank", "create");
};

/** Session status straight from Enable Banking, so expiry shows in the app. */
const refreshSessions = async () => {
	const sessions = await db
		.select()
		.from(bankSessions)
		.where(eq(bankSessions.status, "AUTHORIZED"));
	for (const session of sessions) {
		try {
			const info = await EnableBanking.getSession(session.id);
			await db
				.update(bankSessions)
				.set({
					status: info.status,
					validUntil: new Date(info.access.valid_until),
				})
				.where(eq(bankSessions.id, session.id));
		} catch (error) {
			console.error(
				`bank: session ${session.id} refresh failed`,
				message(error),
			);
		}
	}
};

const syncAccount = async (
	account: typeof bankAccounts.$inferSelect,
	session: typeof bankSessions.$inferSelect,
	psu?: PsuContext,
) => {
	if (session.status !== "AUTHORIZED" || session.validUntil < new Date()) {
		await db
			.update(bankAccounts)
			.set({ lastSyncError: "Consent expired: reconnect the bank" })
			.where(eq(bankAccounts.id, account.id));
		return 0;
	}

	try {
		const balance = pickBalance(await EnableBanking.balances(account.uid, psu));

		const dateFrom = account.lastSyncAt
			? daysBefore(OVERLAP_DAYS, account.lastSyncAt)
			: daysBefore(HISTORY_DAYS);
		const items = mapTransactions(
			await EnableBanking.transactions(account.uid, dateFrom, psu),
		);

		let added = 0;
		for (let i = 0; i < items.length; i += 200) {
			const inserted = await db
				.insert(bankTransactions)
				.values(
					items.slice(i, i + 200).map((item) => ({
						id: newId(),
						accountId: account.id,
						...item,
					})),
				)
				.onConflictDoNothing()
				.returning({ id: bankTransactions.id });
			added += inserted.length;
		}

		const balanceEur = balance
			? await balanceInEur(
					balance.balance_amount.amount,
					balance.balance_amount.currency,
				)
			: null;
		await db
			.update(bankAccounts)
			.set({
				lastSyncAt: new Date(),
				lastSyncError: null,
				...(balance
					? {
							balance: Number(balance.balance_amount.amount).toFixed(2),
							balanceEur,
							balanceAt: new Date(),
							currency: account.currency ?? balance.balance_amount.currency,
						}
					: {}),
			})
			.where(eq(bankAccounts.id, account.id));
		return added;
	} catch (error) {
		console.error(`bank: sync of ${account.aspspName} failed`, message(error));
		await db
			.update(bankAccounts)
			.set({ lastSyncError: message(error).slice(0, 500) })
			.where(eq(bankAccounts.id, account.id));
		return 0;
	}
};

/**
 * Movements stored with no text of their own (empty, or a copy of the payee)
 * get it from the saved bank payload, when that has any.
 */
const fillDescriptions = async () => {
	const rows = await db
		.select({
			id: bankTransactions.id,
			counterparty: bankTransactions.counterparty,
			description: bankTransactions.description,
			raw: bankTransactions.raw,
		})
		.from(bankTransactions)
		.where(
			or(
				eq(bankTransactions.description, ""),
				eq(bankTransactions.description, bankTransactions.counterparty),
			),
		);
	let filled = 0;
	for (const row of rows) {
		const description = describe(row.raw as BankTransaction, row.counterparty);
		if (description === row.description) continue;
		await db
			.update(bankTransactions)
			.set({ description })
			.where(eq(bankTransactions.id, row.id));
		filled++;
	}
	if (filled) publish("bank", "update");
	return filled;
};

const today = () => new Date().toISOString().slice(0, 10);

const balanceInEur = async (amount: string, currency: string | null) => {
	const rate = await ecbRate(currency ?? "EUR", today());
	return rate ? (Number(amount) / rate).toFixed(2) : null;
};

/**
 * Euro amounts still missing (rows from before conversion existed, or a day
 * the ECB could not be reached), then the automatic matching. Safe to run
 * any time; failures only log, they never fail a sync.
 */
export const reconcileBank = async () => {
	try {
		await db
			.update(bankTransactions)
			.set({ amountEur: bankTransactions.amount })
			.where(
				and(
					isNull(bankTransactions.amountEur),
					eq(bankTransactions.currency, "EUR"),
				),
			);
		const foreign = await db
			.select()
			.from(bankTransactions)
			.where(isNull(bankTransactions.amountEur));
		for (const row of foreign) {
			const amountEur = await eurAmount(row);
			if (amountEur)
				await db
					.update(bankTransactions)
					.set({ amountEur })
					.where(eq(bankTransactions.id, row.id));
		}
		const accounts = await db
			.select()
			.from(bankAccounts)
			.where(
				and(isNotNull(bankAccounts.balance), isNull(bankAccounts.balanceEur)),
			);
		for (const account of accounts) {
			const balanceEur = await balanceInEur(
				account.balance as string,
				account.currency,
			);
			if (balanceEur)
				await db
					.update(bankAccounts)
					.set({ balanceEur })
					.where(eq(bankAccounts.id, account.id));
		}
	} catch (error) {
		console.error("bank: euro conversion failed", message(error));
	}
	try {
		const linked = await autoMatch();
		if (linked)
			console.log(`bank: ${linked} movement(s) matched automatically`);
	} catch (error) {
		console.error("bank: automatic matching failed", message(error));
	}
	try {
		// After matching: what was typed by hand is linked, never imported again.
		const { transfers, imported, dismissed } = await automateInbox();
		if (transfers + imported + dismissed)
			console.log(
				`bank: ${transfers} transfer(s) dismissed, rules imported ${imported} and dismissed ${dismissed}`,
			);
	} catch (error) {
		console.error("bank: rules failed", message(error));
	}
};

export interface SyncResult {
	accounts: number;
	added: number;
}

let running: Promise<SyncResult> | null = null;

/**
 * Syncs every enabled account. Overlapping calls (scheduler and a tap on
 * "sync now") share one run instead of doubling the bank calls.
 */
export const syncBanks = (
	options: { psu?: PsuContext; staleAfterMs?: number } = {},
): Promise<SyncResult> => {
	if (running) return running;
	const { psu, staleAfterMs } = options;
	running = (async () => {
		const now = Date.now();
		const accounts = (
			await db
				.select()
				.from(bankAccounts)
				.where(
					and(
						eq(bankAccounts.enabled, true),
						isNotNull(bankAccounts.sessionId),
					),
				)
		).filter(
			(account) =>
				staleAfterMs === undefined ||
				!account.lastSyncAt ||
				now - account.lastSyncAt.getTime() >= staleAfterMs,
		);
		if (!accounts.length) return { accounts: 0, added: 0 };

		await refreshSessions();
		const sessionIds = [...new Set(accounts.map((a) => a.sessionId as string))];
		const sessions = await db
			.select()
			.from(bankSessions)
			.where(inArray(bankSessions.id, sessionIds));
		const byId = new Map(sessions.map((s) => [s.id, s]));

		let added = 0;
		for (const account of accounts) {
			const session = byId.get(account.sessionId as string);
			if (session) added += await syncAccount(account, session, psu);
		}
		await reconcileBank();
		await recordBalanceSnapshots().catch((e) =>
			console.error("bank: snapshot failed", message(e)),
		);
		publish("bank", "update");
		return { accounts: accounts.length, added };
	})().finally(() => {
		running = null;
	});
	return running;
};

/**
 * Banks allow four unattended reads a day per account and each sync makes two
 * (balances, transactions), so twice a day is the default. The hourly tick
 * only syncs accounts older than that, so redeploys and restarts never add
 * reads.
 */
export const startBankScheduler = () => {
	if (!isConfigured()) {
		console.log("bank: Enable Banking not configured, scheduler off");
		return;
	}
	const hours = Number(process.env.BANK_SYNC_HOURS ?? 12);
	const staleAfterMs = hours * HOUR_MS - 5 * 60_000;
	const tick = () =>
		syncBanks({ staleAfterMs })
			.then(({ accounts, added }) => {
				if (accounts)
					console.log(
						`bank: ${added} new movement(s) from ${accounts} account(s)`,
					);
			})
			.catch((error) => console.error("bank sync failed", message(error)));
	setTimeout(tick, 60_000);
	setInterval(tick, HOUR_MS);
	setTimeout(
		() =>
			fillDescriptions()
				.then((n) => {
					if (n) console.log(`bank: ${n} description(s) filled in`);
				})
				.catch((error) =>
					console.error("bank: filling descriptions failed", message(error)),
				),
		10_000,
	);
	// Fills euro amounts and matches once at boot, even with no sync due.
	setTimeout(() => void reconcileBank(), 20_000);
};
