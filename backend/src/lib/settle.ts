/**
 * Who owes whom when the household splits expenses evenly. Free of the
 * database so it can be tested. Amounts in euros.
 */
export interface Transfer {
	from: string;
	to: string;
	amount: number;
}

export const settle = (paid: Map<string, number>): Transfer[] => {
	if (paid.size < 2) return [];
	const share = [...paid.values()].reduce((a, b) => a + b, 0) / paid.size;
	const open = [...paid].map(([uid, amount]) => ({
		uid,
		cents: Math.round((amount - share) * 100),
	}));
	const owed = open
		.filter((p) => p.cents > 0)
		.sort((a, b) => b.cents - a.cents);
	const owing = open
		.filter((p) => p.cents < 0)
		.sort((a, b) => a.cents - b.cents);
	const transfers: Transfer[] = [];
	for (const debtor of owing)
		for (const creditor of owed) {
			const cents = Math.min(-debtor.cents, creditor.cents);
			if (cents <= 0) continue;
			transfers.push({
				from: debtor.uid,
				to: creditor.uid,
				amount: cents / 100,
			});
			debtor.cents += cents;
			creditor.cents -= cents;
		}
	return transfers;
};
