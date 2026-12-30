/**
 * One payment over several categories: the first part takes whatever the
 * others leave, so the parts always add up to the total, to the cent.
 */
export interface SplitPart {
	category: string;
	amount: number;
}

const cents = (value: number) => Math.round(value * 100);

export const splitParts = (
	total: number,
	others: SplitPart[],
	first: string,
) => {
	const rest = others.reduce((sum, part) => sum + cents(part.amount), 0);
	return [
		{ category: first, amount: (cents(total) - rest) / 100 },
		...others.map((p) => ({ ...p, amount: cents(p.amount) / 100 })),
	];
};

export const splitValid = (parts: SplitPart[]) =>
	parts.length >= 2 && parts.every((p) => cents(p.amount) > 0);
