import type { Transaction } from "../models/transaction";
import { api, toQuery } from "./http";

export interface BankSession {
	id: string;
	aspspName: string;
	aspspCountry: string;
	status: string;
	validUntil: string;
}

export interface BankAccount {
	id: string;
	sessionId: string | null;
	aspspName: string;
	name: string | null;
	iban: string | null;
	currency: string | null;
	enabled: boolean;
	/** Whose account it is; null = shared. */
	ownerId?: string | null;
	balance: number | null;
	/** `balance` in euros (ECB rate); null while no rate is known. */
	balanceEur?: number | null;
	balanceAt: string | null;
	lastSyncAt: string | null;
	lastSyncError: string | null;
}

export interface BankStatus {
	redirectUrl: string;
	inbox: number;
	sessions: BankSession[];
	accounts: BankAccount[];
}

export interface Aspsp {
	name: string;
	country: string;
	logo: string;
	beta: boolean;
	maxConsentDays: number;
}

export interface BankMovement {
	id: string;
	accountId: string;
	aspspName: string;
	accountName: string | null;
	date: string;
	amount: number;
	currency: string;
	/** Euros for totals and display; null while a foreign rate is unknown. */
	amountEur?: number | null;
	/** What was paid in another currency ("$12.00"), when it was. */
	original?: { amount: number; currency: string } | null;
	type: "expense" | "earning";
	counterparty: string | null;
	description: string;
	status: "new" | "imported" | "dismissed";
	transactionId: string | null;
	/** Who handled it; `unlinked` after an undo. */
	matchedBy?:
		| "auto"
		| "manual"
		| "import"
		| "rule"
		| "transfer"
		| "unlinked"
		| null;
	suggestedCategory: string | null;
	match: Transaction | null;
}

/** Movements whose payee or text contains `pattern` are handled on their own. */
export interface BankRule {
	id: string;
	pattern: string;
	type: "expense" | "earning";
	action: "import" | "dismiss";
	category: string | null;
	tag: string | null;
}

export interface MovementsPage {
	month: string;
	totals: { in: number; out: number };
	movements: (Omit<BankMovement, "suggestedCategory" | "match"> & {
		iban: string | null;
		/** Category of the transaction it became, when imported. */
		category: string | null;
	})[];
}

/** Read-only bank feeds (Enable Banking), see `backend/src/routes/bank.ts`. */
export const Bank = {
	status: () => api.get<BankStatus>("/bank/status"),
	aspsps: (country: string) =>
		api.get<Aspsp[]>(`/bank/aspsps${toQuery({ country })}`),
	startAuth: (aspsp: string, country: string) =>
		api.post<{ url: string }>("/bank/auth", { aspsp, country }),
	completeAuth: (code: string, state: string) =>
		api.post<{ aspspName: string; accounts: number; validUntil: string }>(
			"/bank/sessions",
			{ code, state },
		),
	disconnect: (sessionId: string) =>
		api.delete<{ ok: true }>(`/bank/sessions/${encodeURIComponent(sessionId)}`),
	setAccountEnabled: (id: string, enabled: boolean) =>
		api.patch<{ ok: true }>(`/bank/accounts/${encodeURIComponent(id)}`, {
			enabled,
		}),
	setAccountOwner: (id: string, ownerId: string | null) =>
		api.patch<{ ok: true }>(`/bank/accounts/${encodeURIComponent(id)}`, {
			ownerId,
		}),
	rules: () => api.get<BankRule[]>("/bank/rules"),
	/** Also applies it to what waits in the inbox: `applied` movements. */
	saveRule: (rule: Omit<BankRule, "id">) =>
		api.post<BankRule & { applied: number }>("/bank/rules", rule),
	deleteRule: (id: string) =>
		api.delete<{ ok: true }>(`/bank/rules/${encodeURIComponent(id)}`),
	sync: () => api.post<{ accounts: number; added: number }>("/bank/sync"),
	/** Every movement of a month (`YYYY-MM`), whatever its inbox status. */
	monthMovements: (filters: { month: string; account?: string; q?: string }) =>
		api.get<MovementsPage>(`/bank/movements${toQuery(filters)}`),
	movements: (status: BankMovement["status"] = "new") =>
		api.get<BankMovement[]>(`/bank/transactions${toQuery({ status })}`),
	importMovement: (
		id: string,
		body: { category: string; description?: string; tag?: string | null },
	) =>
		api.post<Transaction>(
			`/bank/transactions/${encodeURIComponent(id)}/import`,
			body,
		),
	link: (id: string, transactionId: string) =>
		api.post<{ ok: true }>(
			`/bank/transactions/${encodeURIComponent(id)}/link`,
			{
				transactionId,
			},
		),
	/** Undoes a link: the movement goes back to the inbox. */
	unlink: (id: string) =>
		api.post<{ ok: true }>(
			`/bank/transactions/${encodeURIComponent(id)}/unlink`,
		),
	setStatus: (ids: string[], status: "new" | "dismissed") =>
		api.post<{ updated: number }>("/bank/transactions/status", { ids, status }),
};
