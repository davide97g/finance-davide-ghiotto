import { expect, test } from "bun:test";
import { settle } from "./settle";

test("the one who paid less owes half the difference", () => {
	expect(
		settle(
			new Map([
				["d", 300],
				["k", 100],
			]),
		),
	).toEqual([{ from: "k", to: "d", amount: 100 }]);
});
test("even, or alone: nothing to settle", () => {
	expect(
		settle(
			new Map([
				["d", 50],
				["k", 50],
			]),
		),
	).toEqual([]);
	expect(settle(new Map([["d", 50]]))).toEqual([]);
});
test("three people", () => {
	const t = settle(
		new Map([
			["a", 90],
			["b", 0],
			["c", 0],
		]),
	);
	expect(t).toEqual([
		{ from: "b", to: "a", amount: 30 },
		{ from: "c", to: "a", amount: 30 },
	]);
});
