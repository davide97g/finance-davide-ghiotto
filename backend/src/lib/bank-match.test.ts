import { describe, expect, test } from "bun:test";
import { type MatchMovement, type MatchTransaction, pairUp } from "./bank-pair";

const m = (
	id: string,
	date: string,
	amountEur: string | null,
	extra: Partial<MatchMovement> = {},
): MatchMovement => ({
	id,
	date,
	type: "expense",
	amountEur,
	eligible: true,
	...extra,
});
const t = (
	id: string,
	date: string,
	amount: string,
	extra: Partial<MatchTransaction> = {},
): MatchTransaction => ({ id, date, type: "expense", amount, ...extra });

describe("pairUp", () => {
	test("links one movement to the one transaction like it", () => {
		expect(
			pairUp(
				[m("m1", "2026-12-12", "64.20")],
				[t("t1", "2026-12-10", "64.2")],
				new Set(),
			),
		).toEqual([{ movementId: "m1", transactionId: "t1" }]);
	});

	test("needs the exact cent, the same type and at most 3 days apart", () => {
		const movements = [m("m1", "2026-12-12", "64.20")];
		expect(
			pairUp(movements, [t("t1", "2026-12-12", "64.21")], new Set()),
		).toEqual([]);
		expect(
			pairUp(
				movements,
				[t("t1", "2026-12-12", "64.20", { type: "earning" })],
				new Set(),
			),
		).toEqual([]);
		expect(
			pairUp(movements, [t("t1", "2026-12-08", "64.20")], new Set()),
		).toEqual([]);
		expect(
			pairUp(movements, [t("t1", "2026-12-09", "64.20")], new Set()),
		).toHaveLength(1);
	});

	test("two transactions that could match: left for a person", () => {
		expect(
			pairUp(
				[m("m1", "2026-12-12", "3.50")],
				[t("t1", "2026-12-11", "3.50"), t("t2", "2026-12-12", "3.50")],
				new Set(),
			),
		).toEqual([]);
	});

	test("two movements that could match one transaction: left for a person", () => {
		expect(
			pairUp(
				[m("m1", "2026-12-12", "3.50"), m("m2", "2026-12-13", "3.50")],
				[t("t1", "2026-12-12", "3.50")],
				new Set(),
			),
		).toEqual([]);
	});

	test("a transaction already linked is out of the game", () => {
		expect(
			pairUp(
				[m("m1", "2026-12-12", "3.50")],
				[t("t1", "2026-12-12", "3.50"), t("t2", "2026-12-12", "3.50")],
				new Set(["t1"]),
			),
		).toEqual([{ movementId: "m1", transactionId: "t2" }]);
	});

	test("an unlinked movement never pairs, and still blocks its rival", () => {
		const tx = [t("t1", "2026-12-12", "9.99")];
		expect(
			pairUp(
				[m("m1", "2026-12-12", "9.99", { eligible: false })],
				tx,
				new Set(),
			),
		).toEqual([]);
		expect(
			pairUp(
				[
					m("m1", "2026-12-12", "9.99", { eligible: false }),
					m("m2", "2026-12-12", "9.99"),
				],
				tx,
				new Set(),
			),
		).toEqual([]);
	});

	test("movements without a euro amount are skipped", () => {
		expect(
			pairUp(
				[m("m1", "2026-12-12", null)],
				[t("t1", "2026-12-12", "1")],
				new Set(),
			),
		).toEqual([]);
	});

	test("same amount far apart in time: each pairs with its own", () => {
		expect(
			pairUp(
				[m("m1", "2026-11-01", "950.00"), m("m2", "2026-12-01", "950.00")],
				[t("t1", "2026-11-01", "950"), t("t2", "2026-12-02", "950")],
				new Set(),
			),
		).toEqual([
			{ movementId: "m1", transactionId: "t1" },
			{ movementId: "m2", transactionId: "t2" },
		]);
	});
});
