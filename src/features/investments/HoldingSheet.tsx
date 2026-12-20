import {
	ChevronLeft,
	Loader2,
	PencilLine,
	Search,
	Trash2,
	X,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
	Investments as Api,
	type Holding,
	type HoldingInput,
	type Listing,
} from "../../api/investments";
import { cn } from "../../lib/utils";
import { haptic, toast } from "../../stores/toast";
import { Chip, PrimaryButton, RoundIcon, RowGroup } from "../../ui/kit";
import { Sheet } from "../../ui/Sheet";
import {
	brokerChoices,
	decimalInput,
	decimalText,
	deleteHolding,
	errorText,
	ISIN,
	parseDecimal,
	priceText,
	saveHolding,
	useInvestments,
} from "./store";

/**
 * Add an investment (search a listing, or type it in with a price of your
 * own) or edit one, with delete behind an in-app confirmation.
 */
export default function HoldingSheet({
	open,
	holding,
	onOpenChange,
}: {
	open: boolean;
	/** null: a new one. */
	holding: Holding | null;
	onOpenChange: (open: boolean) => void;
}) {
	return (
		<Sheet
			open={open}
			onOpenChange={onOpenChange}
			title={holding ? "Edit investment" : "Add investment"}
			height="large"
		>
			{open && (
				<Flow
					key={holding?.id ?? "new"}
					holding={holding}
					onClose={() => onOpenChange(false)}
				/>
			)}
		</Sheet>
	);
}

type Step = "search" | "form";

interface Draft {
	broker: string;
	name: string;
	isin: string;
	symbol: string | null;
	/** The listing picked in this session, for the quote row. */
	listing: Listing | null;
	quantity: string;
	avgPrice: string;
	manualPrice: string;
}

const draftOf = (h: Holding | null): Draft => ({
	broker: h?.broker ?? "",
	name: h?.name ?? "",
	isin: h?.isin ?? "",
	symbol: h?.symbol ?? null,
	listing: null,
	quantity: decimalText(h?.quantity),
	avgPrice: decimalText(h?.avgPrice),
	manualPrice: decimalText(h?.manualPrice),
});

function Flow({
	holding,
	onClose,
}: {
	holding: Holding | null;
	onClose: () => void;
}) {
	const [step, setStep] = useState<Step>(holding ? "form" : "search");
	const [query, setQuery] = useState("");
	const [draft, setDraft] = useState<Draft>(() => draftOf(holding));

	const pick = (listing: Listing) => {
		haptic(6);
		const q = query.trim().toUpperCase();
		setDraft((d) => ({
			...d,
			symbol: listing.symbol,
			listing,
			name: holding && d.name ? d.name : listing.name,
			isin: ISIN.test(q) ? q : d.isin,
		}));
		setStep("form");
	};

	const manual = () => {
		haptic(6);
		const q = query.trim();
		const isin = ISIN.test(q.toUpperCase()) ? q.toUpperCase() : "";
		setDraft((d) => ({
			...d,
			symbol: null,
			listing: null,
			isin: isin || d.isin,
			name: d.name || (isin ? "" : q),
		}));
		setStep("form");
	};

	return step === "search" ? (
		<SearchStep
			query={query}
			onQuery={setQuery}
			onPick={pick}
			onManual={manual}
			onBack={holding ? () => setStep("form") : null}
			onClose={onClose}
		/>
	) : (
		<FormStep
			holding={holding}
			draft={draft}
			onDraft={setDraft}
			onSearch={() => {
				setQuery(draft.isin || draft.symbol || draft.name);
				setStep("search");
			}}
			onBack={holding ? null : () => setStep("search")}
			onClose={onClose}
		/>
	);
}

function Header({
	title,
	onBack,
	onClose,
}: {
	title: string;
	onBack: (() => void) | null;
	onClose: () => void;
}) {
	return (
		<div className="flex items-center gap-3 px-5 pt-3">
			{onBack ? (
				<RoundIcon icon={ChevronLeft} size={44} label="Back" onClick={onBack} />
			) : (
				<RoundIcon icon={X} size={44} label="Close" onClick={onClose} />
			)}
			<h1 className="min-w-0 flex-1 truncate text-[17px] font-semibold text-ink">
				{title}
			</h1>
		</div>
	);
}

// MARK: Search

function SearchStep({
	query,
	onQuery,
	onPick,
	onManual,
	onBack,
	onClose,
}: {
	query: string;
	onQuery: (q: string) => void;
	onPick: (listing: Listing) => void;
	onManual: () => void;
	onBack: (() => void) | null;
	onClose: () => void;
}) {
	const [results, setResults] = useState<Listing[] | null>(null);
	const [searching, setSearching] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const latest = useRef(0);
	const q = query.trim();

	useEffect(() => {
		const id = ++latest.current;
		if (q.length < 2) {
			setResults(null);
			setSearching(false);
			setError(null);
			return;
		}
		setSearching(true);
		const timer = setTimeout(() => {
			Api.lookup(q)
				.then(({ results }) => {
					if (id !== latest.current) return;
					setResults(results);
					setError(null);
				})
				.catch((err) => {
					if (id !== latest.current) return;
					setError(errorText(err));
					setResults(null);
				})
				.finally(() => {
					if (id === latest.current) setSearching(false);
				});
		}, 400);
		return () => clearTimeout(timer);
	}, [q]);

	return (
		<div className="flex min-h-0 flex-1 flex-col text-left animate-fade-in">
			<Header
				title={onBack ? "Change listing" : "Add investment"}
				onBack={onBack}
				onClose={onClose}
			/>
			<div className="flex-1 space-y-4 overflow-y-auto px-5 pb-10 pt-4">
				<div className="relative">
					<Search
						className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3"
						strokeWidth={2.4}
					/>
					<input
						type="search"
						value={query}
						onChange={(e) => onQuery(e.target.value)}
						placeholder="ISIN, ticker or name"
						aria-label="Search listings"
						autoComplete="off"
						autoCapitalize="characters"
						spellCheck={false}
						// biome-ignore lint/a11y/noAutofocus: searching is the one thing to do here.
						autoFocus
						className="h-11 w-full rounded-full bg-surface pl-10 pr-10 text-[16px] text-ink outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-lime [&::-webkit-search-cancel-button]:hidden"
					/>
					{searching ? (
						<Loader2
							className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-ink-3"
							strokeWidth={2.4}
						/>
					) : (
						query && (
							<button
								type="button"
								aria-label="Clear search"
								onClick={() => onQuery("")}
								className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full bg-chip text-ink-2"
							>
								<X className="h-3.5 w-3.5" strokeWidth={2.8} />
							</button>
						)
					)}
				</div>

				{q.length < 2 ? (
					<p className="px-1 text-[14px] text-ink-2">
						Type the ISIN from your broker's app (like IE00BK5BQT80), a ticker
						(VWCE) or a name. Prices then update by themselves.
					</p>
				) : error ? (
					<p className="px-1 text-[14px] text-expense">{error}</p>
				) : results && results.length === 0 && !searching ? (
					<p className="px-1 text-[14px] text-ink-2">
						No listing found for “{q}”. Check the code, or enter it by hand.
					</p>
				) : results && results.length > 0 ? (
					<RowGroup className={cn(searching && "opacity-60")}>
						{results.map((r) => (
							<ListingRow
								key={`${r.symbol}-${r.exchange}`}
								listing={r}
								onClick={() => onPick(r)}
							/>
						))}
					</RowGroup>
				) : null}

				<button
					type="button"
					onClick={onManual}
					className="pressable flex h-[50px] w-full items-center justify-center gap-2 rounded-full bg-surface text-[16px] font-semibold text-ink"
				>
					<PencilLine className="h-[18px] w-[18px]" strokeWidth={2.2} />
					Enter manually
				</button>
			</div>
		</div>
	);
}

const listingDetail = (l: Listing) =>
	[l.symbol, l.exchange, l.type].filter(Boolean).join(" · ");

function ListingRow({
	listing: l,
	onClick,
}: {
	listing: Listing;
	onClick: () => void;
}) {
	const foreign = !!l.currency && l.currency !== "EUR";
	return (
		<button
			type="button"
			onClick={onClick}
			className="flex w-full items-center gap-3 py-3 text-left transition-opacity active:opacity-70"
		>
			<span className="min-w-0 flex-1">
				<span className="line-clamp-2 text-[15px] font-semibold leading-snug text-ink">
					{l.name}
				</span>
				<span className="block truncate text-[13px] font-medium text-ink-2">
					{listingDetail(l)}
				</span>
			</span>
			<span className="flex shrink-0 flex-col items-end gap-0.5">
				<span className="num text-[15px] font-semibold text-ink">
					{l.price !== null ? priceText(l.price, l.currency) : "—"}
				</span>
				{foreign && l.priceEur !== null && (
					<span className="num text-[12px] font-medium text-ink-3">
						{priceText(l.priceEur, "EUR")}
					</span>
				)}
			</span>
		</button>
	);
}

// MARK: Form

function FormStep({
	holding,
	draft,
	onDraft,
	onSearch,
	onBack,
	onClose,
}: {
	holding: Holding | null;
	draft: Draft;
	onDraft: (update: (d: Draft) => Draft) => void;
	onSearch: () => void;
	onBack: (() => void) | null;
	onClose: () => void;
}) {
	const portfolio = useInvestments((s) => s.portfolio);
	const choices = brokerChoices(portfolio);
	const [custom, setCustom] = useState(
		() => !!draft.broker && !choices.includes(draft.broker),
	);
	const [saving, setSaving] = useState(false);
	const [confirming, setConfirming] = useState(false);
	const set = (patch: Partial<Draft>) => onDraft((d) => ({ ...d, ...patch }));

	const manual = !draft.symbol;
	const quantity = parseDecimal(draft.quantity);
	const avgPrice = parseDecimal(draft.avgPrice);
	const manualPrice = parseDecimal(draft.manualPrice);
	const isin = draft.isin.trim().toUpperCase();
	const isinBad = !!isin && !ISIN.test(isin);
	const valid =
		!!draft.broker.trim() &&
		!!draft.name.trim() &&
		quantity > 0 &&
		!isinBad &&
		(!draft.avgPrice || avgPrice >= 0) &&
		(!manual || manualPrice > 0);

	const save = async () => {
		if (!valid || saving) return;
		setSaving(true);
		const body: HoldingInput = {
			broker: draft.broker.trim(),
			name: draft.name.trim(),
			isin: isin || null,
			quantity,
			avgPrice: draft.avgPrice ? avgPrice : null,
		};
		// A new symbol drops the stored quote, so it is only sent when it changed.
		if (!holding || holding.symbol !== draft.symbol) body.symbol = draft.symbol;
		if (manual) body.manualPrice = manualPrice;
		else if (holding?.manualPrice != null && !holding.symbol)
			body.manualPrice = null;
		try {
			await saveHolding(holding?.id ?? null, body);
			haptic(10);
			toast.success(holding ? "Investment saved" : "Investment added");
			onClose();
		} catch (error) {
			toast.error(errorText(error));
			setSaving(false);
		}
	};

	const remove = async () => {
		if (!holding) return;
		setSaving(true);
		try {
			await deleteHolding(holding.id);
			haptic(10);
			toast.success("Investment deleted");
			onClose();
		} catch (error) {
			toast.error(errorText(error));
			setSaving(false);
		}
	};

	const listing = draft.listing;
	const quote =
		listing && listing.price !== null
			? `${priceText(listing.price, listing.currency)}${
					listing.currency !== "EUR" && listing.priceEur !== null
						? ` · ${priceText(listing.priceEur, "EUR")}`
						: ""
				}`
			: holding && holding.symbol === draft.symbol && holding.price !== null
				? priceText(holding.price, holding.priceCurrency)
				: null;

	return (
		<div className="flex min-h-0 flex-1 flex-col text-left animate-fade-in">
			<Header
				title={holding ? "Edit investment" : "New investment"}
				onBack={onBack}
				onClose={onClose}
			/>
			<div className="flex-1 space-y-5 overflow-y-auto px-5 pb-6 pt-4">
				<div className="flex items-center gap-3 rounded-card bg-surface px-4 py-3.5">
					<span className="min-w-0 flex-1">
						<span className="block text-[13px] font-medium text-ink-2">
							{manual ? "Price" : "Quote"}
						</span>
						<span className="block truncate text-[15px] font-semibold text-ink">
							{manual
								? "Entered by you"
								: listing
									? [listing.symbol, listing.exchange]
											.filter(Boolean)
											.join(" · ")
									: draft.symbol}
						</span>
						{!manual && quote && (
							<span className="num block truncate text-[13px] font-medium text-ink-2">
								{quote}
							</span>
						)}
					</span>
					<button
						type="button"
						onClick={onSearch}
						className="pressable h-9 shrink-0 rounded-full bg-well px-3.5 text-[14px] font-semibold text-ink"
					>
						{manual ? "Find listing" : "Change"}
					</button>
				</div>

				<Section title="Broker">
					<div className="flex flex-wrap gap-2">
						{choices.map((b) => (
							<Chip
								key={b}
								title={b}
								selected={!custom && draft.broker === b}
								onClick={() => {
									haptic(5);
									setCustom(false);
									set({ broker: b });
								}}
							/>
						))}
						<Chip
							title="Other…"
							selected={custom}
							onClick={() => {
								haptic(5);
								setCustom(true);
								set({ broker: "" });
							}}
						/>
					</div>
					{custom && (
						<input
							type="text"
							value={draft.broker}
							onChange={(e) => set({ broker: e.target.value })}
							placeholder="Broker name"
							aria-label="Broker name"
							maxLength={60}
							// biome-ignore lint/a11y/noAutofocus: the chip was tapped to type a name.
							autoFocus
							className="mt-2.5 h-11 w-full rounded-full bg-surface px-4 text-[16px] text-ink outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-lime"
						/>
					)}
				</Section>

				<Section title="Details">
					<div className="divide-y divide-line rounded-card bg-surface">
						<label className="block cursor-text px-4 py-3">
							<span className="block text-[13px] font-medium text-ink-2">
								Name
							</span>
							<textarea
								rows={1}
								value={draft.name}
								onChange={(e) =>
									set({ name: e.target.value.replace(/\n/g, " ") })
								}
								placeholder="Fund or share"
								maxLength={120}
								className="mt-0.5 block w-full resize-none bg-transparent text-[16px] text-ink outline-none [field-sizing:content] placeholder:text-ink-3"
							/>
						</label>
						<Field label="ISIN" error={isinBad ? "12 characters" : null}>
							<input
								type="text"
								value={draft.isin}
								onChange={(e) =>
									set({
										isin: e.target.value
											.toUpperCase()
											.replace(/[^A-Z0-9]/g, "")
											.slice(0, 12),
									})
								}
								placeholder="Optional"
								autoCapitalize="characters"
								spellCheck={false}
								className={cn(inputClass, "num")}
							/>
						</Field>
						<Field label="Quantity">
							<input
								type="text"
								inputMode="decimal"
								value={draft.quantity}
								onChange={(e) =>
									set({ quantity: decimalInput(e.target.value, 6) })
								}
								placeholder="0"
								className={cn(inputClass, "num")}
							/>
						</Field>
						<Field label="Avg. buy price">
							<EuroInput
								value={draft.avgPrice}
								onChange={(v) => set({ avgPrice: v })}
								placeholder="Optional"
							/>
						</Field>
						{manual && (
							<Field label="Price per share">
								<EuroInput
									value={draft.manualPrice}
									onChange={(v) => set({ manualPrice: v })}
									placeholder="Required"
								/>
							</Field>
						)}
					</div>
					<p className="mt-2 px-1 text-[12px] text-ink-3">
						{manual
							? "Without a quote the value uses this price until you change it."
							: "The average buy price gives the gain; leave it empty if you don't know it."}
					</p>
				</Section>

				{holding &&
					(confirming ? (
						<div className="space-y-3 rounded-card bg-surface p-4 animate-pop-in">
							<p className="text-[15px] font-semibold text-ink">
								Delete “{holding.name}”?
							</p>
							<p className="text-[14px] text-ink-2">
								It comes off the portfolio and net worth from today.
							</p>
							<div className="flex gap-2.5">
								<button
									type="button"
									onClick={() => setConfirming(false)}
									className="pressable h-11 flex-1 rounded-full bg-well text-[15px] font-semibold text-ink"
								>
									Cancel
								</button>
								<button
									type="button"
									disabled={saving}
									onClick={() => void remove()}
									className="pressable h-11 flex-1 rounded-full bg-expense text-[15px] font-semibold text-white disabled:opacity-60"
								>
									Delete
								</button>
							</div>
						</div>
					) : (
						<button
							type="button"
							onClick={() => {
								haptic(8);
								setConfirming(true);
							}}
							className="pressable flex h-[50px] w-full items-center justify-center gap-2 text-[16px] font-semibold text-expense"
						>
							<Trash2 className="h-[18px] w-[18px]" strokeWidth={2.2} />
							Delete investment
						</button>
					))}
			</div>
			<div className="shrink-0 px-5 pb-[max(8px,env(safe-area-inset-bottom))] pt-2">
				<PrimaryButton disabled={!valid || saving} onClick={() => void save()}>
					{saving ? "Saving…" : holding ? "Save" : "Add investment"}
				</PrimaryButton>
			</div>
		</div>
	);
}

const inputClass =
	"min-w-0 flex-1 bg-transparent text-right text-[16px] text-ink outline-none placeholder:text-ink-3";

function Section({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section>
			<h2 className="mb-2 px-1 text-[12px] font-semibold uppercase tracking-[0.05em] text-ink-3">
				{title}
			</h2>
			{children}
		</section>
	);
}

function Field({
	label,
	error,
	children,
}: {
	label: string;
	error?: string | null;
	children: ReactNode;
}) {
	return (
		// biome-ignore lint/a11y/noLabelWithoutControl: the input is passed in as a child.
		<label className="flex min-h-[52px] cursor-text items-center gap-3 px-4">
			<span className="shrink-0 text-[15px] font-medium text-ink-2">
				{label}
				{error && (
					<span className="block text-[11px] font-medium text-expense">
						{error}
					</span>
				)}
			</span>
			{children}
		</label>
	);
}

function EuroInput({
	value,
	onChange,
	placeholder,
}: {
	value: string;
	onChange: (value: string) => void;
	placeholder: string;
}) {
	return (
		<span className="flex min-w-0 flex-1 items-baseline justify-end gap-1">
			{value && <span className="text-[15px] text-ink-3">€</span>}
			<input
				type="text"
				inputMode="decimal"
				value={value}
				onChange={(e) => onChange(decimalInput(e.target.value, 4))}
				placeholder={placeholder}
				// Sized to its text, so the € sits right before the number.
				size={Math.max((value || placeholder).length, 1)}
				className="num min-w-0 max-w-full bg-transparent text-right text-[16px] text-ink outline-none placeholder:text-ink-3"
			/>
		</span>
	);
}
