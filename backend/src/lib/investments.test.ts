import { describe, expect, test } from "bun:test";
import { mixStats, project, valuate } from "./investments";
import { normalizeCurrency, quoteFromChart } from "./prices";

describe("valuate", () => {
	test("value, cost, gain and the day's change", () => {
		const v = valuate({
			quantity: 200,
			avgPrice: 72.1434,
			priceEur: 129.349,
			previousEur: 128.349,
		});
		expect(v.value).toBe(25869.8);
		expect(v.cost).toBe(14428.68);
		expect(v.gain).toBe(11441.12);
		expect(v.gainPct).toBeCloseTo(0.7929, 4);
		expect(v.day).toBe(200);
	});

	test("unknown price or cost stays null", () => {
		const v = valuate({
			quantity: 1,
			avgPrice: null,
			priceEur: null,
			previousEur: null,
		});
		expect(v).toEqual({
			value: null,
			cost: null,
			gain: null,
			gainPct: null,
			day: null,
		});
	});
});

describe("prices", () => {
	test("pence become pounds", () => {
		expect(normalizeCurrency(10812, "GBp")).toEqual({
			value: 108.12,
			currency: "GBP",
		});
		expect(normalizeCurrency(5, "eur")).toEqual({ value: 5, currency: "EUR" });
	});

	test("previous close is the last session before the price's day", () => {
		const day = (d: number) => Date.UTC(2026, 11, d, 8) / 1000;
		const q = quoteFromChart({
			meta: {
				symbol: "X.DE",
				currency: "EUR",
				regularMarketPrice: 11,
				regularMarketTime: day(18) + 30000,
			},
			timestamp: [day(15), day(16), day(17), day(18)],
			// The running session's close is often missing.
			indicators: { quote: [{ close: [9, 9.5, 10, null] }] },
		});
		expect(q?.price).toBe(11);
		expect(q?.previous).toBe(10);
		const closed = quoteFromChart({
			meta: {
				symbol: "X.DE",
				currency: "EUR",
				regularMarketPrice: 11,
				regularMarketTime: day(18) + 30000,
			},
			timestamp: [day(16), day(17), day(18)],
			indicators: { quote: [{ close: [9.5, 10, 11] }] },
		});
		expect(closed?.previous).toBe(10);
	});
});

const series = (start: string, values: number[]) =>
	values.map((close, i) => {
		const [y, m] = start.split("-").map(Number);
		const index = y * 12 + m - 1 + i;
		return {
			month: `${Math.floor(index / 12)}-${`${(index % 12) + 1}`.padStart(2, "0")}`,
			close,
		};
	});

describe("mixStats", () => {
	test("steady 1% a month: ~12.7% a year, no volatility", () => {
		const closes = series(
			"2020-01",
			Array.from({ length: 25 }, (_, i) => 100 * 1.01 ** i),
		);
		const s = mixStats([{ weight: 1, closes }]);
		expect(s?.pastReturn).toBeCloseTo(1.01 ** 12 - 1, 6);
		expect(s?.volatility).toBeCloseTo(0, 6);
		expect(s?.months).toBe(24);
	});

	test("uses only months every position has, and needs a year", () => {
		const long = series(
			"2018-01",
			Array.from({ length: 60 }, () => 100),
		);
		const short = series(
			"2022-06",
			Array.from({ length: 10 }, () => 100),
		);
		expect(
			mixStats([
				{ weight: 1, closes: long },
				{ weight: 1, closes: short },
			]),
		).toBeNull();
	});
});

describe("project", () => {
	test("no volatility compounds exactly", () => {
		const { points } = project({
			start: 1000,
			monthly: 100,
			rate: 0.06,
			volatility: 0,
			months: 12,
		});
		const g = 1.06 ** (1 / 12);
		let v = 1000;
		for (let i = 0; i < 12; i++) v = v * g + 100;
		expect(points).toHaveLength(13);
		expect(points[12].p50).toBeCloseTo(v, 1);
		expect(points[12].p10).toBeCloseTo(v, 1);
		expect(points[12].contributed).toBe(2200);
	});

	test("bands are ordered and widen; same seed, same answer", () => {
		const input = {
			start: 40000,
			monthly: 500,
			rate: 0.06,
			volatility: 0.16,
			months: 240,
		};
		const a = project(input);
		const b = project(input);
		const end = a.points[a.points.length - 1];
		expect(end.p10).toBeLessThan(end.p25);
		expect(end.p25).toBeLessThan(end.p50);
		expect(end.p50).toBeLessThan(end.p75);
		expect(end.p75).toBeLessThan(end.p90);
		expect(end.p90 - end.p10).toBeGreaterThan(
			a.points[12].p90 - a.points[12].p10,
		);
		expect(b.points.at(-1)).toEqual(end);
		// Median of a log-normal sits below the mean: under the no-risk value.
		const flatPoints = project({ ...input, volatility: 0 }).points;
		const flat = flatPoints[flatPoints.length - 1];
		expect(end.p50).toBeLessThan(flat.p50);
	});

	test("reach and inflation", () => {
		const { reach, points } = project({
			start: 1000,
			monthly: 0,
			rate: 0,
			volatility: 0,
			months: 24,
			inflation: 0.02,
		});
		expect(points[24].p50).toBeCloseTo(1000 / 1.02 ** 2, 1);
		expect(reach(1000, 24)).toBe(0);
		expect(reach(900, 24)).toBe(1);
	});
});
