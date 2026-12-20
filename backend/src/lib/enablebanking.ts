/**
 * Minimal Enable Banking client (https://enablebanking.com/docs/api/reference/).
 *
 * Used in "restricted" production mode: free for a private person, and data
 * only flows for the accounts linked to the application in the Enable Banking
 * Control Panel. Only account information is used, so nothing here can move
 * money.
 *
 * Every call is authorised by a short-lived RS256 JWT signed with the
 * application's private key; the key id is the application id.
 */
import { createPrivateKey, type KeyObject, sign } from "node:crypto";
import { readFileSync } from "node:fs";

/** Overridable for a local mock in tests. */
const BASE_URL =
	process.env.ENABLE_BANKING_API_URL ?? "https://api.enablebanking.com";
const JWT_TTL_SECONDS = 60 * 60;

export interface Amount {
	currency: string;
	amount: string;
}

export interface Aspsp {
	name: string;
	country: string;
	logo: string;
	psu_types: ("personal" | "business")[];
	/** Seconds. */
	maximum_consent_validity: number;
	beta: boolean;
	required_psu_headers?: string[];
}

export interface SessionAccount {
	uid: string;
	identification_hash: string;
	account_id?: { iban?: string; other?: { identification: string } };
	name?: string;
	details?: string;
	product?: string;
	currency?: string;
}

export interface CreatedSession {
	session_id: string;
	accounts: SessionAccount[];
	aspsp: { name: string; country: string };
	access: { valid_until: string };
}

export interface SessionInfo {
	status: string;
	accounts: string[];
	access: { valid_until: string };
	aspsp: { name: string; country: string };
}

export interface Balance {
	name: string;
	balance_amount: Amount;
	balance_type: string;
	reference_date?: string;
	last_change_date_time?: string;
}

export interface Party {
	name?: string;
}

export interface BankTransaction {
	entry_reference?: string | null;
	transaction_id?: string | null;
	transaction_amount: Amount;
	credit_debit_indicator: "CRDT" | "DBIT";
	status: string;
	booking_date?: string | null;
	value_date?: string | null;
	transaction_date?: string | null;
	creditor?: Party | null;
	debtor?: Party | null;
	remittance_information?: string[] | null;
	bank_transaction_code?: { description?: string; code?: string } | null;
	note?: string | null;
	/**
	 * Card payments abroad: `instructed_amount` is what was paid in the other
	 * currency, `transaction_amount` what the account was charged.
	 */
	exchange_rate?: {
		unit_currency?: string | null;
		exchange_rate?: string | null;
		rate_type?: string | null;
		instructed_amount?: Amount | null;
	} | null;
}

export class EnableBankingError extends Error {
	constructor(
		readonly status: number,
		readonly body: string,
	) {
		super(`Enable Banking ${status}: ${body.slice(0, 300)}`);
		this.name = "EnableBankingError";
	}
}

/**
 * The key comes from the Control Panel as a PEM file. Dokploy env vars are
 * single-line, so it may also be given base64-encoded or with literal `\n`.
 */
const loadKey = (): KeyObject | null => {
	const file = process.env.ENABLE_BANKING_KEY_FILE;
	let pem = process.env.ENABLE_BANKING_KEY;
	if (!pem && file) pem = readFileSync(file, "utf8");
	if (!pem) return null;
	if (!pem.includes("BEGIN")) pem = Buffer.from(pem, "base64").toString("utf8");
	return createPrivateKey(pem.replace(/\\n/g, "\n"));
};

let key: KeyObject | null | undefined;
const privateKey = () => {
	if (key === undefined) key = loadKey();
	return key;
};

const appId = () => process.env.ENABLE_BANKING_APP_ID;

export const isConfigured = () => !!appId() && !!privateKey();

const base64url = (value: Buffer | string) =>
	Buffer.from(value).toString("base64url");

let cachedJwt: { token: string; exp: number } | null = null;

const jwt = () => {
	const now = Math.floor(Date.now() / 1000);
	if (cachedJwt && cachedJwt.exp - 60 > now) return cachedJwt.token;
	const signingKey = privateKey();
	const kid = appId();
	if (!signingKey || !kid) throw new Error("Enable Banking is not configured");

	const header = base64url(JSON.stringify({ typ: "JWT", alg: "RS256", kid }));
	const exp = now + JWT_TTL_SECONDS;
	const payload = base64url(
		JSON.stringify({
			iss: "enablebanking.com",
			aud: "api.enablebanking.com",
			iat: now,
			exp,
		}),
	);
	const signature = sign(
		"RSA-SHA256",
		Buffer.from(`${header}.${payload}`),
		signingKey,
	);
	cachedJwt = { token: `${header}.${payload}.${base64url(signature)}`, exp };
	return cachedJwt.token;
};

/**
 * Headers that mark a call as made while the person is present. Banks cap
 * unattended account reads (PSD2: four a day), so a "sync now" from the app
 * passes them and the scheduled run does not.
 */
export interface PsuContext {
	ip?: string;
	userAgent?: string;
}

const psuHeaders = (psu?: PsuContext): Record<string, string> => {
	if (!psu?.ip) return {};
	const headers: Record<string, string> = { "Psu-Ip-Address": psu.ip };
	if (psu.userAgent) headers["Psu-User-Agent"] = psu.userAgent;
	return headers;
};

const call = async <T>(
	method: string,
	path: string,
	options: { body?: unknown; psu?: PsuContext } = {},
): Promise<T> => {
	const response = await fetch(`${BASE_URL}${path}`, {
		method,
		headers: {
			Authorization: `Bearer ${jwt()}`,
			"Content-Type": "application/json",
			...psuHeaders(options.psu),
		},
		body: options.body === undefined ? undefined : JSON.stringify(options.body),
		signal: AbortSignal.timeout(60_000),
	});
	const text = await response.text();
	if (!response.ok) throw new EnableBankingError(response.status, text);
	return (text ? JSON.parse(text) : {}) as T;
};

export const EnableBanking = {
	aspsps: (country: string) =>
		call<{ aspsps: Aspsp[] }>(
			"GET",
			`/aspsps?${new URLSearchParams({ country, psu_type: "personal", service: "AIS" })}`,
		).then((result) => result.aspsps),

	startAuth: (input: {
		aspsp: { name: string; country: string };
		validUntil: Date;
		redirectUrl: string;
		state: string;
	}) =>
		call<{ url: string; authorization_id: string }>("POST", "/auth", {
			body: {
				access: {
					valid_until: input.validUntil.toISOString(),
					balances: true,
					transactions: true,
				},
				aspsp: input.aspsp,
				state: input.state,
				redirect_url: input.redirectUrl,
				psu_type: "personal",
			},
		}),

	createSession: (code: string) =>
		call<CreatedSession>("POST", "/sessions", { body: { code } }),

	getSession: (id: string) =>
		call<SessionInfo>("GET", `/sessions/${encodeURIComponent(id)}`),

	deleteSession: (id: string) =>
		call<{ message: string }>("DELETE", `/sessions/${encodeURIComponent(id)}`),

	balances: (uid: string, psu?: PsuContext) =>
		call<{ balances: Balance[] }>(
			"GET",
			`/accounts/${encodeURIComponent(uid)}/balances`,
			{ psu },
		).then((result) => result.balances),

	/** Every page from `dateFrom` on. */
	async transactions(uid: string, dateFrom: string, psu?: PsuContext) {
		const all: BankTransaction[] = [];
		let continuationKey: string | undefined;
		for (let page = 0; page < 50; page++) {
			const query = new URLSearchParams({ date_from: dateFrom });
			if (continuationKey) query.set("continuation_key", continuationKey);
			const result = await call<{
				transactions: BankTransaction[];
				continuation_key?: string | null;
			}>("GET", `/accounts/${encodeURIComponent(uid)}/transactions?${query}`, {
				psu,
			});
			all.push(...result.transactions);
			if (!result.continuation_key) break;
			continuationKey = result.continuation_key;
		}
		return all;
	},
};
