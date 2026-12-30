import { describe, expect, test } from "bun:test";
import { type AutoMovement, pairTransfers, ruleFor } from "./bank-auto";
import { collapseSplits } from "./bank-pair";

const accounts = [
	{ id: "a", iban: "IT60 X054 2811 1010 0000 0123 456" },
	{ id: "b", iban: "LT123250012345678901" },
];
const move = (id: string, extra: Partial<AutoMovement>): AutoMovement => ({
	id,
	accountId: "a",
	date: "2026-12-10",
	type: "expense",
	cents: 50000,
	text: "",
	...extra,
});
const into = move("in", {
	accountId: "b",
	type: "earning",
	date: "2026-12-11",
});

describe("pairTransfers", () => {
	test("pairs when one side names the other account", () => {
		const out = move("out", { text: "Bonifico LT12 3250 0123 4567 8901" });
		expect(pairTransfers([out, into], accounts, [])).toEqual([["out", "in"]]);
	});
	test("pairs when both sides name an owner", () => {
		const out = move("out", { text: "Bonifico a Mario ROSSI" });
		const back = { ...into, text: "From ROSSI MARIO" };
		expect(pairTransfers([out, back], accounts, ["Mario Rossi"])).toHaveLength(
			1,
		);
		expect(pairTransfers([out, into], accounts, ["Mario Rossi"])).toEqual([]);
	});
	test("equal amounts alone prove nothing", () => {
		expect(pairTransfers([move("out", {}), into], accounts, [])).toEqual([]);
	});
	test("ambiguous amounts stay in the inbox", () => {
		const text = "LT123250012345678901";
		expect(
			pairTransfers(
				[move("x", { text }), move("y", { text }), into],
				accounts,
				[],
			),
		).toEqual([]);
	});
	test("same account is never a transfer", () => {
		const text = "IT60X0542811101000000123456";
		expect(
			pairTransfers(
				[move("out", { text }), { ...into, accountId: "a" }],
				accounts,
				[],
			),
		).toEqual([]);
	});
});

describe("ruleFor", () => {
	const rules = [
		{ id: "1", pattern: "amazon", type: "expense" as const },
		{ id: "2", pattern: "Amazon Prime", type: "expense" as const },
		{ id: "3", pattern: "caffè", type: "expense" as const },
	];
	const find = (counterparty: string, type = "expense") =>
		ruleFor({ type, counterparty, description: "" }, rules)?.id ?? null;
	test("longest pattern wins, case and accents ignored", () => {
		expect(find("AMAZON PRIME IT")).toBe("2");
		expect(find("Amazon EU")).toBe("1");
		expect(find("BAR CAFFE ROMA")).toBe("3");
	});
	test("a refund does not match an expense rule", () => {
		expect(find("Amazon EU", "earning")).toBeNull();
	});
});

test("split rows count as one payment", () => {
	const row = (id: string, amount: string, splitId: string | null) => ({
		id,
		amount,
		splitId,
		date: "2026-12-10",
		type: "expense" as const,
	});
	const rows = [
		row("1", "50.10", "s"),
		row("2", "29.90", "s"),
		row("3", "5.00", null),
	];
	const merged = collapseSplits(rows, new Set());
	expect(merged.map((r) => [r.id, r.amount])).toEqual([
		["3", "5.00"],
		["1", "80.00"],
	]);
	expect(collapseSplits(rows, new Set(["2"])).map((r) => r.id)).toEqual(["3"]);
});
