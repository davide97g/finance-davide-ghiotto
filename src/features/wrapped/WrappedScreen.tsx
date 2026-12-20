import { ArrowDownRight, ArrowUpRight, Equal, Share, X } from "lucide-react";
import {
	type CSSProperties,
	type ReactNode,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { useNavigate, useParams } from "react-router-dom";
import type { Category } from "../../models/category";
import { useCategoryStore } from "../../stores/category";
import {
	counts,
	ensureYear,
	startLedger,
	transactionsOfYear,
	useLedger,
} from "../../stores/ledger";
import { haptic, toast } from "../../stores/toast";
import {
	CategoryName,
	categoryTitle,
	colorOf,
	Dates,
	MONTHS,
	Money,
} from "../../ui/format";
import {
	makeReview,
	persona,
	type StoryCard,
	storyCards,
	WEEKDAYS,
	type YearReview,
} from "./review";

/**
 * "Year in review", port of `ios/Finance/Features/WrappedView.swift`:
 * full-screen story cards, tap or swipe to advance, hold to pause.
 */

const DURATION_MS = 7000;

interface Palette {
	background: string;
	ink: string;
	soft: string;
	accent: string;
}

// Fixed colors: the story looks the same in light and dark mode.
const DARK: Palette = {
	background: "#0D0E0C",
	ink: "#F2F4EF",
	soft: "#A3A79F",
	accent: "#D4F36A",
};
const LIME: Palette = {
	background: "#D4F36A",
	ink: "#121411",
	soft: "rgba(18,20,17,.62)",
	accent: "#121411",
};
const VIOLET: Palette = {
	background: "#7B6CF6",
	ink: "#FFFFFF",
	soft: "rgba(255,255,255,.75)",
	accent: "#D4F36A",
};

const PALETTES: Record<StoryCard, Palette> = {
	intro: DARK,
	totals: LIME,
	savings: VIOLET,
	categories: DARK,
	month: LIME,
	biggest: DARK,
	days: VIOLET,
	count: DARK,
	outro: LIME,
};

/** `#rrggbb` plus an alpha, for the palette inks. */
const alpha = (hex: string, a: number) =>
	/^#[0-9a-f]{6}$/i.test(hex)
		? `${hex}${Math.round(a * 255)
				.toString(16)
				.padStart(2, "0")}`
		: hex;

const STYLES = `
@keyframes wr-progress { from { width: 0 } to { width: 100% } }
@keyframes wr-in-next { from { opacity: 0; transform: translateX(48px) } to { opacity: 1; transform: none } }
@keyframes wr-in-back { from { opacity: 0; transform: translateX(-48px) } to { opacity: 1; transform: none } }
@keyframes wr-rise { from { opacity: 0; transform: translateY(24px) } to { opacity: 1; transform: none } }
@keyframes wr-grow { from { transform: scaleY(.04) } to { transform: none } }
@keyframes wr-grow-x { from { transform: scaleX(.04) } to { transform: none } }
`;

/** Staggered rise-in for the lines of a card. */
const rise = (order: number): CSSProperties => ({
	animation: `wr-rise .6s cubic-bezier(.32,.72,0,1) ${0.12 + order * 0.09}s both`,
});

// MARK: Story

interface StoryCategory {
	title: string;
	emoji: string | null;
	color: string;
}

export default function WrappedScreen() {
	const navigate = useNavigate();
	const params = useParams();
	const year = Number(params.year) || new Date().getFullYear();
	const byYear = useLedger((s) => s.byYear);
	const hidden = useLedger((s) => s.hidden);
	const categories = useCategoryStore((s) => s.categories);
	// `?card=N` starts there, paused (screenshots).
	const [start] = useState(() =>
		new URLSearchParams(window.location.search).get("card"),
	);
	const [index, setIndex] = useState(() => Number(start) || 0);
	const [forward, setForward] = useState(true);
	const [paused, setPaused] = useState(start !== null);
	const [held, setHeld] = useState(false);
	const press = useRef<{ x: number; y: number; at: number } | null>(null);

	useEffect(() => {
		startLedger();
		ensureYear(year);
		ensureYear(year - 1);
	}, [year]);

	const categoryIndex = useMemo(
		() => new Map(categories.map((c) => [c.id, c] as const)),
		[categories],
	);
	const review = useMemo(() => {
		const state = { ...useLedger.getState(), byYear, hidden };
		return makeReview(
			year,
			transactionsOfYear(state, year),
			transactionsOfYear(state, year - 1),
			(t) => counts(t, categoryIndex),
		);
	}, [byYear, hidden, year, categoryIndex]);
	const lookup = useMemo(() => {
		const out = new Map<string, StoryCategory>();
		const describe = (id: string) => {
			const c: Category | undefined = categoryIndex.get(id);
			out.set(id, {
				title: categoryTitle(c) || "Other",
				emoji: CategoryName.emoji(c?.name),
				color: colorOf(c?.color) ?? "#6C7069",
			});
		};
		for (const entry of review.topCategories) describe(entry.id);
		if (review.biggest) describe(review.biggest.category);
		return out;
	}, [review, categoryIndex]);

	const cards = storyCards(review);
	const at = Math.min(index, cards.length - 1);
	const card = cards[at];
	const palette = PALETTES[card];
	const last = at === cards.length - 1;

	const close = () => {
		if (window.history.state?.idx > 0) navigate(-1);
		else navigate("/stats", { replace: true });
	};
	const step = (delta: number) => {
		const target = at + delta;
		if (target < 0 || target >= cards.length) return;
		haptic(5);
		setForward(delta > 0);
		setIndex(target);
	};

	// Keyboard: arrows, space to pause, escape to close.
	// biome-ignore lint/correctness/useExhaustiveDependencies: step and close read the current card.
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "ArrowRight") step(1);
			else if (e.key === "ArrowLeft") step(-1);
			else if (e.key === "Escape") close();
			else if (e.key === " ") {
				e.preventDefault();
				setPaused((p) => !p);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [at, cards.length]);

	const share = async () => {
		setPaused(true);
		try {
			const blob = await renderPoster(review, lookup);
			const file = new File([blob], `finance-${year}-wrapped.png`, {
				type: "image/png",
			});
			if (navigator.canShare?.({ files: [file] })) {
				await navigator.share({ files: [file], title: `Our ${year}, wrapped` });
			} else {
				const url = URL.createObjectURL(blob);
				const a = document.createElement("a");
				a.href = url;
				a.download = file.name;
				a.click();
				setTimeout(() => URL.revokeObjectURL(url), 1000);
				toast.success("Image saved");
			}
		} catch (error) {
			if ((error as Error)?.name !== "AbortError")
				toast.error("Couldn't make the image");
		}
	};

	return (
		<div
			className="fixed inset-0 z-50 select-none overflow-hidden text-left transition-colors duration-500"
			style={{ background: palette.background, color: palette.ink }}
		>
			<style>{STYLES}</style>
			<div className="relative mx-auto flex h-full max-w-[520px] flex-col">
				<div className="relative z-10 space-y-3 px-4 pt-[calc(env(safe-area-inset-top)+10px)]">
					<div className="flex gap-1">
						{cards.map((c, i) => (
							<span
								key={c}
								className="h-[3px] flex-1 overflow-hidden rounded-full"
								style={{ background: alpha(palette.ink, 0.22) }}
							>
								{i < at || (i === at && last) ? (
									<span
										className="block h-full w-full rounded-full"
										style={{ background: palette.ink }}
									/>
								) : i === at ? (
									<span
										key={at}
										className="block h-full rounded-full"
										style={{
											background: palette.ink,
											animation: `wr-progress ${DURATION_MS}ms linear forwards`,
											animationPlayState: paused || held ? "paused" : "running",
										}}
										onAnimationEnd={() => step(1)}
									/>
								) : null}
							</span>
						))}
					</div>
					<div className="flex items-center">
						<span className="flex-1 text-[14px] font-bold">{year} wrapped</span>
						<button
							type="button"
							aria-label="Share"
							title="Share"
							onClick={() => void share()}
							className="pressable grid h-10 w-10 place-items-center"
						>
							<Share className="h-[18px] w-[18px]" strokeWidth={2.4} />
						</button>
						<button
							type="button"
							aria-label="Close"
							title="Close"
							onClick={close}
							className="pressable grid h-10 w-10 place-items-center"
						>
							<X className="h-5 w-5" strokeWidth={2.6} />
						</button>
					</div>
				</div>

				{/* One pointer handler: a tap on the left third goes back, elsewhere forward; holding pauses; a swipe changes card or closes. */}
				<div
					className="relative flex-1 touch-none"
					onPointerDown={(e) => {
						press.current = { x: e.clientX, y: e.clientY, at: Date.now() };
						setHeld(true);
					}}
					onPointerUp={(e) => {
						const begin = press.current;
						press.current = null;
						setHeld(false);
						if (!begin) return;
						setPaused(false);
						const dx = e.clientX - begin.x;
						const dy = e.clientY - begin.y;
						if (dy > 110 && Math.abs(dy) > Math.abs(dx)) return close();
						if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy))
							return step(dx < 0 ? 1 : -1);
						if (Date.now() - begin.at > 300 || Math.abs(dx) > 10) return;
						const rect = e.currentTarget.getBoundingClientRect();
						step(e.clientX - rect.left < rect.width / 3 ? -1 : 1);
					}}
					onPointerCancel={() => {
						press.current = null;
						setHeld(false);
					}}
				>
					<div
						key={card}
						className="absolute inset-0 flex flex-col px-7 pb-12 pt-6"
						style={{
							animation: `${forward ? "wr-in-next" : "wr-in-back"} .45s cubic-bezier(.32,.72,0,1)`,
						}}
					>
						<Page card={card} review={review} lookup={lookup} p={palette} />
					</div>
				</div>
				{card === "outro" && (
					<div className="relative z-10 px-7 pb-[max(24px,env(safe-area-inset-bottom))]">
						<button
							type="button"
							onClick={() => void share()}
							className="pressable flex h-[58px] w-full items-center justify-center gap-2 rounded-full bg-[#121411] text-[17px] font-semibold text-lime"
						>
							<Share className="h-[18px] w-[18px]" strokeWidth={2.4} />
							Share our year
						</button>
					</div>
				)}
			</div>
		</div>
	);
}

// MARK: Pages

function Big({
	children,
	size,
	color,
	style,
}: {
	children: ReactNode;
	size: number;
	color?: string;
	style?: CSSProperties;
}) {
	return (
		<p
			className="num whitespace-nowrap font-extrabold leading-[1.05]"
			style={{
				fontSize: `min(${size}px, ${((size / 390) * 100).toFixed(1)}vw)`,
				letterSpacing: -size * 0.04,
				color,
				...style,
			}}
		>
			{children}
		</p>
	);
}

function Line({
	children,
	size = 26,
	weight = 600,
	soft,
	p,
	style,
}: {
	children: ReactNode;
	size?: number;
	weight?: number;
	soft?: boolean;
	p: Palette;
	style?: CSSProperties;
}) {
	return (
		<p
			className="leading-tight"
			style={{
				fontSize: size,
				fontWeight: weight,
				color: soft ? p.soft : p.ink,
				...style,
			}}
		>
			{children}
		</p>
	);
}

function Page({
	card,
	review,
	lookup,
	p,
}: {
	card: StoryCard;
	review: YearReview;
	lookup: Map<string, StoryCategory>;
	p: Palette;
}) {
	const prevYear = review.year - 1;
	switch (card) {
		case "intro":
			return (
				<>
					<div className="flex-1" />
					<Line p={p} size={44} weight={700} style={rise(0)}>
						Your
					</Line>
					<Big size={132} color={p.accent} style={rise(1)}>
						{review.year}
					</Big>
					<Line p={p} size={44} weight={700} style={rise(2)}>
						in money
					</Line>
					<div className="flex-1" />
					<Line p={p} size={17} weight={500} soft style={rise(3)}>
						{review.transactionCount === 0
							? `Nothing logged in ${review.year} yet.`
							: `${review.transactionCount.toLocaleString("de-DE")} transactions, one story. Tap to begin.`}
					</Line>
				</>
			);
		case "totals": {
			const before = review.previousSpent;
			const change =
				before && before > 0 ? (review.spent - before) / before : null;
			return (
				<>
					<div className="flex-1" />
					<Line p={p} style={rise(0)}>
						You spent
					</Line>
					<Big size={68} style={rise(1)}>
						{Money.compact(review.spent)}
					</Big>
					<Line p={p} style={{ ...rise(2), marginTop: 18 }}>
						and earned
					</Line>
					<Big size={68} style={rise(3)}>
						{Money.compact(review.earned)}
					</Big>
					<div className="flex-1" />
					{change !== null && (
						<Line p={p} size={19} soft style={rise(4)}>
							{Math.abs(change) < 0.01
								? `About the same spending as ${prevYear}.`
								: `${Money.percent(Math.abs(change))} ${change < 0 ? "less" : "more"} spending than in ${prevYear}.`}
						</Line>
					)}
				</>
			);
		}
		case "savings": {
			const rate = review.savingRate ?? 0;
			const before = review.previousSavingRate;
			const same =
				before !== null && Money.percent(rate) === Money.percent(before);
			const up = before !== null && rate >= before;
			const Icon = same ? Equal : up ? ArrowUpRight : ArrowDownRight;
			return (
				<>
					<div className="flex-1" />
					<Line p={p} style={rise(0)}>
						{review.net >= 0 ? "You kept" : "You spent"}
					</Line>
					<Big size={140} color={p.accent} style={rise(1)}>
						{Money.percent(Math.abs(rate))}
					</Big>
					<Line p={p} style={rise(2)}>
						{review.net >= 0
							? "of everything that came in."
							: "more than came in."}
					</Line>
					{before !== null && (
						<span
							className="mt-[18px] flex h-9 w-fit items-center gap-1.5 rounded-full px-3.5 text-[16px] font-bold text-[#121411]"
							style={{ background: p.accent, ...rise(3) }}
						>
							<Icon className="h-4 w-4" strokeWidth={2.8} />
							{same
								? `Same as in ${prevYear}`
								: `${up ? "Up" : "Down"} from ${Money.percent(before)} in ${prevYear}`}
						</span>
					)}
					<div className="flex-1" />
					<Line p={p} size={19} soft style={rise(4)}>
						{review.net >= 0
							? `${Money.compact(review.net)} put aside in ${review.year}.`
							: `${Money.compact(-review.net)} more out than in.`}
					</Line>
				</>
			);
		}
		case "categories": {
			const top = review.topCategories;
			const largest = top[0]?.total || 1;
			const first = top[0] ? lookup.get(top[0].id) : null;
			return (
				<>
					<Line p={p} size={36} weight={800} style={rise(0)}>
						Where it went
					</Line>
					<Line
						p={p}
						size={16}
						weight={500}
						soft
						style={{ ...rise(0), marginTop: 8 }}
					>
						Your top {top.length} of {review.categoryCount} categories
					</Line>
					<div className="min-h-4 flex-1" />
					<div className="space-y-3.5">
						{top.map((entry, i) => {
							const c = lookup.get(entry.id);
							return (
								<div
									key={entry.id}
									className="flex items-center gap-3.5"
									style={rise(i + 1)}
								>
									<span
										className="grid h-[52px] w-[52px] shrink-0 place-items-center rounded-full text-[26px]"
										style={{ background: alpha(c?.color ?? "#6C7069", 0.28) }}
									>
										{c?.emoji ?? "•"}
									</span>
									<span className="min-w-0 flex-1 space-y-1.5">
										<span className="flex items-baseline justify-between gap-2 text-[18px] font-bold">
											<span className="truncate">{c?.title ?? "Other"}</span>
											<span className="num shrink-0">
												{Money.compact(entry.total)}
											</span>
										</span>
										<span
											className="block h-1.5 origin-left rounded-full"
											style={{
												width: `max(6px, ${(entry.total / largest) * 100}%)`,
												background: i === 0 ? p.accent : alpha(p.ink, 0.5),
												animation: `wr-grow-x .7s cubic-bezier(.32,.72,0,1) ${0.2 + i * 0.09}s both`,
											}}
										/>
									</span>
								</div>
							);
						})}
					</div>
					<div className="flex-1" />
					{review.spent > 0 && top[0] && (
						<Line p={p} size={17} weight={500} soft style={rise(7)}>
							{first?.title ?? "Other"} alone took{" "}
							{Money.percent(top[0].total / review.spent)} of the year's
							spending.
						</Line>
					)}
				</>
			);
		}
		case "month": {
			const top = (review.topMonth ?? 1) - 1;
			const highest = Math.max(...review.monthly, 1);
			const active = review.monthly.filter((v) => v > 0);
			const average = active.length
				? active.reduce((s, v) => s + v, 0) / active.length
				: 0;
			return (
				<>
					<Line p={p} style={rise(0)}>
						The priciest month was
					</Line>
					<Big size={64} style={rise(1)}>
						{MONTHS[top]}
					</Big>
					<Line p={p} size={32} weight={700} style={rise(2)}>
						<span className="num">{Money.compact(review.monthly[top])}</span>
					</Line>
					<div className="min-h-6 flex-1" />
					<div className="flex h-[216px] items-end gap-1.5" style={rise(3)}>
						{review.monthly.map((value, i) => (
							<span
								key={MONTHS[i]}
								className="flex flex-1 flex-col items-center gap-1.5"
							>
								<span
									className="block w-full origin-bottom rounded-[5px]"
									style={{
										height: Math.max(4, (190 * value) / highest),
										background: i === top ? p.ink : alpha(p.ink, 0.22),
										animation: `wr-grow .7s cubic-bezier(.32,.72,0,1) ${0.25 + i * 0.03}s both`,
									}}
								/>
								<span
									className="text-[12px] font-bold"
									style={{ color: i === top ? p.ink : p.soft }}
								>
									{MONTHS[i][0]}
								</span>
							</span>
						))}
					</div>
					<div className="flex-1" />
					<Line p={p} size={19} soft style={rise(4)}>
						A typical month: {Money.compact(average)}.
					</Line>
				</>
			);
		}
		case "biggest": {
			const t = review.biggest;
			if (!t) return null;
			const c = lookup.get(t.category);
			const date = Dates.parse(t.date).toLocaleDateString("en-GB", {
				day: "numeric",
				month: "long",
			});
			return (
				<>
					<div className="flex-1" />
					<Line p={p} style={rise(0)}>
						Your biggest single expense
					</Line>
					<span
						className="my-3.5 grid h-28 w-28 place-items-center rounded-full text-[64px]"
						style={{
							background: alpha(c?.color ?? "#6C7069", 0.3),
							...rise(1),
						}}
					>
						{c?.emoji ?? "💸"}
					</span>
					<Big size={72} color={p.accent} style={rise(2)}>
						{Money.compact(t.amount)}
					</Big>
					<Line p={p} weight={700} style={{ ...rise(3), marginTop: 8 }}>
						{t.description || c?.title || "Other"}
					</Line>
					<Line
						p={p}
						size={17}
						weight={500}
						soft
						style={{ ...rise(4), marginTop: 8 }}
					>
						{c?.title ?? "Other"} · {date}
					</Line>
					<div className="flex-1" />
				</>
			);
		}
		case "days": {
			const top = review.topWeekday ?? 5;
			const highest = Math.max(...review.weekdays, 1);
			const day = review.busiestDay;
			return (
				<>
					<div className="flex-1" />
					<Line p={p} size={56} weight={800} style={rise(0)}>
						{WEEKDAYS[top]}s
					</Line>
					<Line
						p={p}
						size={30}
						weight={700}
						style={{ ...rise(1), marginTop: 6 }}
					>
						are for spending.
					</Line>
					<div
						className="my-5 flex h-[176px] shrink-0 items-end gap-2.5"
						style={rise(2)}
					>
						{review.weekdays.map((value, i) => (
							<span
								key={WEEKDAYS[i]}
								className="flex flex-1 flex-col items-center gap-1.5"
							>
								<span
									className="block w-full origin-bottom rounded-[6px]"
									style={{
										height: Math.max(4, (150 * value) / highest),
										background: i === top ? p.accent : alpha(p.ink, 0.3),
										animation: `wr-grow .7s cubic-bezier(.32,.72,0,1) ${0.25 + i * 0.04}s both`,
									}}
								/>
								<span
									className="text-[13px] font-bold"
									style={{ color: i === top ? p.ink : p.soft }}
								>
									{WEEKDAYS[i][0]}
								</span>
							</span>
						))}
					</div>
					{day && (
						<div
							className="rounded-[22px] bg-white/15 p-[18px]"
							style={rise(3)}
						>
							<p className="text-[14px] font-bold" style={{ color: p.soft }}>
								Busiest day
							</p>
							<p className="text-[24px] font-extrabold">
								{Dates.parse(day.date).toLocaleDateString("en-GB", {
									weekday: "long",
									day: "numeric",
									month: "long",
								})}
							</p>
							<p
								className="num text-[16px] font-semibold"
								style={{ color: p.soft }}
							>
								{day.count} transactions · {Money.compact(day.spent)} spent
							</p>
						</div>
					)}
					<div className="flex-1" />
				</>
			);
		}
		case "count":
			return (
				<>
					<div className="flex-1" />
					<Big size={128} color={p.accent} style={rise(0)}>
						{review.transactionCount.toLocaleString("de-DE")}
					</Big>
					<Line p={p} size={32} weight={700} style={rise(1)}>
						transactions logged
					</Line>
					<Line
						p={p}
						size={20}
						weight={500}
						soft
						style={{ ...rise(2), marginTop: 14 }}
					>
						on {review.activeDays} different days. That's about{" "}
						{Math.round(review.transactionCount / 52)} a week, every week.
					</Line>
					<div className="flex-1" />
					<Line p={p} size={17} weight={500} soft style={rise(3)}>
						Every one of them typed by hand. Respect.
					</Line>
				</>
			);
		case "outro": {
			const who = persona(review);
			return (
				<>
					<div className="flex-1" />
					<Line p={p} style={rise(0)}>
						{review.year} made you
					</Line>
					<Big size={56} style={rise(1)}>
						{who.title}
					</Big>
					<Line
						p={p}
						size={21}
						weight={500}
						soft
						style={{ ...rise(2), marginTop: 6 }}
					>
						{who.line}
					</Line>
					<div className="flex-1" />
					<div className="flex gap-[22px]" style={rise(3)}>
						<Stat p={p} title="Spent" value={Money.compact(review.spent)} />
						<Stat
							p={p}
							title="Saved"
							value={
								review.savingRate === null
									? "–"
									: Money.percent(Math.max(review.savingRate, 0))
							}
						/>
						<Stat
							p={p}
							title="Logged"
							value={review.transactionCount.toLocaleString("de-DE")}
						/>
					</div>
					<Line
						p={p}
						size={24}
						weight={800}
						style={{ ...rise(4), marginTop: 18 }}
					>
						See you in {review.year + 1}.
					</Line>
				</>
			);
		}
	}
}

function Stat({
	p,
	title,
	value,
}: {
	p: Palette;
	title: string;
	value: string;
}) {
	return (
		<span className="min-w-0">
			<span className="block text-[13px] font-bold" style={{ color: p.soft }}>
				{title}
			</span>
			<span className="num block truncate text-[22px] font-extrabold">
				{value}
			</span>
		</span>
	);
}

// MARK: Share image

const FONT = `-apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, "Segoe UI", Roboto, sans-serif`;

/**
 * A 1080×1920 story poster of the year, drawn on a canvas: the web has no
 * view-to-image renderer like iOS's `ImageRenderer`, so it shares a summary
 * rather than the card on screen.
 */
async function renderPoster(
	review: YearReview,
	lookup: Map<string, StoryCategory>,
): Promise<Blob> {
	const W = 1080;
	const H = 1920;
	const canvas = document.createElement("canvas");
	canvas.width = W;
	canvas.height = H;
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("no canvas");
	const text = (
		value: string,
		x: number,
		y: number,
		weight: number,
		size: number,
		color: string,
		maxWidth?: number,
	) => {
		ctx.font = `${weight} ${size}px ${FONT}`;
		ctx.fillStyle = color;
		ctx.fillText(value, x, y, maxWidth);
	};
	const pad = 90;

	ctx.fillStyle = DARK.background;
	ctx.fillRect(0, 0, W, H);

	text("Our", pad, 300, 700, 110, DARK.ink);
	text(String(review.year), pad - 10, 560, 800, 330, DARK.accent, W - pad * 2);
	text("wrapped", pad, 700, 700, 110, DARK.ink);

	const stats: [string, string][] = [
		["Spent", Money.compact(review.spent)],
		["Earned", Money.compact(review.earned)],
		[
			"Saved",
			review.savingRate === null
				? "–"
				: Money.percent(Math.max(review.savingRate, 0)),
		],
	];
	stats.forEach(([title, value], i) => {
		const x = pad + i * 320;
		text(title, x, 860, 700, 38, DARK.soft);
		text(value, x, 940, 800, 64, DARK.ink, 290);
	});

	text("Where it went", pad, 1090, 800, 56, DARK.ink);
	const top = review.topCategories.slice(0, 3);
	const largest = top[0]?.total || 1;
	top.forEach((entry, i) => {
		const c = lookup.get(entry.id);
		const y = 1180 + i * 130;
		ctx.fillStyle = alpha(c?.color ?? "#6C7069", 0.33);
		ctx.beginPath();
		ctx.arc(pad + 46, y + 10, 46, 0, Math.PI * 2);
		ctx.fill();
		ctx.textAlign = "center";
		text(c?.emoji ?? "•", pad + 46, y + 28, 400, 50, DARK.ink);
		ctx.textAlign = "left";
		text(c?.title ?? "Other", pad + 124, y + 6, 700, 44, DARK.ink, 520);
		ctx.textAlign = "right";
		text(Money.compact(entry.total), W - pad, y + 6, 800, 44, DARK.ink);
		ctx.textAlign = "left";
		ctx.fillStyle = i === 0 ? DARK.accent : alpha(DARK.ink, 0.5);
		const width = Math.max(12, ((W - pad * 2 - 124) * entry.total) / largest);
		ctx.beginPath();
		ctx.roundRect(pad + 124, y + 30, width, 12, 6);
		ctx.fill();
	});

	const who = persona(review);
	ctx.fillStyle = DARK.accent;
	ctx.beginPath();
	ctx.roundRect(pad, 1600, W - pad * 2, 190, 48);
	ctx.fill();
	text(`${review.year} made us`, pad + 50, 1670, 700, 38, "#121411");
	text(who.title, pad + 50, 1750, 800, 70, "#121411", W - pad * 2 - 100);

	ctx.beginPath();
	ctx.fillStyle = DARK.accent;
	ctx.arc(pad + 8, 1862, 8, 0, Math.PI * 2);
	ctx.fill();
	text(`Finance · ${review.year} wrapped`, pad + 30, 1872, 600, 30, DARK.soft);

	return new Promise((resolve, reject) =>
		canvas.toBlob(
			(b) => (b ? resolve(b) : reject(new Error("no image"))),
			"image/png",
		),
	);
}
