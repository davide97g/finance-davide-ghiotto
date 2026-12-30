import type { IRecurring } from "../models/recurring";
import type { ITransaction, Transaction } from "../models/transaction";

/**
 * Writes the server has not confirmed yet, replayed in order. Ids are made
 * here and kept by the server, so sending an op twice changes nothing.
 * Storage and network live in `stores/outbox.ts`; this part is pure.
 */
export type OutboxOp = {
	opId: string;
	attempts?: number;
	/** Went out at least once: the server may have it, whatever we heard back. */
	tried?: boolean;
} & (
	| { kind: "create" | "update"; id: string; payload: ITransaction }
	| { kind: "delete"; id: string }
	| { kind: "recurring"; id: string; payload: IRecurring }
);

const ALPHABET =
	"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** Same shape as the server's ids. */
export const makeId = (length = 20) =>
	Array.from(
		crypto.getRandomValues(new Uint32Array(length)),
		(n) => ALPHABET[n % ALPHABET.length],
	).join("");

/**
 * Adds an op, folding it into what already waits: an edit rewrites the queued
 * create or update, a delete cancels a create that never left. `sending` is
 * already on its way and is left alone, and so is a create that was tried: the
 * server may hold it, and would answer a replay with the row it stored first.
 */
export const enqueue = (
	ops: OutboxOp[],
	op: OutboxOp,
	sending: string | null = null,
): OutboxOp[] => {
	const open = (o: OutboxOp) =>
		o.kind !== "recurring" &&
		o.id === op.id &&
		o.opId !== sending &&
		!(o.kind === "create" && o.tried);
	if (op.kind === "update") {
		const index = ops.findIndex(
			(o) => open(o) && (o.kind === "create" || o.kind === "update"),
		);
		if (index >= 0)
			return ops.map((o, i) =>
				i === index ? ({ ...o, payload: op.payload } as OutboxOp) : o,
			);
	}
	if (op.kind === "delete") {
		const unsent = ops.some((o) => open(o) && o.kind === "create");
		const rest = ops.filter((o) => !open(o));
		return unsent ? rest : [...rest, op];
	}
	return [...ops, op];
};

/** Server rows of a year with the unsent writes laid over them. */
export const overlay = (
	rows: Transaction[],
	ops: OutboxOp[],
	year: number,
): Transaction[] => {
	let result = rows;
	for (const op of ops) {
		if (op.kind === "recurring") continue;
		result = result.filter((t) => t.id !== op.id);
		if (op.kind !== "delete" && Number(op.payload.year) === year)
			result = [...result, { ...op.payload, id: op.id, pending: true }];
	}
	return result;
};
