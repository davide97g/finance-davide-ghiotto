/**
 * Enable Banking payloads -> rows, free of the database so it can be tested
 * on its own.
 */
import type { Balance, BankTransaction } from "./enablebanking";

export interface MappedBankTransaction {
	externalId: string;
	date: string;
	amount: string;
	currency: string;
	type: "expense" | "earning";
	counterparty: string | null;
	description: string;
	raw: BankTransaction;
}

const clean = (value?: string | null) =>
	value?.replace(/\s+/g, " ").trim() || null;

const sha256 = (value: string) =>
	new Bun.CryptoHasher("sha256").update(value).digest("hex").slice(0, 32);

/**
 * What the movement was for: the remittance text, else the bank's note, else
 * the kind of movement ("Card payment"). The payee is the last resort, since
 * the apps already show it as the title.
 */
export const describe = (
	item: Pick<
		BankTransaction,
		"remittance_information" | "note" | "bank_transaction_code"
	>,
	counterparty: string | null,
) =>
	(
		clean((item.remittance_information ?? []).join(" ")) ??
		clean(item.note) ??
		clean(item.bank_transaction_code?.description) ??
		counterparty ??
		""
	).slice(0, 500);

/**
 * Only booked movements: a pending card payment changes amount or reference
 * when it books, and would then show up twice.
 *
 * The id is the bank's `entry_reference` when there is one. Without it the
 * content is hashed, and identical movements on the same day (two coffees)
 * are told apart by their position in the bank's list, which is stable from
 * one sync to the next.
 */
export const mapTransactions = (
	items: BankTransaction[],
): MappedBankTransaction[] => {
	const seen = new Map<string, number>();
	const mapped: MappedBankTransaction[] = [];

	for (const item of items) {
		if (item.status && item.status !== "BOOK") continue;
		const date =
			item.booking_date ?? item.value_date ?? item.transaction_date ?? null;
		if (!date) continue;

		const value = Number(item.transaction_amount.amount);
		if (!Number.isFinite(value) || value === 0) continue;
		const outgoing = item.credit_debit_indicator
			? item.credit_debit_indicator === "DBIT"
			: value < 0;

		const counterparty = clean(
			outgoing ? item.creditor?.name : item.debtor?.name,
		);
		const remittance = clean((item.remittance_information ?? []).join(" "));

		let externalId = clean(item.entry_reference);
		if (!externalId) {
			const fingerprint = [
				date,
				Math.abs(value).toFixed(2),
				outgoing ? "D" : "C",
				counterparty ?? "",
				remittance ?? "",
			].join("|");
			const n = (seen.get(fingerprint) ?? 0) + 1;
			seen.set(fingerprint, n);
			externalId = `h:${sha256(fingerprint)}${n > 1 ? `#${n}` : ""}`;
		}

		mapped.push({
			externalId,
			date,
			amount: Math.abs(value).toFixed(2),
			currency: item.transaction_amount.currency,
			type: outgoing ? "expense" : "earning",
			counterparty,
			description: describe(item, counterparty),
			raw: item,
		});
	}
	return mapped;
};

/** Available balance first, booked balance as the fallback. */
const BALANCE_PREFERENCE = [
	"ITAV",
	"CLAV",
	"XPCD",
	"ITBD",
	"CLBD",
	"OPAV",
	"OPBD",
];

export const pickBalance = (balances: Balance[]) => {
	const rank = (balance: Balance) => {
		const index = BALANCE_PREFERENCE.indexOf(balance.balance_type);
		return index < 0 ? BALANCE_PREFERENCE.length : index;
	};
	return [...balances].sort((a, b) => rank(a) - rank(b))[0];
};

/** `YYYY-MM-DD`, `days` before `from`. */
export const daysBefore = (days: number, from = new Date()) =>
	new Date(from.getTime() - days * 86_400_000).toISOString().slice(0, 10);

/** English month name, the form `transactions.month` is stored in. */
export const monthName = (date: string) =>
	new Date(`${date}T00:00:00Z`).toLocaleString("en-US", {
		month: "long",
		timeZone: "UTC",
	});
