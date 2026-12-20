import { useEffect } from "react";
import { create } from "zustand";
import {
	type BankAccount,
	Bank as BankApi,
	type BankSession,
	type BankStatus,
} from "../../api/bank";
import { ApiError } from "../../api/http";
import { onCollectionChange } from "../../api/realtime";
import type { Transaction } from "../../models/transaction";
import { useLedger } from "../../stores/ledger";
import { newestFirst } from "../../ui/format";

/**
 * Bank status shared by the Home card, Profile and the Bank screen, like the
 * iOS `BankStore`: `off` when the server answers 503 (no Enable Banking keys).
 */
export type Availability = "unknown" | "off" | "on";

interface BankState {
	availability: Availability;
	status: BankStatus | null;
	error: string | null;
}

export const useBank = create<BankState>(() => ({
	availability: "unknown",
	status: null,
	error: null,
}));

let inflight: Promise<void> | null = null;

export function loadBankStatus(): Promise<void> {
	if (inflight) return inflight;
	inflight = BankApi.status()
		.then((status) =>
			useBank.setState({ status, availability: "on", error: null }),
		)
		.catch((error) => {
			if (error instanceof ApiError && error.status === 503)
				useBank.setState({ availability: "off", status: null, error: null });
			else useBank.setState({ error: errorText(error) });
		})
		.finally(() => {
			inflight = null;
		});
	return inflight;
}

/** Reads the status once mounted and again whenever the server says `bank` changed. */
export function useBankStatus(enabled = true) {
	useEffect(() => {
		if (!enabled) return;
		void loadBankStatus();
		return onCollectionChange("bank", () => void loadBankStatus());
	}, [enabled]);
	return useBank();
}

/**
 * An imported movement becomes a transaction on the server; the change feed
 * skips our own writes, so the row is put in the ledger here.
 */
export function adoptTransaction(t: Transaction) {
	useLedger.setState((s) => {
		const year = Number(t.year);
		const rows = s.byYear[year];
		if (!rows) return s;
		return {
			byYear: {
				...s.byYear,
				[year]: [...rows.filter((r) => r.id !== t.id), t].sort(newestFirst),
			},
		};
	});
}

// MARK: Helpers (ios/Finance/Core/Bank.swift)

export const BankName = {
	short(aspsp: string) {
		const lower = aspsp.toLowerCase();
		if (lower.includes("intesa")) return "Intesa";
		if (lower.includes("revolut")) return "Revolut";
		if (lower.includes("trade republic")) return "Trade Republic";
		return aspsp;
	},
	/** Bank colour; anything unknown gets the violet accent. */
	color(aspsp: string) {
		switch (BankName.short(aspsp)) {
			case "Intesa":
				return "#0b7a3e";
			case "Revolut":
				return "#0666eb";
			case "Trade Republic":
				return "#6b7280";
			default:
				return "#7B6CF6";
		}
	},
	initial: (aspsp: string) => BankName.short(aspsp).slice(0, 1).toUpperCase(),
};

export const last4 = (iban: string | null | undefined) =>
	iban ? iban.replace(/\s/g, "").slice(-4) : null;

export const accountLabel = (a: BankAccount) => {
	const tail = last4(a.iban);
	return `${BankName.short(a.aspspName)}${tail ? ` ·${tail}` : ""}`;
};

const DAY = 86_400_000;

export const sessionExpiry = (s: BankSession) => Date.parse(s.validUntil);
export const sessionValid = (s: BankSession) =>
	s.status === "AUTHORIZED" && sessionExpiry(s) > Date.now();

/** Bank names in account order, once each. */
export const banksOf = (status: BankStatus) => [
	...new Set(status.accounts.map((a) => a.aspspName)),
];

/** Consent state per bank: the newest session with that name (sessions come newest first). */
export const sessionFor = (status: BankStatus, aspsp: string) =>
	status.sessions.find((s) => s.aspspName === aspsp);

/** Banks whose consent lapsed or lapses within 14 days. */
export function consentWarnings(status: BankStatus) {
	return banksOf(status).flatMap((bank) => {
		const session = sessionFor(status, bank);
		if (!session || !sessionValid(session)) return [{ bank, session }];
		return sessionExpiry(session) < Date.now() + 14 * DAY
			? [{ bank, session }]
			: [];
	});
}

export const isEuroAccount = (a: BankAccount) =>
	(a.currency ?? "EUR") === "EUR";

/** What an account holds in euros; null while a foreign rate is unknown. */
export const accountEuros = (a: BankAccount) =>
	a.balanceEur ?? (isEuroAccount(a) ? a.balance : null);

/** Every enabled account, foreign ones converted. */
export const euroBalance = (status: BankStatus) =>
	status.accounts
		.filter((a) => a.enabled)
		.reduce((sum, a) => sum + (accountEuros(a) ?? 0), 0);

export const lastSync = (status: BankStatus): Date | null => {
	const times = status.accounts
		.map((a) => (a.lastSyncAt ? Date.parse(a.lastSyncAt) : Number.NaN))
		.filter((t) => !Number.isNaN(t));
	return times.length ? new Date(Math.max(...times)) : null;
};

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** "5 minutes ago", "yesterday", "in 12 days" (Swift's `.relative(presentation: .named)`). */
export function relative(date: Date) {
	const diff = date.getTime() - Date.now();
	const abs = Math.abs(diff);
	if (abs < 60_000) return rtf.format(Math.round(diff / 1000), "second");
	if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), "minute");
	if (abs < DAY) return rtf.format(Math.round(diff / 3_600_000), "hour");
	if (abs < 30 * DAY) return rtf.format(Math.round(diff / DAY), "day");
	return rtf.format(Math.round(diff / (30 * DAY)), "month");
}

export function errorText(error: unknown) {
	if (error instanceof ApiError) {
		const detail = error.body?.detail ?? error.body?.error;
		return typeof detail === "string" ? detail : error.message;
	}
	return error instanceof Error ? error.message : String(error);
}

/** Starts the consent flow: the server answers with the bank's URL. */
export async function startAuth(aspsp: string, country: string) {
	const { url } = await BankApi.startAuth(aspsp, country);
	window.location.href = url;
}
