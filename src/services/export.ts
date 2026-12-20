import type { Category } from "../models/category";
import type { Tag } from "../models/tag";
import type { Transaction } from "../models/transaction";
import { CategoryName, type MonthKey } from "../ui/format";

/**
 * Transactions as a spreadsheet file, same format as the iOS export
 * (`ios/Finance/Core/CSV.swift`). RFC 4180: comma separated, CRLF line ends,
 * fields quoted when they hold a comma, quote or line break. Amounts are
 * signed with a dot decimal (`-12.50`), which every spreadsheet parses
 * whatever its locale; the UTF-8 BOM makes Excel read accents and emoji.
 */
export const CSV_HEADER = [
	"date",
	"description",
	"category",
	"type",
	"amount",
	"tag",
	"recurring",
];
const BOM = "\uFEFF";

/** `-12.5` → `-12.50`; never a thousands separator or a comma decimal. */
export const csvAmount = (value: number) => {
	// Halves away from zero, like Swift's `rounded()` in the iOS export.
	const cents = Math.sign(value) * Math.round(Math.abs(value) * 100);
	return (cents === 0 ? 0 : cents / 100).toFixed(2);
};

/**
 * Free text (descriptions come from banks too): a leading `= + - @` would run
 * as a formula in Excel, so it gets an apostrophe (OWASP CSV injection).
 */
const neutralize = (value: string) =>
	/^[=+\-@\t\r]/.test(value) ? `'${value}` : value;

const quote = (field: string) =>
	/[",\r\n]/.test(field) ? `"${field.replace(/"/g, '""')}"` : field;

/** Oldest first, the order a spreadsheet reads best. */
export function buildTransactionsCsv(
	transactions: Transaction[],
	categories: Pick<Category, "id" | "name">[],
	tags: Pick<Tag, "id" | "name">[],
) {
	const categoryName = new Map(categories.map((c) => [c.id, c.name]));
	const tagName = new Map(tags.map((t) => [t.id, t.name]));
	const sorted = [...transactions].sort((a, b) =>
		a.date !== b.date
			? a.date.localeCompare(b.date)
			: (a.createdAt ?? 0) - (b.createdAt ?? 0),
	);
	const lines = [CSV_HEADER.join(",")];
	for (const t of sorted) {
		const category = categoryName.get(t.category);
		lines.push(
			[
				t.date.slice(0, 10),
				neutralize(t.description),
				neutralize(category ? CategoryName.title(category) : ""),
				t.type === "expense" ? "expense" : "income",
				csvAmount(t.type === "expense" ? -t.amount : t.amount),
				neutralize((t.tag && tagName.get(t.tag)) || ""),
				t.recurringId ? "yes" : "no",
			]
				.map(quote)
				.join(","),
		);
	}
	return `${BOM}${lines.join("\r\n")}\r\n`;
}

export const csvFileName = {
	month: (m: MonthKey) =>
		`finance-${m.year}-${String(m.month).padStart(2, "0")}.csv`,
	year: (year: number) => `finance-${year}.csv`,
};

/**
 * Phones get the share sheet (Files, Mail, Drive…), like the iOS app; desktop
 * browsers download the file.
 */
export async function shareOrDownloadCsv(filename: string, content: string) {
	const file = new File([content], filename, { type: "text/csv" });
	const touch = window.matchMedia?.("(pointer: coarse)").matches;
	if (touch && navigator.canShare?.({ files: [file] })) {
		try {
			await navigator.share({ files: [file], title: filename });
			return;
		} catch (error) {
			// Closing the sheet is not an error; anything else falls back.
			if ((error as DOMException)?.name === "AbortError") return;
		}
	}
	const url = URL.createObjectURL(file);
	const link = document.createElement("a");
	link.href = url;
	link.download = filename;
	document.body.appendChild(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
