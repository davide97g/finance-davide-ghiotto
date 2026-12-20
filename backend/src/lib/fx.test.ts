import { afterEach, describe, expect, test } from "bun:test";
import {
	ecbRate,
	eurAmount,
	lookup,
	originalAmount,
	parseEcb,
	resetFxCache,
} from "./fx";

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
	<Cube>
		<Cube time="2026-12-18">
			<Cube currency="USD" rate="1.0500"/>
			<Cube currency="GBP" rate="0.8300"/>
		</Cube>
		<Cube time="2026-12-17">
			<Cube currency="USD" rate="1.0400"/>
		</Cube>
	</Cube>
</gesmes:Envelope>`;

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
	resetFxCache();
});

describe("ECB rates", () => {
	test("parses days newest first", () => {
		const table = parseEcb(xml);
		expect(table.days).toEqual(["2026-12-18", "2026-12-17"]);
		expect(table.rates.get("2026-12-18")?.GBP).toBe(0.83);
	});

	test("a weekend uses the Friday rate; older than the table says so", () => {
		const table = parseEcb(xml);
		expect(lookup(table, "USD", "2026-12-20")).toEqual({ rate: 1.05 });
		expect(lookup(table, "USD", "2026-12-17")).toEqual({ rate: 1.04 });
		expect(lookup(table, "USD", "2026-12-01")).toEqual({ older: true });
		expect(lookup(table, "CHF", "2026-12-18")).toBeNull();
	});

	test("converts through the downloaded table, once", async () => {
		let calls = 0;
		globalThis.fetch = (async () => {
			calls++;
			return new Response(xml);
		}) as unknown as typeof fetch;
		expect(await ecbRate("USD", "2026-12-17")).toBe(1.04);
		expect(
			await eurAmount({
				amount: "10.40",
				currency: "USD",
				date: "2026-12-17",
				raw: {},
			}),
		).toBe("10.00");
		expect(calls).toBe(1);
	});

	test("an unreachable ECB leaves the amount unknown", async () => {
		globalThis.fetch = (async () => {
			throw new Error("offline");
		}) as unknown as typeof fetch;
		expect(
			await eurAmount({
				amount: "5",
				currency: "USD",
				date: "2026-12-17",
				raw: {},
			}),
		).toBeNull();
	});
});

describe("bank amounts", () => {
	const cardAbroad = {
		exchange_rate: { instructed_amount: { currency: "USD", amount: "12.00" } },
	};

	test("EUR movements stay as they are", async () => {
		expect(
			await eurAmount({
				amount: "4.5",
				currency: "EUR",
				date: "2026-12-17",
				raw: {},
			}),
		).toBe("4.50");
	});

	test("the bank's own euro figure wins over the ECB", async () => {
		globalThis.fetch = (async () => {
			throw new Error("must not be called");
		}) as unknown as typeof fetch;
		const raw = {
			exchange_rate: {
				instructed_amount: { currency: "EUR", amount: "-11.20" },
			},
		};
		expect(
			await eurAmount({
				amount: "12",
				currency: "USD",
				date: "2026-12-17",
				raw,
			}),
		).toBe("11.20");
	});

	test("original amount: foreign account, or a card payment abroad", () => {
		expect(originalAmount({ amount: "12", currency: "USD", raw: {} })).toEqual({
			amount: 12,
			currency: "USD",
		});
		expect(
			originalAmount({ amount: "11.10", currency: "EUR", raw: cardAbroad }),
		).toEqual({
			amount: 12,
			currency: "USD",
		});
		expect(
			originalAmount({ amount: "11.10", currency: "EUR", raw: {} }),
		).toBeNull();
	});
});
