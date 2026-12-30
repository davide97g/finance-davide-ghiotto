import {
	Baby,
	Banknote,
	BookOpen,
	Briefcase,
	BriefcaseMedical,
	Car,
	ChevronRight,
	Coffee,
	Dumbbell,
	Fuel,
	Gift,
	Heart,
	Home,
	Landmark,
	Laptop,
	LayoutGrid,
	type LucideIcon,
	MonitorPlay,
	PawPrint,
	Plane,
	Repeat,
	Scissors,
	Shield,
	Shirt,
	ShoppingBag,
	ShoppingCart,
	Sofa,
	Sparkles,
	Split,
	Tag as TagIcon,
	TramFront,
	TrendingUp,
	Undo2,
	Utensils,
	Wifi,
	Wrench,
	Zap,
} from "lucide-react";
import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from "react";
import { cn } from "../lib/utils";
import type { Category } from "../models/category";
import type { Transaction } from "../models/transaction";
import { useCategoryStore } from "../stores/category";
import { useHousehold } from "../stores/household";
import { useSyncStore } from "../stores/sync";
import { useTagStore } from "../stores/tag";
import { useUserStore } from "../stores/user";
import {
	CategoryName,
	categoryEmoji,
	categoryTitle,
	colorOf,
	Dates,
	Money,
	signed,
	tint,
} from "./format";

/**
 * Building blocks ported from `ios/Finance/Design/Components.swift`. Sizes are
 * the iOS point sizes in px; cards are 26px continuous-ish rounded, padding 18.
 */

// MARK: Surfaces

export function Card({
	className,
	children,
	style,
}: {
	className?: string;
	children: ReactNode;
	style?: CSSProperties;
}) {
	return (
		<div
			className={cn("rounded-card bg-surface p-[18px]", className)}
			style={style}
		>
			{children}
		</div>
	);
}

// MARK: Buttons

export function RoundIcon({
	icon: Icon,
	size = 46,
	className,
	iconClassName,
	badge,
	label,
	onClick,
}: {
	icon: LucideIcon;
	size?: number;
	className?: string;
	iconClassName?: string;
	badge?: boolean;
	label: string;
	onClick?: () => void;
}) {
	return (
		<button
			type="button"
			aria-label={label}
			title={label}
			onClick={onClick}
			className={cn(
				"pressable relative grid shrink-0 place-items-center rounded-full bg-surface text-ink",
				className,
			)}
			style={{ width: size, height: size }}
		>
			<Icon
				className={iconClassName}
				style={{ width: size * 0.4, height: size * 0.4 }}
				strokeWidth={2.2}
			/>
			{badge && (
				<span className="absolute right-[3px] top-[3px] h-2.5 w-2.5 rounded-full border-2 border-surface bg-lime" />
			)}
		</button>
	);
}

export function PrimaryButton({
	className,
	children,
	...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
	return (
		<button
			type="button"
			{...props}
			className={cn(
				"pressable flex h-[58px] w-full items-center justify-center gap-2 rounded-full bg-lime text-[17px] font-semibold text-on-lime disabled:bg-chip disabled:text-ink-3 disabled:active:scale-100",
				className,
			)}
		>
			{children}
		</button>
	);
}

export function Chip({
	title,
	selected,
	dot,
	onClick,
	className,
}: {
	title: ReactNode;
	selected?: boolean;
	dot?: string | null;
	onClick?: () => void;
	className?: string;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			aria-pressed={selected}
			className={cn(
				"pressable flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-[15px]",
				selected
					? "bg-lime font-semibold text-on-lime"
					: "bg-surface font-medium text-ink ring-1 ring-inset ring-line",
				className,
			)}
		>
			{dot && (
				<span className="h-2 w-2 rounded-full" style={{ background: dot }} />
			)}
			{title}
		</button>
	);
}

/** Lime pill segmented control (Month / Year, Out / In). */
export function Segmented<T extends string>({
	value,
	options,
	onChange,
	className,
}: {
	value: T;
	options: { value: T; label: ReactNode }[];
	onChange: (value: T) => void;
	className?: string;
}) {
	return (
		<div
			className={cn("flex gap-0.5 rounded-full bg-surface p-[3px]", className)}
		>
			{options.map((o) => {
				const on = o.value === value;
				return (
					<button
						key={o.value}
						type="button"
						onClick={() => onChange(o.value)}
						aria-pressed={on}
						className={cn(
							"h-[34px] rounded-full px-3.5 text-[14px] font-semibold transition-colors duration-200",
							on ? "bg-lime text-on-lime" : "text-ink-2",
						)}
					>
						{o.label}
					</button>
				);
			})}
		</div>
	);
}

// MARK: Amounts

/** Big balance: whole part in ink, cents a step lighter, like a bank app. */
export function AmountView({
	value,
	size = 44,
	showSign,
	className,
	color,
}: {
	value: number;
	size?: number;
	showSign?: boolean;
	className?: string;
	color?: string;
}) {
	const { whole, cents } = Money.parts(value);
	return (
		<span
			className={cn(
				"num inline-flex items-baseline whitespace-nowrap font-semibold",
				className,
			)}
			style={{ fontSize: size, letterSpacing: -size * 0.025, color }}
		>
			{value < 0 ? "−" : showSign && value > 0 ? "+" : ""}
			<span
				className="opacity-55"
				style={{ fontSize: size * 0.62, marginRight: size * 0.08 }}
			>
				€
			</span>
			{whole}
			<span className="opacity-[0.38]">,{cents}</span>
		</span>
	);
}

// MARK: Category avatar

const SYMBOLS: [string[], LucideIcon][] = [
	[["spesa", "grocer", "supermerc", "alimentari", "food"], ShoppingCart],
	[
		[
			"ristor",
			"restaur",
			"pizza",
			"cena",
			"pranzo",
			"dinner",
			"lunch",
			"sushi",
		],
		Utensils,
	],
	[["bar", "caff", "coffee", "colazion", "aperitiv"], Coffee],
	[["benzin", "carbur", "fuel", "gas station", "diesel"], Fuel],
	[
		["auto", "car", "macchin", "moto", "parchegg", "park", "autostrad", "toll"],
		Car,
	],
	[
		["treno", "train", "bus", "metro", "trasport", "transport", "taxi", "uber"],
		TramFront,
	],
	[["viagg", "travel", "vacanz", "holiday", "volo", "flight", "hotel"], Plane],
	[["casa", "home", "affitto", "rent", "mutuo", "mortgage", "condomin"], Home],
	[["bollett", "luce", "energia", "electric", "utilit", "acqua", "water"], Zap],
	[["internet", "telefon", "phone", "mobile", "wifi", "fibra"], Wifi],
	[
		[
			"salute",
			"health",
			"medic",
			"farmac",
			"pharma",
			"doctor",
			"dentist",
			"visita",
		],
		BriefcaseMedical,
	],
	[["sport", "palestra", "gym", "fitness", "piscina", "corsa"], Dumbbell],
	[["abbigl", "vestit", "cloth", "scarpe", "shoes", "moda", "fashion"], Shirt],
	[["shopping", "acquist", "amazon"], ShoppingBag],
	[["regal", "gift", "present"], Gift],
	[
		[
			"svago",
			"divert",
			"entertain",
			"cinema",
			"concert",
			"teatro",
			"giochi",
			"game",
			"hobby",
			"uscit",
		],
		Sparkles,
	],
	[["abbonam", "subscr", "netflix", "spotify", "streaming"], MonitorPlay],
	[["tecnolog", "tech", "elettron", "computer", "software"], Laptop],
	[["animal", "pet", "cane", "gatto", "dog", "cat", "veterin"], PawPrint],
	[
		["bimb", "figli", "kid", "child", "baby", "scuola", "school", "asilo"],
		Baby,
	],
	[
		["istruz", "educa", "corso", "course", "libri", "book", "universit"],
		BookOpen,
	],
	[["tasse", "tax", "imposte", "f24", "multa", "fine"], Landmark],
	[["assicur", "insur"], Shield],
	[["bellezza", "beauty", "parrucch", "barbier", "hair", "cosmet"], Scissors],
	[["stipend", "salar", "paga", "busta", "payroll", "wage"], Briefcase],
	[["bonus", "premio", "rimbors", "refund", "cashback"], Undo2],
	[
		["invest", "azion", "etf", "crypto", "borsa", "dividend", "interess"],
		TrendingUp,
	],
	[["rispar", "saving"], Banknote],
	[["freelance", "consulen", "fattur", "invoice", "lavoro", "work"], Laptop],
	[["vendit", "sale", "sold", "usato"], TagIcon],
	[["casa e", "arred", "furnit", "ikea", "mobili"], Sofa],
	[["manutenz", "riparaz", "repair", "lavori"], Wrench],
	[["donaz", "charity", "benefic"], Heart],
	[["altro", "other", "varie", "misc"], LayoutGrid],
];

function symbolFor(name?: string): LucideIcon | null {
	if (!name) return null;
	const lower = name.toLowerCase();
	const words = lower.split(/[^\p{L}\p{N}]+/u);
	for (const [keys, icon] of SYMBOLS)
		for (const key of keys)
			if (key.length <= 3 ? words.includes(key) : lower.includes(key))
				return icon;
	return null;
}

function initials(name: string) {
	if (!name) return "?";
	const parts = name.split(" ").filter(Boolean).slice(0, 2);
	return parts.length === 2
		? parts
				.map((p) => p[0])
				.join("")
				.toUpperCase()
		: name.slice(0, 2).toUpperCase();
}

export const categoryColor = (c?: Category | null) =>
	colorOf(c?.color) ?? "#6C7069";

export function CategoryAvatar({
	category,
	size = 46,
	className,
}: {
	category?: Category | null;
	size?: number;
	className?: string;
}) {
	const color = categoryColor(category);
	const emoji = categoryEmoji(category);
	const Icon = emoji ? null : symbolFor(category?.name);
	return (
		<span
			className={cn(
				"grid shrink-0 place-items-center rounded-full font-bold",
				className,
			)}
			style={{
				width: size,
				height: size,
				background: tint(color, 0.14),
				color,
			}}
			aria-hidden
		>
			{emoji ? (
				<span style={{ fontSize: size * 0.46, lineHeight: 1 }}>{emoji}</span>
			) : Icon ? (
				<Icon
					style={{ width: size * 0.42, height: size * 0.42 }}
					strokeWidth={2.2}
				/>
			) : (
				<span style={{ fontSize: size * 0.34 }}>
					{initials(CategoryName.title(category?.name))}
				</span>
			)}
		</span>
	);
}

// MARK: Sections

export function SectionHeader({
	title,
	action,
	onAction,
}: {
	title: ReactNode;
	action?: string;
	onAction?: () => void;
}) {
	return (
		<div className="flex items-center justify-between">
			<h2 className="text-[20px] font-semibold text-ink">{title}</h2>
			{action && onAction && (
				<button
					type="button"
					onClick={onAction}
					className="flex items-center gap-0.5 text-[15px] font-medium text-ink-2"
				>
					{action}
					<ChevronRight className="h-3.5 w-3.5" strokeWidth={2.5} />
				</button>
			)}
		</div>
	);
}

export function DayHeader({ date, total }: { date: Date; total?: number }) {
	return (
		<div className="flex items-center justify-between pb-1 pt-3.5 text-[12px] font-semibold uppercase tracking-[0.05em] text-ink-3">
			<span>{Dates.sectionTitle(date)}</span>
			{total !== undefined && (
				<span className="num">{Money.format(total, true)}</span>
			)}
		</div>
	);
}

export function EmptyState({
	icon: Icon,
	title,
	message,
	className,
}: {
	icon: LucideIcon;
	title: string;
	message: string;
	className?: string;
}) {
	return (
		<div
			className={cn(
				"flex flex-col items-center gap-2 px-6 py-10 text-center",
				className,
			)}
		>
			<span className="mb-1 grid h-14 w-14 place-items-center rounded-full bg-well text-ink-2">
				<Icon className="h-6 w-6" strokeWidth={2} />
			</span>
			<p className="text-[17px] font-semibold text-ink">{title}</p>
			<p className="max-w-[280px] text-[14px] text-ink-2">{message}</p>
		</div>
	);
}

// MARK: Transaction row

export function TransactionRow({
	transaction: t,
	showDate,
	onClick,
}: {
	transaction: Transaction;
	showDate?: boolean;
	onClick?: () => void;
}) {
	const category = useCategoryStore((s) =>
		s.categories.find((c) => c.id === t.category),
	);
	const tag = useTagStore((s) => s.tags.find((x) => x.id === t.tag));
	const title = categoryTitle(category);
	const isOnline = useSyncStore((s) => s.isOnline);
	const me = useUserStore((s) => s.user?.uid);
	/** Named only when it isn't the person looking. */
	const payer = useHousehold((s) =>
		t.paidBy && t.paidBy !== me
			? s.members.find((m) => m.uid === t.paidBy)?.name
			: undefined,
	);
	return (
		<button
			type="button"
			onClick={onClick}
			className="flex w-full items-center gap-3.5 py-[9px] text-left transition-opacity active:opacity-70"
		>
			<CategoryAvatar category={category} />
			<span className="min-w-0 flex-1">
				<span className="block truncate text-[16px] font-semibold text-ink">
					{t.description || title || "Transaction"}
				</span>
				<span className="flex items-center gap-1 truncate text-[13px] font-medium text-ink-2">
					<span className="truncate">
						{showDate ? Dates.short(Dates.parse(t.date)) : title || "—"}
					</span>
					{tag && (
						<>
							<span>·</span>
							<span className="truncate">{tag.name}</span>
						</>
					)}
					{payer && (
						<>
							<span>·</span>
							<span className="truncate">{payer}</span>
						</>
					)}
					{t.recurringId && (
						<Repeat className="h-3 w-3 shrink-0" strokeWidth={2.6} />
					)}
					{t.splitId && (
						<Split
							className="h-3 w-3 shrink-0"
							strokeWidth={2.6}
							aria-label="Part of a split payment"
						/>
					)}
				</span>
			</span>
			<span className="flex shrink-0 flex-col items-end gap-0.5">
				<span
					className={cn(
						"num text-[16px] font-semibold",
						t.type === "earning" ? "text-income" : "text-ink",
					)}
				>
					{Money.format(signed(t), true)}
				</span>
				{t.pending ? (
					<span className="text-[12px] font-medium text-ink-3">
						{isOnline ? "Saving…" : "Waiting to sync"}
					</span>
				) : showDate || t.type === "earning" ? (
					<span className="max-w-[120px] truncate text-[13px] font-medium text-ink-3">
						{t.type === "earning" ? "Income" : title}
					</span>
				) : null}
			</span>
		</button>
	);
}

/** Wraps a list of rows in a white card with inset separators. */
export function RowGroup({
	children,
	className,
}: {
	children: ReactNode;
	className?: string;
}) {
	return (
		<div
			className={cn(
				"divide-y divide-line rounded-card bg-surface px-4 [&>*]:border-line",
				className,
			)}
		>
			{children}
		</div>
	);
}
