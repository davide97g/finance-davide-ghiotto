/**
 * Apple Push Notification service over HTTP/2 with a token (.p8) key.
 *
 * Env: `APNS_KEY` (the .p8 contents; `\n` escapes are fine) or `APNS_KEY_FILE`
 * (a path to it), `APNS_KEY_ID`, and optionally `APNS_TEAM_ID` and
 * `APNS_TOPIC` (the app's bundle id). Without a key, sending is a no-op.
 */
import { readFileSync } from "node:fs";
import http2 from "node:http2";

const TEAM_ID = process.env.APNS_TEAM_ID ?? "DA596D32QB";
const TOPIC = process.env.APNS_TOPIC ?? "it.davideghiotto.finance";
const KEY_ID = process.env.APNS_KEY_ID ?? "";

export type ApnsEnvironment = "sandbox" | "production";

const HOSTS: Record<ApnsEnvironment, string> = {
	sandbox: "https://api.sandbox.push.apple.com",
	production: "https://api.push.apple.com",
};

const readKey = (): string | null => {
	if (process.env.APNS_KEY) return process.env.APNS_KEY.replace(/\\n/g, "\n");
	if (!process.env.APNS_KEY_FILE) return null;
	try {
		return readFileSync(process.env.APNS_KEY_FILE, "utf8");
	} catch (error) {
		// A missing mounted file must not take the API down: push just stays off.
		console.warn(`push: can't read APNS_KEY_FILE: ${error}`);
		return null;
	}
};

const pem = readKey();
export const apnsConfigured = Boolean(pem && KEY_ID);

export interface ApnsAlert {
	title: string;
	body: string;
	/** Same id replaces the previous banner instead of stacking, e.g. one per budget. */
	collapseId?: string;
	/** Read by the app when the banner is tapped: `{ open: "bank" | "budgets" | … }`. */
	data?: Record<string, unknown>;
	threadId?: string;
}

export type SendResult =
	| { ok: true }
	/** The token is dead (app removed, or wrong environment): forget it. */
	| { ok: false; gone: boolean; reason: string };

const base64url = (data: ArrayBuffer | Uint8Array | string) =>
	Buffer.from(typeof data === "string" ? data : new Uint8Array(data))
		.toString("base64")
		.replace(/=+$/, "")
		.replace(/\+/g, "-")
		.replace(/\//g, "_");

let signingKey: Promise<CryptoKey> | null = null;
const getSigningKey = () => {
	if (!signingKey) {
		const der = Buffer.from(
			(pem ?? "").replace(/-----[^-]+-----/g, "").replace(/\s+/g, ""),
			"base64",
		);
		signingKey = crypto.subtle.importKey(
			"pkcs8",
			der,
			{ name: "ECDSA", namedCurve: "P-256" },
			false,
			["sign"],
		);
	}
	return signingKey;
};

// Apple wants the token refreshed between 20 and 60 minutes.
let cachedJwt: { value: string; at: number } | null = null;
const providerToken = async () => {
	if (cachedJwt && Date.now() - cachedJwt.at < 40 * 60_000)
		return cachedJwt.value;
	const header = base64url(JSON.stringify({ alg: "ES256", kid: KEY_ID }));
	const claims = base64url(
		JSON.stringify({ iss: TEAM_ID, iat: Math.floor(Date.now() / 1000) }),
	);
	const signature = await crypto.subtle.sign(
		{ name: "ECDSA", hash: "SHA-256" },
		await getSigningKey(),
		new TextEncoder().encode(`${header}.${claims}`),
	);
	cachedJwt = {
		value: `${header}.${claims}.${base64url(signature)}`,
		at: Date.now(),
	};
	return cachedJwt.value;
};

const sessions = new Map<ApnsEnvironment, http2.ClientHttp2Session>();
const session = (environment: ApnsEnvironment) => {
	const open = sessions.get(environment);
	if (open && !open.closed && !open.destroyed) return open;
	const client = http2.connect(HOSTS[environment]);
	client.on("error", () => sessions.delete(environment));
	client.on("close", () => sessions.delete(environment));
	// Idle connections are fine to drop; the next send reconnects.
	client.setTimeout(10 * 60_000, () => client.close());
	sessions.set(environment, client);
	return client;
};

export const sendPush = async (
	token: string,
	environment: ApnsEnvironment,
	alert: ApnsAlert,
): Promise<SendResult> => {
	if (!apnsConfigured)
		return { ok: false, gone: false, reason: "not configured" };
	const payload = JSON.stringify({
		aps: {
			alert: { title: alert.title, body: alert.body },
			sound: "default",
			"thread-id": alert.threadId,
		},
		...alert.data,
	});
	const headers: http2.OutgoingHttpHeaders = {
		":method": "POST",
		":path": `/3/device/${token}`,
		authorization: `bearer ${await providerToken()}`,
		"apns-topic": TOPIC,
		"apns-push-type": "alert",
		"apns-priority": "10",
		// A day late is still useful; later than that, drop it.
		"apns-expiration": String(Math.floor(Date.now() / 1000) + 86_400),
		"content-type": "application/json",
	};
	if (alert.collapseId)
		headers["apns-collapse-id"] = alert.collapseId.slice(0, 64);

	return new Promise((resolve) => {
		const request = session(environment).request(headers);
		let status = 0;
		let body = "";
		request.setEncoding("utf8");
		request.setTimeout(15_000, () => {
			request.close();
			resolve({ ok: false, gone: false, reason: "timeout" });
		});
		request.on("response", (h) => {
			status = Number(h[":status"]);
		});
		request.on("data", (chunk: string) => {
			body += chunk;
		});
		request.on("end", () => {
			if (status === 200) return resolve({ ok: true });
			let reason = `HTTP ${status}`;
			try {
				reason = JSON.parse(body).reason ?? reason;
			} catch {
				// Empty or non-JSON body: keep the status.
			}
			const gone =
				status === 410 ||
				reason === "BadDeviceToken" ||
				reason === "DeviceTokenNotForTopic" ||
				reason === "Unregistered";
			resolve({ ok: false, gone, reason });
		});
		request.on("error", (error) =>
			resolve({ ok: false, gone: false, reason: String(error) }),
		);
		request.end(payload);
	});
};
