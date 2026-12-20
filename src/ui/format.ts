import type { Category } from "../models/category";
import type { Transaction } from "../models/transaction";

/**
 * Formatting shared by every screen, ported from the iOS app
 * (`ios/Finance/Design/Theme.swift`, `Core/Models.swift`) so both clients
 * print the same thing: German grouping ("€ 3.140,30"), because Italian
 * does not group four-digit amounts.
 */

const two = new Intl.NumberFormat("de-DE", {
	minimumFractionDigits: 2,
	maximumFractionDigits: 2,
});
const whole = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 0 });
const THIN = "\u2009";

export const Money = {
	/** "€ 1.234,56", "−€ 12,00"; `sign` adds "+" to positives. */
	format(value: number, sign = false) {
		const prefix = value < 0 ? "−" : sign && value > 0 ? "+" : "";
		return `${prefix}€${THIN}${two.format(Math.abs(value))}`;
	},
	/** "€ 1.235" */
	compact(value: number) {
		const prefix = value < 0 ? "−" : "";
		return `${prefix}€${THIN}${whole.format(Math.round(Math.abs(value)))}`;
	},
	parts(value: number) {
		const [w, c] = two.format(Math.abs(value)).split(",");
		return { whole: w ?? "0", cents: c ?? "00" };
	},
	percent(value: number) {
		return `${Math.round(value * 100)}%`;
	},
	/** "+2,35%" from a fraction; `digits` decimals. */
	signedPercent(value: number, digits = 2) {
		const f = new Intl.NumberFormat("de-DE", {
			minimumFractionDigits: digits,
			maximumFractionDigits: digits,
		});
		const text = f.format(Math.abs(value * 100));
		const zero = Number(text.replace(/\./g, "").replace(",", ".")) === 0;
		return `${zero ? "" : value < 0 ? "−" : "+"}${text}%`;
	},
	/** "€313k", "€1,2M", "€850": for chart axes and projections. */
	short(value: number) {
		const prefix = value < 0 ? "−" : "";
		const abs = Math.abs(value);
		const one = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });
		if (abs >= 1_000_000) return `${prefix}€${one.format(abs / 1_000_000)}M`;
		if (abs >= 10_000) return `${prefix}€${whole.format(abs / 1000)}k`;
		if (abs >= 1000) return `${prefix}€${one.format(abs / 1000)}k`;
		return `${prefix}€${whole.format(abs)}`;
	},
};

export const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];

/** A calendar month; `month` is 1…12. */
export interface MonthKey {
	year: number;
	month: number;
}

export const Month = {
	current(): MonthKey {
		const d = new Date();
		return { year: d.getFullYear(), month: d.getMonth() + 1 };
	},
	of(date: Date): MonthKey {
		return { year: date.getFullYear(), month: date.getMonth() + 1 };
	},
	name: (m: MonthKey) => MONTHS[m.month - 1],
	short: (m: MonthKey) => MONTHS[m.month - 1].slice(0, 3),
	title: (m: MonthKey) => `${MONTHS[m.month - 1]} ${m.year}`,
	id: (m: MonthKey) => `${m.year}-${String(m.month).padStart(2, "0")}`,
	previous: (m: MonthKey): MonthKey =>
		m.month === 1
			? { year: m.year - 1, month: 12 }
			: { year: m.year, month: m.month - 1 },
	next: (m: MonthKey): MonthKey =>
		m.month === 12
			? { year: m.year + 1, month: 1 }
			: { year: m.year, month: m.month + 1 },
	equals: (a: MonthKey, b: MonthKey) =>
		a.year === b.year && a.month === b.month,
	isCurrent: (m: MonthKey) => Month.equals(m, Month.current()),
	compare: (a: MonthKey, b: MonthKey) => a.year - b.year || a.month - b.month,
	firstDay: (m: MonthKey) => new Date(m.year, m.month - 1, 1),
	days: (m: MonthKey) => new Date(m.year, m.month, 0).getDate(),
	/** Does a transaction fall in this month? (rows store English month names.) */
	contains: (m: MonthKey, t: Transaction) =>
		t.year === String(m.year) && t.month === MONTHS[m.month - 1],
};

export const Dates = {
	/** "2026-12-19" in local time. */
	iso(date: Date) {
		const y = date.getFullYear();
		const m = String(date.getMonth() + 1).padStart(2, "0");
		const d = String(date.getDate()).padStart(2, "0");
		return `${y}-${m}-${d}`;
	},
	parse(iso: string) {
		const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
		return new Date(y, (m ?? 1) - 1, d ?? 1);
	},
	/** "Today", "Yesterday", "Monday 14 December" */
	sectionTitle(date: Date) {
		const today = new Date();
		const startOf = (d: Date) =>
			new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
		const diff = Math.round((startOf(today) - startOf(date)) / 86_400_000);
		if (diff === 0) return "Today";
		if (diff === 1) return "Yesterday";
		return date.toLocaleDateString("en-GB", {
			weekday: "long",
			day: "numeric",
			month: "long",
			...(date.getFullYear() !== today.getFullYear()
				? { year: "numeric" }
				: {}),
		});
	},
	short(date: Date) {
		return date.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
	},
};

// MARK: Categories

const isEmoji = (ch: string) =>
	/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(ch);

/**
 * Category names carry their emoji ("travel ✈️"): the emoji is the avatar,
 * the words are the title, capitalized.
 */
export const CategoryName = {
	emoji(name?: string | null): string | null {
		if (!name) return null;
		const glyphs = [...new Intl.Segmenter().segment(name)].map(
			(s) => s.segment,
		);
		const found = glyphs.filter((g) => isEmoji(g));
		return found.length ? found[0] : null;
	},
	title(name?: string | null): string {
		if (!name) return "";
		const glyphs = [...new Intl.Segmenter().segment(name)].map(
			(s) => s.segment,
		);
		const text = glyphs
			.filter((g) => !isEmoji(g) && g !== "\uFE0F" && g !== "\u200D")
			.join("")
			.replace(/\s+/g, " ")
			.trim();
		return text ? text[0].toUpperCase() + text.slice(1) : name.trim();
	},
};

export const categoryEmoji = (c?: Category | null) =>
	CategoryName.emoji(c?.name);
export const categoryTitle = (c?: Category | null) =>
	c ? CategoryName.title(c.name) : "";

/** Antd preset names the old color picker stored, plus hex. */
const PRESETS: Record<string, string> = {
	magenta: "#C41D7F",
	red: "#CF1322",
	volcano: "#D4380D",
	orange: "#D46B08",
	gold: "#D48806",
	lime: "#7CB305",
	green: "#389E0D",
	cyan: "#08979C",
	blue: "#0958D9",
	geekblue: "#1D39C4",
	purple: "#531DAB",
	pink: "#C41D7F",
	yellow: "#D4B106",
	grey: "#595959",
	gray: "#595959",
	black: "#1F1F1F",
};

export const colorOf = (value?: string | null): string | null => {
	if (!value) return null;
	if (value.startsWith("#")) return value;
	return PRESETS[value.toLowerCase()] ?? null;
};

/** `#rrggbb` + alpha → `rgba(…)` for tinted backgrounds. */
export const tint = (hex: string, alpha: number) => {
	const v = hex.replace("#", "");
	const n = Number.parseInt(
		v.length === 3
			? v
					.split("")
					.map((c) => c + c)
					.join("")
			: v,
		16,
	);
	return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
};

export const signed = (t: Transaction) =>
	t.type === "expense" ? -t.amount : t.amount;

/** Newest first: date, then createdAt, then id. */
export const newestFirst = (a: Transaction, b: Transaction) =>
	a.date !== b.date
		? b.date.localeCompare(a.date)
		: (b.createdAt ?? 0) - (a.createdAt ?? 0) || b.id.localeCompare(a.id);
