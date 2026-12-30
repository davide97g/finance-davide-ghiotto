import { DataBaseClient } from "../api/db";
import { ApiError } from "../api/http";
import { onReconnect, rereadAll } from "../api/realtime";
import { enqueue, type OutboxOp } from "../lib/outbox";
import { useSyncStore } from "./sync";
import { toast } from "./toast";
import { useUserStore } from "./user";

/**
 * The outbox on disk and its replay, like the iOS `AppStore.flush`. Kept in
 * localStorage per user: small, synchronous, and still there after a crash.
 * Every change re-reads it first, so two tabs don't overwrite each other.
 */
const RETRY_MS = 30_000;
const MAX_ATTEMPTS = 5;

const key = () => {
	const uid = useUserStore.getState().user?.uid;
	return uid ? `finance.outbox.${uid}` : null;
};

export const readOutbox = (): OutboxOp[] => {
	const k = key();
	if (!k) return [];
	try {
		return JSON.parse(localStorage.getItem(k) ?? "[]") as OutboxOp[];
	} catch {
		return [];
	}
};

const change = (update: (ops: OutboxOp[]) => OutboxOp[]) => {
	const k = key();
	if (!k) return;
	const ops = update(readOutbox());
	if (ops.length) localStorage.setItem(k, JSON.stringify(ops));
	else localStorage.removeItem(k);
	useSyncStore.getState().setPendingDocs("outbox", ops.length);
};

/** No answer from our server: no network, or the tunnel in front of it is down. */
export const isUnreachable = (error: unknown) =>
	error instanceof ApiError
		? [502, 503, 504].includes(error.status) || error.status >= 520
		: error instanceof TypeError;

const send = async (op: OutboxOp) => {
	switch (op.kind) {
		case "create":
			await DataBaseClient.Transaction.create({ ...op.payload, id: op.id });
			return;
		case "update":
			await DataBaseClient.Transaction.update({ ...op.payload, id: op.id });
			return;
		case "delete":
			await DataBaseClient.Transaction.delete(op.id);
			return;
		case "recurring":
			await DataBaseClient.Recurring.create({ ...op.payload, id: op.id });
	}
};

export type Delivery = "sent" | "waiting" | "refused";

let sending: string | null = null;
let running: Promise<void> | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;
const refused = new Set<string>();
/** Called when the server turned a write down, to show its own state again. */
let onRefused = () => {};
export const setOnRefused = (handler: () => void) => {
	onRefused = handler;
};

const replay = async () => {
	let op = readOutbox()[0];
	while (op) {
		const current = op;
		sending = current.opId;
		change((ops) =>
			ops.map((o) => (o.opId === current.opId ? { ...o, tried: true } : o)),
		);
		let done = true;
		try {
			await send(current);
		} catch (error) {
			const status = error instanceof ApiError ? error.status : 0;
			const gone =
				status === 404 &&
				(current.kind === "update" || current.kind === "delete");
			if (isUnreachable(error) || status === 401) done = false;
			else if (!gone) {
				const attempts = (current.attempts ?? 0) + 1;
				// A 4xx will not change its mind; anything else gets a few tries.
				done = (status >= 400 && status < 500) || attempts >= MAX_ATTEMPTS;
				if (done) {
					refused.add(current.opId);
					onRefused();
				} else
					change((ops) =>
						ops.map((o) => (o.opId === current.opId ? { ...o, attempts } : o)),
					);
			}
		} finally {
			sending = null;
		}
		if (!done) {
			clearTimeout(retry);
			retry = setTimeout(() => void flushOutbox(), RETRY_MS);
			return;
		}
		change((ops) => ops.filter((o) => o.opId !== current.opId));
		op = readOutbox()[0];
	}
};

/** Sends what waits, in order. One run at a time, across tabs too. */
export const flushOutbox = async (): Promise<void> => {
	if (running) {
		await running;
		if (!readOutbox().length || !navigator.onLine) return;
	}
	if (!navigator.onLine || !readOutbox().length) return;
	running ??= (
		navigator.locks
			? navigator.locks.request("finance-outbox", replay)
			: replay()
	).finally(() => {
		running = null;
	}) as Promise<void>;
	await running;
};

/** Queues writes, then tries to send them. The worst outcome of the lot wins. */
export const deliver = async (ops: OutboxOp[]): Promise<Delivery> => {
	change((queue) => ops.reduce((all, op) => enqueue(all, op, sending), queue));
	await flushOutbox();
	const ids = new Set(ops.map((o) => o.opId));
	const lost = ops.some((o) => refused.delete(o.opId));
	if (lost) return "refused";
	const targets = new Set(ops.map((o) => o.id));
	return readOutbox().some((o) => ids.has(o.opId) || targets.has(o.id))
		? "waiting"
		: "sent";
};

/** Only stores it: the page is closing. It is sent on the next visit. */
export const stash = (op: OutboxOp) =>
	change((ops) => enqueue(ops, op, sending));

const comeBack = async () => {
	const waited = readOutbox().length;
	await flushOutbox();
	rereadAll();
	if (waited && !readOutbox().length)
		toast.success(
			waited === 1 ? "1 change synced" : `${waited} changes synced`,
		);
};

let started = false;
/** Once signed in: send leftovers, and again whenever the network returns. */
export const startOutbox = () => {
	change((ops) => ops);
	void flushOutbox();
	if (started) return;
	started = true;
	window.addEventListener("online", () => void comeBack());
	onReconnect(() => void comeBack());
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "visible") void flushOutbox();
	});
};
