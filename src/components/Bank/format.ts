import { Dates, Money } from "../../ui/format";

/** The fields every bank row shares (month view and inbox). */
interface MovementLike {
	type: "expense" | "earning";
	amount: number;
	currency: string;
	counterparty: string | null;
	description: string;
}

/** Who the money went to or came from; the bank's text when there's no counterparty. */
export const payee = (m: MovementLike) =>
	(m.counterparty?.trim() ? m.counterparty : m.description) || "Movement";

export const signedAmount = (m: MovementLike) =>
	m.type === "expense" ? -m.amount : m.amount;

export const isEuro = (m: MovementLike) => m.currency === "EUR";

const plain = new Intl.NumberFormat("de-DE", {
	minimumFractionDigits: 2,
	maximumFractionDigits: 2,
});

/** "+€ 12,00", or "−12,00" when booked in another currency (shown beside it). */
export const amountText = (m: MovementLike) =>
	isEuro(m)
		? Money.format(signedAmount(m), true)
		: `${m.type === "expense" ? "−" : "+"}${plain.format(m.amount)}`;

export const plainAmount = (n: number) => plain.format(n);

/** "14 Dec" */
export const dayShort = (iso: string) => Dates.short(Dates.parse(iso));

/** "14 December 2026" */
export const dayLong = (iso: string) =>
	Dates.parse(iso).toLocaleDateString("en-GB", {
		day: "numeric",
		month: "long",
		year: "numeric",
	});

/** "14 Dec 2026" */
export const dayMedium = (iso: string) =>
	Dates.parse(iso).toLocaleDateString("en-GB", {
		day: "numeric",
		month: "short",
		year: "numeric",
	});
