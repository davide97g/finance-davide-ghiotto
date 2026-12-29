/** Matching for the lists' search field (`ChecklistSearch` on iOS). */

/** Case, accents and extra spaces don't count: "  CAFFE" finds "Caffè". */
export const normalize = (text: string) =>
	text
		.normalize("NFD")
		.replace(/\p{Diacritic}/gu, "")
		.toLowerCase()
		.replace(/\s+/g, " ")
		.trim();

/** Items whose label contains the query, like SQL's `LIKE '%query%'`. */
export const search = <T extends { label: string }>(
	items: T[],
	query: string,
): T[] => {
	const needle = normalize(query);
	return needle
		? items.filter((i) => normalize(i.label).includes(needle))
		: items;
};

/** The item already carrying this name, one still to buy first. */
export const findSame = <T extends { label: string; checked: boolean }>(
	items: T[],
	label: string,
): T | undefined => {
	const name = normalize(label);
	const same = items.filter((i) => normalize(i.label) === name);
	return same.find((i) => !i.checked) ?? same[0];
};
