import { describe, expect, test } from "bun:test";
import type { ITransaction, Transaction } from "../models/transaction";
import { enqueue, makeId, type OutboxOp, overlay } from "./outbox";
import { splitParts, splitValid } from "./split";

const payload = (amount: number, year = "2026"): ITransaction => ({
	date: `${year}-12-30`,
	month: "December",
	year,
	amount,
	description: "",
	category: "c",
	type: "expense",
});
const op = (kind: "create" | "update", id: string, amount = 1): OutboxOp => ({
	opId: `${kind}-${id}-${amount}`,
	kind,
	id,
	payload: payload(amount),
});
const del = (id: string): OutboxOp => ({ opId: `d-${id}`, kind: "delete", id });

describe("outbox", () => {
	test("ids have the shape the server accepts", () => {
		expect(makeId()).toMatch(/^[A-Za-z0-9]{20}$/);
	});
	test("an edit folds into the queued create", () => {
		const ops = enqueue([op("create", "a", 1)], op("update", "a", 2));
		expect(ops).toHaveLength(1);
		expect(ops[0]).toMatchObject({ kind: "create", payload: { amount: 2 } });
	});
	test("an edit made while the create is on its way waits behind it", () => {
		const first = op("create", "a", 1);
		expect(enqueue([first], op("update", "a", 2), first.opId)).toHaveLength(2);
	});
	test("deleting what never left sends nothing", () => {
		expect(enqueue([op("create", "a"), op("create", "b")], del("a"))).toEqual([
			op("create", "b"),
		]);
	});
	test("deleting a stored row drops its queued edit", () => {
		expect(enqueue([op("update", "a")], del("a"))).toEqual([del("a")]);
	});
	test("deleting while the create is on its way still sends the delete", () => {
		const first = op("create", "a");
		expect(enqueue([first], del("a"), first.opId)).toEqual([first, del("a")]);
	});
	test("a create that may have arrived keeps its place", () => {
		const first: OutboxOp = { ...op("create", "a"), tried: true };
		const edited = enqueue([first], op("update", "a", 2));
		expect(edited).toEqual([first, op("update", "a", 2)]);
		expect(enqueue(edited, del("a"))).toEqual([first, del("a")]);
	});
	test("a re-read never undoes an unsent write", () => {
		const rows = ["a", "b"].map((id) => ({ ...payload(1), id }) as Transaction);
		const seen = overlay(
			rows,
			[op("update", "a", 9), del("b"), op("create", "c", 3)],
			2026,
		);
		expect(seen.map((t) => [t.id, t.amount, t.pending])).toEqual([
			["a", 9, true],
			["c", 3, true],
		]);
		expect(overlay([], [op("create", "c")], 2025)).toEqual([]);
	});
});

describe("split", () => {
	test("the first part takes the rest, to the cent", () => {
		const parts = splitParts(80.1, [{ category: "b", amount: 33.37 }], "a");
		expect(parts).toEqual([
			{ category: "a", amount: 46.73 },
			{ category: "b", amount: 33.37 },
		]);
		expect(splitValid(parts)).toBe(true);
	});
	test("nothing left for the first part is not valid", () => {
		const over = splitParts(10, [{ category: "b", amount: 10 }], "a");
		expect(splitValid(over)).toBe(false);
		expect(splitValid(splitParts(10, [], "a"))).toBe(false);
	});
});
