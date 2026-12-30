import { expect, test } from "bun:test";
import { localClock, weekDigest, weekdayOf } from "./digest";

const row = (date: string, amount: number, name = "x") => ({
	date,
	amount,
	categoryId: name,
	name,
});

test("last week against the weeks before it", () => {
	const d = weekDigest(
		[
			row("2026-12-07", 100),
			row("2026-12-14", 60),
			row("2026-12-21", 90, "a"),
			row("2026-12-27", 30, "b"),
			row("2026-12-28", 999),
		],
		"2026-12-28",
	);
	expect(d).toEqual({ spent: 120, usual: 80, top: { name: "a", total: 90 } });
});
test("nothing spent, no digest", () => {
	expect(weekDigest([row("2026-12-01", 5)], "2026-12-28")).toBeNull();
});
test("the household's clock, not UTC", () => {
	expect(localClock(new Date("2026-12-27T23:30:00Z"))).toEqual({
		date: "2026-12-28",
		hour: 0,
	});
	expect(weekdayOf("2026-12-28")).toBe(1);
});
