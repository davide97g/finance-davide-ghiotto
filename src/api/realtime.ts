/**
 * Change feed, replacing Firestore's `onSnapshot`.
 *
 * The server announces which collection changed over SSE; subscribers re-read
 * that collection. One EventSource is shared by every subscriber, opened on
 * the first subscription and closed with the last one. `EventSource` reconnects
 * by itself, except after an HTTP error (the server or the tunnel restarting),
 * when it is reopened here. Coming back is the best sign that the server is
 * reachable again: `onReconnect` listeners send what waits and re-read.
 */
import { BASE_URL, CLIENT_ID, DEMO } from "./http";

export type Collection =
	| "transactions"
	| "categories"
	| "tags"
	| "recurring"
	| "stats"
	| "groceries"
	| "todo"
	| "settings"
	| "bank"
	| "investments"
	| "profile"
	| "household";

/** Firestore's `Unsubscribe`, kept so `getRT` callers are untouched. */
export type Unsubscribe = () => void;

type Listener = () => void;

const listeners = new Map<Collection, Set<Listener>>();
let source: EventSource | null = null;
const REOPEN_MS = 10_000;
let dropped = false;
let reopen: ReturnType<typeof setTimeout> | undefined;
let reconnected: Listener = () => {};

/** One handler: the outbox, which also triggers the re-read. */
export const onReconnect = (listener: Listener) => {
	reconnected = listener;
};

const openSource = () => {
	if (source || DEMO) return;
	source = new EventSource(`${BASE_URL}/events`, { withCredentials: true });
	const opened = source;
	opened.addEventListener("open", () => {
		if (!dropped) return;
		dropped = false;
		reconnected();
	});
	opened.addEventListener("error", () => {
		dropped = true;
		if (opened.readyState !== EventSource.CLOSED || source !== opened) return;
		source = null;
		clearTimeout(reopen);
		reopen = setTimeout(() => {
			if ([...listeners.values()].some((set) => set.size)) openSource();
		}, REOPEN_MS);
	});
	opened.addEventListener("change", (event) => {
		try {
			const { collection, origin } = JSON.parse(
				(event as MessageEvent).data,
			) as {
				collection: Collection;
				origin?: string;
			};
			// Our own write already applied the row the server sent back, so the
			// echo of it would only buy a redundant round trip.
			if (origin && origin === CLIENT_ID) return;
			for (const listener of listeners.get(collection) ?? []) listener();
		} catch {
			// A malformed frame is not worth tearing the stream down for.
		}
	});
};

const closeSourceIfIdle = () => {
	if (!source) return;
	for (const set of listeners.values()) if (set.size) return;
	source.close();
	source = null;
};

export const onCollectionChange = (
	collection: Collection,
	listener: Listener,
): Unsubscribe => {
	const set = listeners.get(collection) ?? new Set<Listener>();
	set.add(listener);
	listeners.set(collection, set);
	openSource();

	return () => {
		set.delete(listener);
		closeSourceIfIdle();
	};
};

/** Back online: whatever changed meanwhile was never announced. */
export const rereadAll = () => {
	for (const set of listeners.values()) for (const listener of set) listener();
};

/** Drops the stream on logout so the next login opens an authenticated one. */
export const closeRealtime = () => {
	listeners.clear();
	clearTimeout(reopen);
	dropped = false;
	source?.close();
	source = null;
};
