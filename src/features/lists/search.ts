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

const collator = new Intl.Collator("it", {
	numeric: true,
	sensitivity: "base",
});

/** A to Z: case and accents don't count, and "Pile 2" comes before "Pile 10". */
export const alphabetical = <T extends { id: string; label: string }>(
	items: T[],
): T[] =>
	[...items].sort(
		(a, b) =>
			collator.compare(a.label.trim(), b.label.trim()) ||
			(a.id < b.id ? -1 : 1),
	);
