/**
 * The rules for handling inbox movements without a tap, free of the database
 * so they can be tested. Anything uncertain stays for a person.
 */
export interface AutoMovement {
	id: string;
	accountId: string;
	date: string;
	type: "expense" | "earning";
	/** Euro cents; null while a foreign rate is unknown. */
	cents: number | null;
	/** Payee, description and the bank's payload, for evidence. */
	text: string;
}

export interface AutoRule {
	id: string;
	pattern: string;
	type: "expense" | "earning";
}

const TRANSFER_DAYS = 3;
const fold = (text: string) =>
	text
		.normalize("NFD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/\s+/g, " ")
		.trim();
const compact = (text: string) => text.toLowerCase().replace(/\s+/g, "");
const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/**
 * Money that left one own account and reached another: same amount, opposite
 * direction, within three days, exactly one candidate on each side, and one
 * of the two sides names the other account's IBAN or an owner. Equal amounts
 * alone are a coincidence, not a transfer.
 */
export const pairTransfers = (
	movements: AutoMovement[],
	accounts: { id: string; iban: string | null }[],
	owners: string[],
): [string, string][] => {
	const ibans = new Map(
		accounts.map((a) => [a.id, a.iban ? compact(a.iban) : null]),
	);
	const names = owners
		.map((name) => fold(name).split(" ").filter(Boolean))
		// A first name alone is too common to prove anything.
		.filter((parts) => parts.length >= 2);
	const namesOwner = (text: string) => {
		const words = new Set(fold(text).split(/[^\p{L}]+/u));
		return names.some((parts) => parts.every((part) => words.has(part)));
	};
	const mentions = (text: string, accountId: string) => {
		const iban = ibans.get(accountId);
		return !!iban && iban.length >= 10 && compact(text).includes(iban);
	};
	const fits = (a: AutoMovement, b: AutoMovement) =>
		a.accountId !== b.accountId &&
		a.type !== b.type &&
		a.cents !== null &&
		a.cents === b.cents &&
		Math.abs(day(a.date) - day(b.date)) <= TRANSFER_DAYS;

	const pairs: [string, string][] = [];
	for (const out of movements) {
		if (out.type !== "expense") continue;
		const matches = movements.filter((m) => fits(out, m));
		if (matches.length !== 1) continue;
		const [into] = matches;
		if (movements.filter((m) => fits(into, m)).length !== 1) continue;
		if (
			mentions(out.text, into.accountId) ||
			mentions(into.text, out.accountId) ||
			(namesOwner(out.text) && namesOwner(into.text))
		)
			pairs.push([out.id, into.id]);
	}
	return pairs;
};

/** The longest matching pattern wins: "amazon prime" before "amazon". */
export const ruleFor = <R extends AutoRule>(
	movement: { type: string; counterparty: string | null; description: string },
	rules: R[],
): R | null => {
	const text = fold(`${movement.counterparty ?? ""} ${movement.description}`);
	return (
		rules
			.filter(
				(r) =>
					r.type === movement.type &&
					fold(r.pattern).length > 0 &&
					text.includes(fold(r.pattern)),
			)
			.sort((a, b) => b.pattern.length - a.pattern.length)[0] ?? null
	);
};
