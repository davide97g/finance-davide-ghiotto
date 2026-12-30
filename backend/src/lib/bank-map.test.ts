import { describe, expect, test } from "bun:test";
import {
	daysBefore,
	mapTransactions,
	monthName,
	pickBalance,
} from "./bank-map";
import type { BankTransaction } from "./enablebanking";

const tx = (overrides: Partial<BankTransaction> = {}): BankTransaction => ({
	transaction_amount: { currency: "EUR", amount: "4.50" },
	credit_debit_indicator: "DBIT",
	status: "BOOK",
	booking_date: "2026-12-10",
	creditor: { name: "Bar  Centrale" },
	remittance_information: ["Pagamento POS", "Bar Centrale"],
	...overrides,
});

describe("mapTransactions", () => {
	test("maps a card payment to an expense", () => {
		const [row] = mapTransactions([tx({ entry_reference: "ref-1" })]);
		expect(row).toMatchObject({
			externalId: "ref-1",
			date: "2026-12-10",
			amount: "4.50",
			type: "expense",
			counterparty: "Bar Centrale",
			description: "Pagamento POS Bar Centrale",
		});
	});

	test("credits are earnings, counterparty is the debtor", () => {
		const [row] = mapTransactions([
			tx({
				credit_debit_indicator: "CRDT",
				debtor: { name: "ACME SpA" },
				transaction_amount: { currency: "EUR", amount: "2100.00" },
				remittance_information: [],
			}),
		]);
		expect(row.type).toBe("earning");
		expect(row.counterparty).toBe("ACME SpA");
		expect(row.description).toBe("ACME SpA");
	});

	test("no remittance text: the bank's note, then the kind of movement", () => {
		const bare = tx({
			remittance_information: null,
			bank_transaction_code: { description: "Card payment" },
		});
		const [kind, note] = mapTransactions([bare, { ...bare, note: "Table 4" }]);
		expect(kind.description).toBe("Card payment");
		expect(note.description).toBe("Table 4");
	});

	test("negative amount without indicator is an expense, stored positive", () => {
		const [row] = mapTransactions([
			tx({
				credit_debit_indicator: undefined as unknown as "DBIT",
				transaction_amount: { currency: "EUR", amount: "-12.30" },
			}),
		]);
		expect(row.type).toBe("expense");
		expect(row.amount).toBe("12.30");
	});

	test("skips pending and zero movements", () => {
		expect(
			mapTransactions([
				tx({ status: "PDNG" }),
				tx({ transaction_amount: { currency: "EUR", amount: "0" } }),
			]),
		).toEqual([]);
	});

	test("identical movements without reference get distinct, stable ids", () => {
		const first = mapTransactions([tx(), tx()]).map((r) => r.externalId);
		const again = mapTransactions([tx(), tx()]).map((r) => r.externalId);
		expect(first[0]).not.toBe(first[1]);
		expect(again).toEqual(first);
	});
});

describe("helpers", () => {
	test("pickBalance prefers available over booked", () => {
		const balance = pickBalance([
			{
				name: "b",
				balance_type: "CLBD",
				balance_amount: { currency: "EUR", amount: "1" },
			},
			{
				name: "a",
				balance_type: "ITAV",
				balance_amount: { currency: "EUR", amount: "2" },
			},
		]);
		expect(balance.balance_type).toBe("ITAV");
	});

	test("monthName and daysBefore", () => {
		expect(monthName("2026-03-01")).toBe("March");
		expect(daysBefore(7, new Date("2026-12-19T10:00:00Z"))).toBe("2026-12-12");
	});
});
