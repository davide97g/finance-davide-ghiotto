import { RefreshCw, Search, Unplug, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { type Aspsp, Bank, type BankStatus } from "../../api/bank";
import { Toggle } from "../../app/Composer";
import {
	BankName,
	banksOf,
	errorText,
	last4,
	relative,
	sessionExpiry,
	sessionFor,
	sessionValid,
	startAuth,
} from "../../features/bank/store";
import { cn } from "../../lib/utils";
import { toast } from "../../stores/toast";
import { Money } from "../../ui/format";
import { RoundIcon } from "../../ui/kit";
import { Sheet } from "../../ui/Sheet";
import { dayMedium, plainAmount } from "./format";
import { OwnersCard, RulesCard } from "./Rules";

const COUNTRIES = ["IT", "DE", "LT", "FR", "ES", "NL", "IE", "AT", "BE"];
/** Warn this many days before a consent lapses. */
const RENEW_WARNING_DAYS = 14;

/** Opens the bank's consent page; the bank sends the person back to /bank/callback. */
export async function connect(aspsp: string, country: string) {
	try {
		await startAuth(aspsp, country);
	} catch (error) {
		toast.error(`Could not start the bank consent: ${errorText(error)}`);
	}
}

/**
 * Web only: what the iPhone leaves to the web page. Consent per bank
 * (reconnect, disconnect), which accounts sync, and connecting a new bank.
 */
export function ManageSheet({
	open,
	onOpenChange,
	status,
	onChanged,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	status: BankStatus | null;
	onChanged: () => void;
}) {
	return (
		<Sheet open={open} onOpenChange={onOpenChange} title="Banks" height="large">
			<div className="flex shrink-0 items-center justify-between px-5 pb-2 pt-1 text-left">
				<h2 className="text-[26px] font-semibold tracking-[-0.02em] text-ink">
					Banks
				</h2>
				<RoundIcon
					icon={X}
					size={40}
					label="Close"
					onClick={() => onOpenChange(false)}
				/>
			</div>
			<div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-[max(24px,env(safe-area-inset-bottom))] text-left">
				{status && <Banks status={status} onChanged={onChanged} />}
				{status && <OwnersCard status={status} onChanged={onChanged} />}
				{status && <RulesCard />}
				<ConnectBank />
			</div>
		</Sheet>
	);
}

function Banks({
	status,
	onChanged,
}: {
	status: BankStatus;
	onChanged: () => void;
}) {
	const [busy, setBusy] = useState<string | null>(null);
	const banks = useMemo(
		() =>
			banksOf(status).map((name) => ({
				name,
				session: sessionFor(status, name),
				accounts: status.accounts.filter((a) => a.aspspName === name),
			})),
		[status],
	);

	if (!banks.length) return null;

	const toggle = async (id: string, enabled: boolean) => {
		setBusy(id);
		try {
			await Bank.setAccountEnabled(id, enabled);
			onChanged();
		} catch (error) {
			toast.error(errorText(error));
		} finally {
			setBusy(null);
		}
	};

	return (
		<>
			{banks.map(({ name, session, accounts }) => {
				const active = !!session && sessionValid(session);
				const expiry = session ? new Date(sessionExpiry(session)) : null;
				const soon =
					!!expiry &&
					expiry.getTime() < Date.now() + RENEW_WARNING_DAYS * 86_400_000;
				const color = BankName.color(name);
				return (
					<section key={name} className="rounded-card bg-surface">
						<div className="flex items-center gap-3 px-4 py-3.5">
							<span
								className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full text-[14px] font-bold text-white"
								style={{ background: color }}
								aria-hidden
							>
								{BankName.initial(name)}
							</span>
							<span className="min-w-0 flex-1">
								<span className="block truncate text-[16px] font-semibold text-ink">
									{name}
								</span>
								<span
									className={cn(
										"block truncate text-[12px] font-medium",
										!active
											? "text-expense"
											: soon
												? "text-warn"
												: "text-ink-3",
									)}
								>
									{active && expiry
										? `Access until ${dayMedium(session.validUntil)} (${relative(expiry)})`
										: "Access expired or revoked"}
								</span>
							</span>
							{(!active || soon) && (
								<button
									type="button"
									onClick={() => connect(name, session?.aspspCountry ?? "IT")}
									className="pressable flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-lime px-3.5 text-[14px] font-semibold text-on-lime"
								>
									<RefreshCw className="h-3.5 w-3.5" strokeWidth={2.6} />
									Reconnect
								</button>
							)}
							{session && active && (
								<button
									type="button"
									aria-label={`Disconnect ${name}`}
									title="Revoke consent"
									onClick={async () => {
										if (!window.confirm(`Disconnect ${name}? History is kept.`))
											return;
										try {
											await Bank.disconnect(session.id);
											toast.info(`${BankName.short(name)} disconnected`);
											onChanged();
										} catch (error) {
											toast.error(`Disconnect failed: ${errorText(error)}`);
										}
									}}
									className="pressable grid h-9 w-9 shrink-0 place-items-center rounded-full bg-well text-ink-2 hover:text-expense"
								>
									<Unplug className="h-4 w-4" strokeWidth={2.4} />
								</button>
							)}
						</div>
						{accounts.map((account) => {
							const tail = last4(account.iban);
							return (
								<div key={account.id}>
									<div className="ml-[62px] h-px bg-line" />
									<div
										className={cn(
											"flex items-center gap-3 py-3 pl-[62px] pr-4",
											busy === account.id && "opacity-50",
										)}
									>
										<span className="min-w-0 flex-1">
											<span
												className={cn(
													"block truncate text-[15px] font-medium",
													account.enabled ? "text-ink" : "text-ink-3",
												)}
											>
												{account.name ?? "Account"}
												{tail && <span className="text-ink-3"> ·{tail}</span>}
											</span>
											<span
												className={cn(
													"block truncate text-[12px] font-medium",
													account.lastSyncError ? "text-expense" : "text-ink-3",
												)}
											>
												{account.lastSyncError ??
													(account.lastSyncAt
														? `Synced ${relative(new Date(account.lastSyncAt))}`
														: "Never synced")}
											</span>
										</span>
										{account.balance !== null && (
											<span className="num shrink-0 text-[15px] font-semibold text-ink">
												{(account.currency ?? "EUR") === "EUR"
													? Money.format(account.balance)
													: `${plainAmount(account.balance)} ${account.currency}`}
											</span>
										)}
										<span
											title={
												account.enabled ? "Stop syncing" : "Sync this account"
											}
										>
											<Toggle
												on={account.enabled}
												onChange={(on) => void toggle(account.id, on)}
												label={`Sync ${account.name ?? account.aspspName}`}
											/>
										</span>
									</div>
								</div>
							);
						})}
					</section>
				);
			})}
		</>
	);
}

/** Country + search over Enable Banking's list, then off to the bank. */
export function ConnectBank() {
	const [country, setCountry] = useState("IT");
	const [query, setQuery] = useState("");
	const [aspsps, setAspsps] = useState<Aspsp[]>([]);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let active = true;
		setError(null);
		Bank.aspsps(country)
			.then((list) => active && setAspsps(list))
			.catch((err) => active && setError(errorText(err)));
		return () => {
			active = false;
		};
	}, [country]);

	const matches = useMemo(() => {
		const q = query.trim().toLowerCase();
		if (!q) return [];
		return aspsps.filter((a) => a.name.toLowerCase().includes(q)).slice(0, 8);
	}, [aspsps, query]);

	return (
		<section className="rounded-card bg-surface p-4 text-left">
			<p className="text-[16px] font-semibold text-ink">Connect a bank</p>
			<p className="mt-0.5 text-[13px] text-ink-2">
				Read-only access through Enable Banking, renewed every 180 days.
			</p>
			<div className="mt-3 flex gap-2">
				<label className="relative flex h-11 shrink-0 items-center rounded-full bg-well px-4 text-[15px] font-semibold text-ink">
					{country}
					<select
						aria-label="Country"
						value={country}
						onChange={(e) => setCountry(e.target.value)}
						className="absolute inset-0 cursor-pointer opacity-0"
					>
						{COUNTRIES.map((c) => (
							<option key={c} value={c}>
								{c}
							</option>
						))}
					</select>
				</label>
				<div className="relative min-w-0 flex-1">
					<Search
						className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3"
						strokeWidth={2.4}
					/>
					<input
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder="Intesa, Revolut, Trade Republic…"
						aria-label="Search banks"
						className="h-11 w-full rounded-full bg-well pl-10 pr-4 text-[15px] text-ink outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-lime"
					/>
				</div>
			</div>
			{error && (
				<p className="mt-2 text-[13px] font-medium text-expense">{error}</p>
			)}
			{matches.length > 0 && (
				<ul className="mt-2 flex flex-col">
					{matches.map((aspsp) => (
						<li key={`${aspsp.country}-${aspsp.name}`}>
							<button
								type="button"
								onClick={() => connect(aspsp.name, aspsp.country)}
								className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left hover:bg-well active:bg-chip"
							>
								<img
									src={aspsp.logo}
									alt=""
									className="h-7 w-7 shrink-0 rounded-lg bg-white object-contain"
								/>
								<span className="min-w-0 flex-1 truncate text-[15px] font-medium text-ink">
									{aspsp.name}
									{aspsp.beta && (
										<span className="ml-2 text-[11px] font-bold uppercase text-ink-3">
											beta
										</span>
									)}
								</span>
								<span className="shrink-0 text-[12px] font-medium text-ink-3">
									{aspsp.maxConsentDays} days
								</span>
							</button>
						</li>
					))}
				</ul>
			)}
			{query.trim() && !matches.length && !error && (
				<p className="mt-2 text-[13px] text-ink-2">
					No bank matches in {country}. Try another country.
				</p>
			)}
		</section>
	);
}
