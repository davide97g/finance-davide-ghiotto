import {
	ArrowLeft,
	Check,
	Inbox,
	Landmark,
	Link2,
	List as ListIcon,
	RefreshCw,
	RotateCcw,
	Unplug,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import {
	type Aspsp,
	Bank as BankApi,
	type BankMovement,
	type BankStatus,
} from "../api/bank";
import { DataBaseClient } from "../api/db";
import { ApiError } from "../api/http";
import { onCollectionChange } from "../api/realtime";
import {
	ago,
	card,
	errorText,
	label,
	money,
	shortDate,
} from "../components/Bank/format";
import Movements from "../components/Bank/Movements";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "../components/ui/select";
import type { Category } from "../models/category";

const COUNTRIES = ["IT", "DE", "LT", "FR", "ES", "NL", "IE", "AT", "BE"];
/** Warn this many days before a consent lapses. */
const RENEW_WARNING_DAYS = 14;

const startAuth = async (aspsp: string, country: string) => {
	try {
		const { url } = await BankApi.startAuth(aspsp, country);
		window.location.href = url;
	} catch (error) {
		toast.error("Could not start the bank consent", {
			description: errorText(error),
		});
	}
};

export default function Bank() {
	const location = useLocation();
	const navigate = useNavigate();
	const [status, setStatus] = useState<BankStatus | null>(null);
	const [unavailable, setUnavailable] = useState<string | null>(null);
	const [movements, setMovements] = useState<BankMovement[]>([]);
	const [view, setView] = useState<"new" | "dismissed">("new");
	const [categories, setCategories] = useState<Category[]>([]);
	const [syncing, setSyncing] = useState(false);
	const [tab, setTab] = useState<"movements" | "inbox" | "accounts" | null>(
		null,
	);
	// Until a bank is connected there is nothing to list: open on Accounts.
	const currentTab =
		tab ?? (status?.accounts.length ? "movements" : "accounts");

	const load = useCallback(async () => {
		try {
			const [nextStatus, nextMovements] = await Promise.all([
				BankApi.status(),
				BankApi.movements(view),
			]);
			setStatus(nextStatus);
			setMovements(nextMovements);
			setUnavailable(null);
		} catch (error) {
			if (error instanceof ApiError && error.status === 503)
				setUnavailable(
					"Enable Banking is not configured on the server (ENABLE_BANKING_APP_ID, ENABLE_BANKING_KEY).",
				);
			else setUnavailable(errorText(error));
		}
	}, [view]);

	useEffect(() => {
		DataBaseClient.Category.get()
			.then(setCategories)
			.catch(() => {});
	}, []);

	useEffect(() => {
		void load();
		return onCollectionChange("bank", () => void load());
	}, [load]);

	// The bank sends the person back here with ?code&state (or ?error).
	const handled = useRef(false);
	useEffect(() => {
		if (!location.pathname.endsWith("/callback") || handled.current) return;
		handled.current = true;
		const params = new URLSearchParams(location.search);
		const code = params.get("code");
		const state = params.get("state");
		const error = params.get("error");
		const done = () => navigate("/bank", { replace: true });
		if (error || !code || !state) {
			toast.error("Bank consent not given", {
				description: params.get("error_description") ?? error ?? undefined,
			});
			done();
			return;
		}
		BankApi.completeAuth(code, state)
			.then((result) => {
				toast.success(`${result.aspspName} connected`, {
					description: `${result.accounts} account(s), valid until ${shortDate(result.validUntil)}. First sync running.`,
				});
				void load();
			})
			.catch((err) =>
				toast.error("Could not finish the connection", {
					description: errorText(err),
				}),
			)
			.finally(done);
	}, [location, navigate, load]);

	const sync = async () => {
		setSyncing(true);
		try {
			const { accounts, added } = await BankApi.sync();
			toast.success(`${added} new movement(s)`, {
				description: `${accounts} account(s) synced`,
			});
			await load();
		} catch (error) {
			toast.error("Sync failed", { description: errorText(error) });
		} finally {
			setSyncing(false);
		}
	};

	const remove = (id: string) =>
		setMovements((current) => current.filter((m) => m.id !== id));

	return (
		<div className="relative min-h-screen flex flex-col">
			<div className="relative z-10 flex flex-1 flex-col items-center px-4 pt-8 pb-16">
				<div className="w-full max-w-2xl text-left">
					<Link
						to="/profile"
						className="flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
					>
						<ArrowLeft className="h-4 w-4" />
						Profile
					</Link>

					<div className="mt-6 mb-5 flex items-center justify-between gap-3">
						<div className="flex items-center gap-3">
							<div className="flex h-10 w-10 items-center justify-center rounded-xl bg-secondary text-muted-foreground">
								<Landmark className="h-5 w-5" />
							</div>
							<div>
								<h1 className="text-[1.5rem] font-bold tracking-tight text-foreground">
									Bank
								</h1>
								<p className="text-xs text-muted-foreground">
									Read-only feeds via Enable Banking
								</p>
							</div>
						</div>
						{status && status.accounts.length > 0 && (
							<Button
								size="sm"
								variant="secondary"
								onClick={sync}
								disabled={syncing}
							>
								<RefreshCw
									className={`mr-1.5 h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`}
								/>
								Sync now
							</Button>
						)}
					</div>

					{unavailable ? (
						<div className={`${card} px-5 py-4 text-sm text-muted-foreground`}>
							{unavailable}
						</div>
					) : !status ? (
						<div className={`${card} px-5 py-4 text-sm text-muted-foreground`}>
							Loading…
						</div>
					) : (
						<div className="flex flex-col gap-5">
							<div className="flex gap-1 rounded-xl bg-secondary/70 p-1">
								{(
									[
										["movements", "Movements", ListIcon],
										[
											"inbox",
											`Inbox${status.inbox ? ` (${status.inbox})` : ""}`,
											Inbox,
										],
										["accounts", "Accounts", Landmark],
									] as const
								).map(([value, text, Icon]) => (
									<button
										type="button"
										key={value}
										onClick={() => setTab(value)}
										className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-all ${
											currentTab === value
												? "bg-card text-foreground shadow-sm"
												: "text-muted-foreground hover:text-foreground"
										}`}
									>
										<Icon className="h-3.5 w-3.5" />
										{text}
									</button>
								))}
							</div>

							{currentTab === "movements" && (
								<Movements status={status} categories={categories} />
							)}

							{currentTab === "accounts" && (
								<>
									<Accounts status={status} />
									<ConnectBank />
								</>
							)}

							{currentTab === "inbox" && (
								<div className={card}>
									<div className="flex items-center gap-2 px-5 py-4 border-b border-border/50">
										<button
											type="button"
											onClick={() => setView("new")}
											className={`text-sm font-semibold ${view === "new" ? "text-foreground" : "text-muted-foreground"}`}
										>
											To review
										</button>
										<span className="text-muted-foreground/50">·</span>
										<button
											type="button"
											onClick={() => setView("dismissed")}
											className={`text-sm font-semibold ${view === "dismissed" ? "text-foreground" : "text-muted-foreground"}`}
										>
											Dismissed
										</button>
									</div>
									{movements.length === 0 ? (
										<p className="px-5 py-6 text-sm text-muted-foreground">
											{view === "new"
												? "Nothing to review."
												: "No dismissed movements."}
										</p>
									) : (
										<ul className="divide-y divide-border/50">
											{movements.map((movement) => (
												<MovementRow
													key={movement.id}
													movement={movement}
													categories={categories}
													onDone={() => {
														remove(movement.id);
														void load();
													}}
												/>
											))}
										</ul>
									)}
								</div>
							)}
						</div>
					)}
				</div>
			</div>
		</div>
	);
}

function Accounts({ status }: { status: BankStatus }) {
	const banks = useMemo(() => {
		const names = [...new Set(status.accounts.map((a) => a.aspspName))];
		return names.map((name) => ({
			name,
			// Sessions arrive newest first.
			session: status.sessions.find((s) => s.aspspName === name),
			accounts: status.accounts.filter((a) => a.aspspName === name),
		}));
	}, [status]);

	if (!banks.length) return null;

	return (
		<div className={card}>
			<p className={`${label} px-5 pt-4`}>Connected banks</p>
			<ul className="divide-y divide-border/50">
				{banks.map(({ name, session, accounts }) => {
					const validUntil = session ? Date.parse(session.validUntil) : 0;
					const active =
						session?.status === "AUTHORIZED" && validUntil > Date.now();
					const daysLeft = Math.floor((validUntil - Date.now()) / 86_400_000);
					return (
						<li key={name} className="px-5 py-4">
							<div className="flex items-center justify-between gap-3">
								<div>
									<p className="text-sm font-semibold text-foreground">
										{name}
									</p>
									<p
										className={`text-[11px] ${!active || daysLeft < RENEW_WARNING_DAYS ? "text-red-600 dark:text-red-400" : "text-muted-foreground"}`}
									>
										{active
											? `Consent valid until ${shortDate(session.validUntil)} (${daysLeft} days)`
											: "Consent expired or revoked"}
									</p>
								</div>
								<div className="flex gap-2">
									{session && (!active || daysLeft < RENEW_WARNING_DAYS) && (
										<Button
											size="sm"
											onClick={() => startAuth(name, session.aspspCountry)}
										>
											Reconnect
										</Button>
									)}
									{session && active && (
										<Button
											size="sm"
											variant="ghost"
											title="Revoke consent"
											onClick={async () => {
												if (
													!window.confirm(
														`Disconnect ${name}? History is kept.`,
													)
												)
													return;
												try {
													await BankApi.disconnect(session.id);
												} catch (error) {
													toast.error("Disconnect failed", {
														description: errorText(error),
													});
												}
											}}
										>
											<Unplug className="h-4 w-4" />
										</Button>
									)}
								</div>
							</div>
							<ul className="mt-3 flex flex-col gap-2">
								{accounts.map((account) => (
									<li
										key={account.id}
										className="flex items-center justify-between gap-3 rounded-xl bg-secondary/60 px-3 py-2"
									>
										<div className="min-w-0">
											<p className="truncate text-sm text-foreground">
												{account.name ?? "Account"}
												{account.iban && (
													<span className="text-muted-foreground">
														{" "}
														· {account.iban.slice(-4)}
													</span>
												)}
											</p>
											<p
												className={`truncate text-[11px] ${account.lastSyncError ? "text-red-600 dark:text-red-400" : "text-muted-foreground"}`}
											>
												{account.lastSyncError ??
													`Synced ${ago(account.lastSyncAt)}`}
											</p>
										</div>
										<div className="flex items-center gap-3">
											{account.balance !== null && (
												<span className="text-sm font-semibold tabular-nums">
													{money(account.balance, account.currency ?? "EUR")}
												</span>
											)}
											<button
												type="button"
												title={
													account.enabled ? "Stop syncing" : "Sync this account"
												}
												onClick={() =>
													BankApi.setAccountEnabled(
														account.id,
														!account.enabled,
													)
												}
												className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${account.enabled ? "bg-primary" : "bg-muted-foreground/30"}`}
											>
												<span
													className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${account.enabled ? "translate-x-[18px]" : "translate-x-0.5"}`}
												/>
											</button>
										</div>
									</li>
								))}
							</ul>
						</li>
					);
				})}
			</ul>
		</div>
	);
}

function ConnectBank() {
	const [country, setCountry] = useState("IT");
	const [query, setQuery] = useState("");
	const [aspsps, setAspsps] = useState<Aspsp[]>([]);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let active = true;
		setError(null);
		BankApi.aspsps(country)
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
		<div className={card}>
			<div className="px-5 py-4">
				<p className={`${label} mb-3`}>Connect a bank</p>
				<div className="flex gap-2">
					<Select value={country} onValueChange={setCountry}>
						<SelectTrigger className="w-20">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{COUNTRIES.map((c) => (
								<SelectItem key={c} value={c}>
									{c}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
					<Input
						placeholder="Search: Intesa, Revolut, Trade Republic…"
						value={query}
						onChange={(event) => setQuery(event.target.value)}
					/>
				</div>
				{error && (
					<p className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p>
				)}
				{matches.length > 0 && (
					<ul className="mt-3 flex flex-col gap-1">
						{matches.map((aspsp) => (
							<li key={`${aspsp.country}-${aspsp.name}`}>
								<button
									type="button"
									onClick={() => startAuth(aspsp.name, aspsp.country)}
									className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-secondary"
								>
									<img
										src={aspsp.logo}
										alt=""
										className="h-6 w-6 rounded object-contain bg-white"
									/>
									<span className="flex-1 text-sm text-foreground">
										{aspsp.name}
										{aspsp.beta && (
											<span className="ml-2 text-[10px] uppercase text-muted-foreground">
												beta
											</span>
										)}
									</span>
									<span className="text-[11px] text-muted-foreground">
										{aspsp.maxConsentDays} days
									</span>
								</button>
							</li>
						))}
					</ul>
				)}
				{query.trim() && !matches.length && !error && (
					<p className="mt-2 text-xs text-muted-foreground">
						No bank matches in {country}. Try another country.
					</p>
				)}
			</div>
		</div>
	);
}

function MovementRow({
	movement,
	categories,
	onDone,
}: {
	movement: BankMovement;
	categories: Category[];
	onDone: () => void;
}) {
	const [category, setCategory] = useState(movement.suggestedCategory ?? "");
	const [description, setDescription] = useState(
		movement.counterparty ?? movement.description,
	);
	const [busy, setBusy] = useState(false);

	const options = useMemo(
		() =>
			categories
				.filter((c) => c.type === movement.type)
				.sort((a, b) => a.name.localeCompare(b.name)),
		[categories, movement.type],
	);

	const run = async (action: () => Promise<unknown>, success: string) => {
		setBusy(true);
		try {
			await action();
			toast.success(success);
			onDone();
		} catch (error) {
			toast.error("Failed", { description: errorText(error) });
			setBusy(false);
		}
	};

	const isExpense = movement.type === "expense";

	return (
		<li className="px-5 py-3">
			<div className="flex items-start justify-between gap-3">
				<div className="min-w-0">
					<p className="text-[11px] text-muted-foreground">
						{shortDate(movement.date)} · {movement.aspspName}
						{movement.accountName ? ` · ${movement.accountName}` : ""}
					</p>
					<p
						className="truncate text-xs text-muted-foreground/80"
						title={movement.description}
					>
						{movement.description}
					</p>
				</div>
				<span
					className={`shrink-0 text-base font-bold tabular-nums ${isExpense ? "text-[#cf1322]" : "text-[#3f8600]"}`}
				>
					{isExpense ? "−" : "+"}
					{money(movement.amount, movement.currency)}
				</span>
			</div>

			{movement.status === "dismissed" ? (
				<div className="mt-2 flex justify-end">
					<Button
						size="sm"
						variant="ghost"
						disabled={busy}
						onClick={() =>
							run(
								() => BankApi.setStatus([movement.id], "new"),
								"Back in the inbox",
							)
						}
					>
						<RotateCcw className="mr-1.5 h-3.5 w-3.5" />
						Restore
					</Button>
				</div>
			) : (
				<>
					{movement.match && (
						<div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-amber-100/60 dark:bg-amber-900/20 px-3 py-1.5">
							<p className="truncate text-[11px] text-foreground/80">
								Already entered? “{movement.match.description}” on{" "}
								{shortDate(movement.match.date)}
							</p>
							<Button
								size="sm"
								variant="ghost"
								className="h-7"
								disabled={busy}
								onClick={() =>
									run(
										() =>
											BankApi.link(
												movement.id,
												(movement.match as { id: string }).id,
											),
										"Linked to the existing transaction",
									)
								}
							>
								<Link2 className="mr-1 h-3.5 w-3.5" />
								Same
							</Button>
						</div>
					)}
					<div className="mt-2 flex flex-wrap gap-2">
						<Input
							className="h-8 min-w-[8rem] flex-1 text-sm"
							value={description}
							onChange={(event) => setDescription(event.target.value)}
						/>
						<Select value={category} onValueChange={setCategory}>
							<SelectTrigger className="h-8 w-44 text-sm">
								<SelectValue placeholder="Category" />
							</SelectTrigger>
							<SelectContent>
								{options.map((c) => (
									<SelectItem key={c.id} value={c.id}>
										{c.name}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
						<Button
							size="sm"
							disabled={busy || !category}
							onClick={() =>
								run(
									() =>
										BankApi.importMovement(movement.id, {
											category,
											description: description.trim(),
										}),
									"Imported",
								)
							}
						>
							<Check className="mr-1 h-3.5 w-3.5" />
							Import
						</Button>
						<Button
							size="sm"
							variant="ghost"
							title="Dismiss (e.g. transfer between own accounts)"
							disabled={busy}
							onClick={() =>
								run(
									() => BankApi.setStatus([movement.id], "dismissed"),
									"Dismissed",
								)
							}
						>
							<X className="h-4 w-4" />
						</Button>
					</div>
				</>
			)}
		</li>
	);
}
