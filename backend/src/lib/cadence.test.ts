import { describe, expect, test } from "bun:test";
import { addMonthsTo, detect, type MoneyEvent, payeeKey } from "./cadence";

const event = (
	date: string,
	label: string,
	amount: number,
	extra: Partial<MoneyEvent> = {},
): MoneyEvent => ({
	date,
	label,
	amount,
	type: "expense",
	categoryId: "c",
	paidBy: null,
	recurringId: null,
	...extra,
});

describe("payeeKey", () => {
	test("bank noise does not split a payee", () => {
		expect(payeeKey("NETFLIX.COM 8842")).toBe(payeeKey("Netflix"));
		expect(payeeKey("Bitrock S.r.l.")).not.toBe("");
	});
	test("different names stay apart", () => {
		expect(payeeKey("Stipendio")).not.toBe(payeeKey("Stipendio Kri"));
	});
});

test("a month later never skips a short month", () => {
	expect(addMonthsTo("2026-01-31", 1)).toBe("2026-02-28");
	expect(addMonthsTo("2026-12-15", 1)).toBe("2027-01-15");
});

describe("detect", () => {
	const netflix = ["2026-09-05", "2026-10-05", "2026-11-05", "2026-12-05"];

	test("finds a monthly subscription and its next charge", () => {
		const [found] = detect(
			netflix.map((d) => event(d, "Netflix", 13.99)),
			"2026-12-20",
		);
		expect(found).toMatchObject({
			everyMonths: 1,
			amount: 13.99,
			fixed: true,
			nextDate: "2027-01-05",
			priceChange: null,
		});
	});

	test("flags a price increase", () => {
		const [found] = detect(
			netflix.map((d, i) => event(d, "Netflix", i === 3 ? 15.99 : 13.99)),
			"2026-12-20",
		);
		expect(found.amount).toBe(15.99);
		expect(found.priceChange).toEqual({
			from: 13.99,
			to: 15.99,
			date: "2026-12-05",
		});
	});

	test("a variable bill is monthly, without price alerts", () => {
		const amounts = [80, 95, 110, 90];
		const [found] = detect(
			netflix.map((d, i) => event(d, "Luce e gas", amounts[i])),
			"2026-12-20",
		);
		expect(found).toMatchObject({ fixed: false, amount: 92.5 });
		expect(found.priceChange).toBeNull();
	});

	test("weekly groceries are not a subscription", () => {
		const events = Array.from({ length: 12 }, (_, i) =>
			event(`2026-12-${String(i * 2 + 1).padStart(2, "0")}`, "Esselunga", 50),
		);
		expect(detect(events, "2026-12-28")).toEqual([]);
	});

	test("a cancelled subscription drops out", () => {
		const events = netflix.map((d) => event(d, "Netflix", 13.99));
		expect(detect(events, "2027-01-19")).toHaveLength(1);
		expect(detect(events, "2027-01-25")).toEqual([]);
	});

	test("yearly needs the amounts to agree", () => {
		const pair = (second: number) =>
			detect(
				[
					event("2025-06-01", "Bollo", 200),
					event("2026-06-02", "Bollo", second),
				],
				"2026-12-20",
			);
		expect(pair(205)).toHaveLength(1);
		expect(pair(400)).toEqual([]);
	});
});
