import { expect, test } from "bun:test";
import { alphabetical } from "./search";

test("groceries read A to Z, whatever the case, accents or numbers", () => {
	const items = ["zucchine", "Pile 10", "Èclair", "Uova", "pile 2", " Burro"];
	expect(
		alphabetical(items.map((label) => ({ id: label, label }))).map((i) =>
			i.label.trim(),
		),
	).toEqual(["Burro", "Èclair", "pile 2", "Pile 10", "Uova", "zucchine"]);
});
