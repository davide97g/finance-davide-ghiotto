import { describe, expect, test } from "bun:test";
import { duePeriods, nextPeriod } from "./periods";

describe("nextPeriod", () => {
	test("rolls the year over", () => {
		expect(nextPeriod("2026-12")).toBe("2027-01");
		expect(nextPeriod("2026-03")).toBe("2026-04");
	});
});

describe("duePeriods", () => {
	const now = { year: 2026, month: 3, day: 15 };

	test("backfills missed months and includes today's when its day has come", () => {
		const due = duePeriods({ dayOfMonth: 10, lastPeriod: "2025-12" }, now);
		expect(due.map((d) => d.date)).toEqual([
			"2026-01-10",
			"2026-02-10",
			"2026-03-10",
		]);
		expect(due[1].month).toBe("February");
	});

	test("waits for this month's day", () => {
		const due = duePeriods({ dayOfMonth: 20, lastPeriod: "2026-02" }, now);
		expect(due).toEqual([]);
	});

	test("clamps to the month length", () => {
		const due = duePeriods({ dayOfMonth: 31, lastPeriod: "2026-01" }, now);
		expect(due.map((d) => d.date)).toEqual(["2026-02-28"]);
	});

	test("nothing when already generated", () => {
		expect(duePeriods({ dayOfMonth: 1, lastPeriod: "2026-03" }, now)).toEqual(
			[],
		);
	});
});
