import { Dates, Money } from "../../ui/format";

/** The fields every bank row shares (month view and inbox). */
interface MovementLike {
	type: "expense" | "earning";
	amount: number;
	currency: string;
	amountEur?: number | null;
	original?: { amount: number; currency: string } | null;
	counterparty: string | null;
	description: string;
}

/** Who the money went to or came from; the bank's text when there's no counterparty. */
export const payee = (m: MovementLike) =>
	(m.counterparty?.trim() ? m.counterparty : m.description) || "Movement";

/** The bank's text, when it says more than the title already does. */
export const memo = (m: MovementLike) => {
	const text = m.description.trim();
	return text && text.toLowerCase() !== payee(m).trim().toLowerCase()
		? text
		: null;
};

export const isEuro = (m: MovementLike) => m.currency === "EUR";

/** Euros for totals and display; null while a foreign rate is unknown. */
export const eur = (m: MovementLike) =>
	m.amountEur ?? (isEuro(m) ? m.amount : null);

/** Euro amount with sign; the bank's own figure when no rate is known yet. */
export const signedAmount = (m: MovementLike) => {
	const value = eur(m) ?? m.amount;
	return m.type === "expense" ? -value : value;
};

/** "$12.00", "£8.00", "CHF 10.00" */
export const foreignMoney = (amount: number, currency: string) => {
	try {
		return new Intl.NumberFormat("en-US", {
			style: "currency",
			currency,
		}).format(amount);
	} catch {
		return `${amount.toFixed(2)} ${currency}`;
	}
};

/** Secondary text under the euro amount: what was paid abroad. */
export const foreignText = (m: MovementLike) => {
	if (eur(m) === null) return m.currency;
	return m.original
		? foreignMoney(m.original.amount, m.original.currency)
		: null;
};

const plain = new Intl.NumberFormat("de-DE", {
	minimumFractionDigits: 2,
	maximumFractionDigits: 2,
});

/** "+€ 12,00", or "−12,00" in the account currency while no rate is known. */
export const amountText = (m: MovementLike) =>
	eur(m) !== null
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
