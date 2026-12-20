import {
	AlertTriangle,
	ChevronLeft,
	ChevronRight,
	Landmark,
	Plus,
	RefreshCw,
	Search,
	SlidersHorizontal,
	X,
} from "lucide-react";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Bank as BankApi, type BankStatus } from "../api/bank";
import { Page } from "../app/Shell";
import { dayMedium, foreignMoney } from "../components/Bank/format";
import Inbox from "../components/Bank/Inbox";
import { ConnectBank, connect, ManageSheet } from "../components/Bank/Manage";
import Movements from "../components/Bank/Movements";
import {
	accountEuros,
	accountLabel,
	BankName,
	consentWarnings,
	errorText,
	euroBalance,
	isEuroAccount,
	lastSync,
	loadBankStatus,
	relative,
	sessionValid,
	useBankStatus,
} from "../features/bank/store";
import { cn } from "../lib/utils";
import { haptic, toast } from "../stores/toast";
import { Money, Month, type MonthKey } from "../ui/format";
import { Card, Chip, EmptyState, RoundIcon } from "../ui/kit";

/**
 * The real bank movements, read-only, plus the inbox that turns them into
 * transactions (`BankView.swift`). The web also keeps what the iPhone
 * delegates to it: consent, accounts, connecting a bank (the Banks sheet).
 */
export default function Bank() {
	const location = useLocation();
	const navigate = useNavigate();
	const [params, setParams] = useSearchParams();
	const { availability, status, error } = useBankStatus();
	const [month, setMonth] = useState<MonthKey>(Month.current);
	const [account, setAccount] = useState<string | null>(null);
	const [query, setQuery] = useState("");
	const [syncing, setSyncing] = useState(false);
	const [manage, setManage] = useState(false);
	const [version, bump] = useReducer((n: number) => n + 1, 0);
	const showInbox = params.get("view") === "inbox";

	/** Our own writes don't come back over the change feed: re-read here. */
	const changed = useCallback(() => {
		void loadBankStatus();
		bump();
	}, []);

	// The bank sends the person back here with ?code&state (or ?error).
	const handled = useRef(false);
	useEffect(() => {
		if (!location.pathname.endsWith("/callback") || handled.current) return;
		handled.current = true;
		const search = new URLSearchParams(location.search);
		const code = search.get("code");
		const state = search.get("state");
		const failure = search.get("error");
		const done = () => navigate("/bank", { replace: true });
		if (failure || !code || !state) {
			toast.error(
				`Bank consent not given${
					search.get("error_description")
						? `: ${search.get("error_description")}`
						: ""
				}`,
			);
			done();
			return;
		}
		BankApi.completeAuth(code, state)
			.then((result) => {
				haptic(12);
				toast.show({
					kind: "success",
					message: `${BankName.short(result.aspspName)} connected · ${result.accounts} account${result.accounts === 1 ? "" : "s"}, until ${dayMedium(result.validUntil)}. First sync running.`,
					duration: 5000,
				});
				changed();
			})
			.catch((err) =>
				toast.error(`Could not finish the connection: ${errorText(err)}`),
			)
			.finally(done);
	}, [location, navigate, changed]);

	// A filter on an account that is gone or turned off falls back to All.
	useEffect(() => {
		if (
			account &&
			status &&
			!status.accounts.some((a) => a.id === account && a.enabled)
		)
			setAccount(null);
	}, [account, status]);

	const sync = async () => {
		if (syncing) return;
		setSyncing(true);
		try {
			const { added } = await BankApi.sync();
			haptic(12);
			toast.success(
				added === 0
					? "Up to date"
					: `${added} new movement${added === 1 ? "" : "s"}`,
			);
			changed();
		} catch (err) {
			toast.error(`Sync failed: ${errorText(err)}`);
		} finally {
			setSyncing(false);
		}
	};

	const back = () => {
		const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
		if (idx > 0) navigate(-1);
		else navigate("/");
	};

	if (showInbox)
		return (
			<Page>
				<Inbox
					onBack={() => {
						const idx =
							(window.history.state as { idx?: number } | null)?.idx ?? 0;
						if (idx > 0) navigate(-1);
						else setParams({}, { replace: true });
					}}
					onChanged={changed}
				/>
			</Page>
		);

	const hasAccounts = !!status && status.accounts.length > 0;

	return (
		<Page className="text-left">
			<div className="flex items-center gap-2.5">
				<RoundIcon icon={ChevronLeft} size={40} label="Back" onClick={back} />
				<span className="flex-1" />
				{availability === "on" && (
					<>
						<RoundIcon
							icon={SlidersHorizontal}
							size={40}
							label="Banks and accounts"
							onClick={() => setManage(true)}
						/>
						<RoundIcon
							icon={RefreshCw}
							size={40}
							label="Sync now"
							iconClassName={cn(syncing && "animate-spin")}
							onClick={sync}
						/>
					</>
				)}
			</div>
			<h1 className="mt-3 text-[34px] font-bold tracking-[-0.02em] text-ink">
				Bank
			</h1>

			<div className="mt-3 flex flex-col gap-[18px] pb-6">
				{availability === "off" ? (
					<Card>
						<EmptyState
							icon={Landmark}
							title="Bank feeds are off"
							message="The server has no Enable Banking keys yet. Once they're set, your accounts show up here."
							className="py-6"
						/>
					</Card>
				) : !status ? (
					error ? (
						<Card>
							<EmptyState
								icon={AlertTriangle}
								title="Couldn't load the bank"
								message={error}
								className="py-6"
							/>
						</Card>
					) : (
						<BalanceSkeleton />
					)
				) : (
					<>
						{hasAccounts && (
							<div className="relative">
								<Search
									className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3"
									strokeWidth={2.4}
								/>
								<input
									type="search"
									value={query}
									onChange={(e) => setQuery(e.target.value)}
									placeholder="Payee or description"
									aria-label="Search movements"
									className="h-11 w-full rounded-full bg-surface pl-10 pr-10 text-[16px] text-ink outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-lime [&::-webkit-search-cancel-button]:hidden"
								/>
								{query && (
									<button
										type="button"
										aria-label="Clear search"
										onClick={() => setQuery("")}
										className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full bg-chip text-ink-2"
									>
										<X className="h-3.5 w-3.5" strokeWidth={2.8} />
									</button>
								)}
							</div>
						)}
						<BalanceCard status={status} account={account} />
						<ConsentBanner status={status} onManage={() => setManage(true)} />
						{hasAccounts ? (
							<>
								<AccountChips
									status={status}
									account={account}
									onSelect={setAccount}
									onAdd={() => setManage(true)}
								/>
								{status.inbox > 0 && (
									<InboxButton
										count={status.inbox}
										onOpen={() => {
											haptic(6);
											setParams({ view: "inbox" });
										}}
									/>
								)}
								<Movements
									month={month}
									onMonth={setMonth}
									account={account}
									query={query}
									version={version}
									onChanged={() => void loadBankStatus()}
								/>
							</>
						) : (
							<ConnectBank />
						)}
					</>
				)}
			</div>

			<ManageSheet
				open={manage}
				onOpenChange={setManage}
				status={status}
				onChanged={changed}
			/>
		</Page>
	);
}

function BalanceSkeleton() {
	return <div className="h-[132px] animate-pulse rounded-card bg-surface/70" />;
}

function BalanceCard({
	status,
	account,
}: {
	status: BankStatus;
	account: string | null;
}) {
	const selected = status.accounts.find((a) => a.id === account);
	const value = selected
		? (accountEuros(selected) ?? selected.balance ?? 0)
		: euroBalance(status);
	const { whole, cents } = Money.parts(value);
	const synced = lastSync(status);
	const syncError = (selected ? [selected] : status.accounts).find(
		(a) => a.lastSyncError,
	)?.lastSyncError;

	return (
		<div className="flex flex-col gap-2.5 rounded-card bg-surface p-5">
			<div className="flex items-center justify-between gap-3">
				<span className="truncate text-[14px] font-medium text-ink-2">
					{selected
						? `${selected.name ?? BankName.short(selected.aspspName)} balance`
						: "Across your accounts"}
				</span>
				{synced && (
					<span className="shrink-0 text-[12px] font-medium text-ink-3">
						Synced {relative(synced)}
					</span>
				)}
			</div>
			<p className="num flex items-baseline whitespace-nowrap font-semibold text-ink">
				<span className="mr-1 text-[26px] font-medium text-ink-3">
					{value < 0 ? "−€" : "€"}
				</span>
				<span className="text-[44px] tracking-[-0.025em]">{whole}</span>
				<span className="text-[44px] tracking-[-0.025em] text-ink-3">
					,{cents}
				</span>
			</p>
			{selected?.currency && selected.currency !== "EUR" ? (
				<p className="text-[12px] font-medium text-ink-3">
					{accountEuros(selected) !== null && selected.balance !== null
						? `${foreignMoney(selected.balance, selected.currency)} at today's ECB rate`
						: `Balance in ${selected.currency}`}
				</p>
			) : (
				!selected &&
				status.accounts.some((a) => a.enabled && !isEuroAccount(a)) && (
					<p className="text-[12px] font-medium text-ink-3">
						Other currencies converted at the ECB rate
					</p>
				)
			)}
			{syncError && (
				<p className="flex items-start gap-1.5 text-[12px] font-medium text-expense">
					<AlertTriangle
						className="mt-px h-3.5 w-3.5 shrink-0 fill-expense text-surface"
						strokeWidth={2.4}
					/>
					<span className="line-clamp-2">{syncError}</span>
				</p>
			)}
		</div>
	);
}

function ConsentBanner({
	status,
	onManage,
}: {
	status: BankStatus;
	onManage: () => void;
}) {
	const warnings = consentWarnings(status);
	if (!warnings.length) return null;
	const reconnect = () => {
		haptic(6);
		// One bank: straight to its consent page. More: pick in the Banks sheet.
		if (warnings.length === 1)
			void connect(warnings[0].bank, warnings[0].session?.aspspCountry ?? "IT");
		else onManage();
	};
	return (
		<div className="flex flex-col items-start gap-2.5 rounded-card bg-warn-soft p-4">
			{warnings.map(({ bank, session }) => (
				<div
					key={bank}
					className="flex items-center gap-2.5 text-[14px] font-semibold text-ink"
				>
					<span
						className="h-2.5 w-2.5 shrink-0 rounded-full"
						style={{ background: BankName.color(bank) }}
					/>
					{session && sessionValid(session)
						? `${BankName.short(bank)} access ends ${relative(new Date(session.validUntil))}`
						: `${BankName.short(bank)} access expired`}
				</div>
			))}
			<button
				type="button"
				onClick={reconnect}
				className="pressable flex h-9 items-center gap-1.5 rounded-full bg-lime px-3.5 text-[14px] font-semibold text-on-lime"
			>
				<RefreshCw className="h-3.5 w-3.5" strokeWidth={2.6} />
				Reconnect
			</button>
		</div>
	);
}

function AccountChips({
	status,
	account,
	onSelect,
	onAdd,
}: {
	status: BankStatus;
	account: string | null;
	onSelect: (id: string | null) => void;
	onAdd: () => void;
}) {
	return (
		<div className="-mx-5 flex gap-2 overflow-x-auto px-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
			<Chip
				title="All"
				selected={account === null}
				onClick={() => onSelect(null)}
			/>
			{status.accounts
				.filter((a) => a.enabled)
				.map((a) => (
					<Chip
						key={a.id}
						title={accountLabel(a)}
						selected={account === a.id}
						dot={BankName.color(a.aspspName)}
						onClick={() => onSelect(account === a.id ? null : a.id)}
					/>
				))}
			<button
				type="button"
				aria-label="Connect a bank"
				title="Connect a bank"
				onClick={onAdd}
				className="pressable grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface text-ink-2 hover:text-ink"
			>
				<Plus className="h-[15px] w-[15px]" strokeWidth={2.6} />
			</button>
		</div>
	);
}

function InboxButton({ count, onOpen }: { count: number; onOpen: () => void }) {
	return (
		<button
			type="button"
			onClick={onOpen}
			className="pressable flex w-full items-center gap-3.5 rounded-card bg-surface p-3.5 text-left animate-pop-in"
		>
			<span className="num grid h-11 w-11 shrink-0 place-items-center rounded-full bg-lime text-[17px] font-bold text-on-lime">
				{count}
			</span>
			<span className="min-w-0 flex-1">
				<span className="block text-[16px] font-semibold text-ink">
					To review
				</span>
				<span className="block text-[13px] text-ink-2">
					Import, link to what you typed, or dismiss
				</span>
			</span>
			<ChevronRight
				className="h-4 w-4 shrink-0 text-ink-3"
				strokeWidth={2.6}
				aria-hidden
			/>
		</button>
	);
}
