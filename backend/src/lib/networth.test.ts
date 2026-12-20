import { describe, expect, test } from "bun:test";
import {
	addMonths,
	bankSeries,
	firstFullMonth,
	lastMonths,
	ledgerSeries,
	monthEndTotals,
} from "./networth";

describe("months", () => {
	test("addMonths rolls years both ways", () => {
		expect(addMonths("2026-12", 1)).toBe("2027-01");
		expect(addMonths("2026-01", -1)).toBe("2025-12");
		expect(addMonths("2026-05", -17)).toBe("2024-12");
	});

	test("lastMonths ends with the current one", () => {
		expect(lastMonths("2026-02", 3)).toEqual(["2025-12", "2026-01", "2026-02"]);
	});

	test("firstFullMonth skips a partly covered month", () => {
		expect(firstFullMonth("2026-09-22")).toBe("2026-10");
		expect(firstFullMonth("2026-09-01")).toBe("2026-09");
	});
});

describe("monthEndTotals", () => {
	test("adds movements booked after the month's last snapshot", () => {
		const totals = monthEndTotals({
			accounts: ["a", "b"],
			snapshots: [
				{ accountId: "a", date: "2026-10-10", balance: 100 },
				{ accountId: "a", date: "2026-10-28", balance: 200 },
				{ accountId: "b", date: "2026-10-30", balance: 50 },
				// Only one account in November: not a complete month.
				{ accountId: "a", date: "2026-11-05", balance: 300 },
			],
			movements: [
				{ accountId: "a", date: "2026-10-29", signed: -20 },
				{ accountId: "a", date: "2026-10-20", signed: 999 }, // before the snapshot
				{ accountId: "a", date: "2026-11-01", signed: 5 }, // next month
			],
			current: "2026-12",
		});
		expect(totals.get("2026-10")).toBe(230);
		expect(totals.has("2026-11")).toBe(false);
	});
});

describe("bankSeries", () => {
	const months = ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12"];

	test("walks back with bank flows, then the ledger, and stops without data", () => {
		const points = bankSeries({
			months,
			current: 1000,
			monthEnds: new Map(),
			bankFlow: new Map([
				["2026-12", 100],
				["2026-11", -50],
			]),
			bankFrom: "2026-11",
			ledgerFlow: new Map([["2026-10", 200]]),
			ledgerFrom: "2026-10",
		});
		expect(points).toEqual([
			{ month: "2026-09", value: 750, estimated: true },
			{ month: "2026-10", value: 950, estimated: true },
			{ month: "2026-11", value: 900, estimated: true },
			{ month: "2026-12", value: 1000, estimated: false },
		]);
	});

	test("a snapshot month re-anchors the walk", () => {
		const points = bankSeries({
			months,
			current: 1000,
			monthEnds: new Map([["2026-10", 500]]),
			bankFlow: new Map([["2026-10", 40]]),
			bankFrom: "2026-08",
			ledgerFlow: new Map(),
			ledgerFrom: null,
		});
		expect(points.map((p) => [p.value, p.estimated])).toEqual([
			[460, true],
			[460, true],
			[500, false],
			[1000, true],
			[1000, false],
		]);
	});
});

describe("ledgerSeries", () => {
	test("cumulative savings from the first ledger month", () => {
		const points = ledgerSeries(
			["2026-09", "2026-10", "2026-11"],
			new Map([
				["2025-01", 1000],
				["2026-10", 200],
				["2026-11", -50],
			]),
		);
		expect(points.map((p) => p.value)).toEqual([1000, 1200, 1150]);
	});

	test("starts at the first month with data", () => {
		const points = ledgerSeries(
			["2026-09", "2026-10", "2026-11"],
			new Map([["2026-10", 200]]),
		);
		expect(points.map((p) => p.month)).toEqual(["2026-10", "2026-11"]);
	});
});
