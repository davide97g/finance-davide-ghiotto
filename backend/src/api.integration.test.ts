/**
 * The API against a real Postgres, migrations included. Runs only with
 * `TEST_DATABASE_URL` set (CI has a Postgres service); the database is wiped.
 */
import { beforeAll, describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("api", () => {
	let call: (
		method: string,
		path: string,
		body?: unknown,
		as?: string,
	) => Promise<{ status: number; body: any }>;
	let sql: import("postgres").Sql;
	const iso = (daysAgo: number) =>
		new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
	const tx = (extra: Record<string, unknown> = {}) => {
		const date = iso(0);
		return {
			date,
			month: new Date(`${date}T00:00:00Z`).toLocaleString("en-US", {
				month: "long",
				timeZone: "UTC",
			}),
			year: date.slice(0, 4),
			amount: 10,
			description: "x",
			category: "food",
			type: "expense",
			createdAt: Date.now(),
			...extra,
		};
	};
	let n = 0;
	const movement = async (row: Record<string, unknown>) => {
		const m = {
			id: `m${++n}`,
			account_id: "a1",
			external_id: `e${n}`,
			date: iso(1),
			amount: "10.00",
			currency: "EUR",
			amount_eur: "10.00",
			type: "expense",
			counterparty: null,
			description: "",
			raw: "{}",
			...row,
		};
		await sql`insert into bank_transactions ${sql(m)}`;
		return m.id as string;
	};
	const stateOf = async (id: string) =>
		(
			await sql`select status, matched_by, transaction_id from bank_transactions where id = ${id}`
		)[0];

	beforeAll(async () => {
		Object.assign(process.env, {
			DATABASE_URL: url,
			SESSION_SECRET: "test",
			RECURRING_SCHEDULER: "off",
			BANK_SYNC: "off",
			ENABLE_BANKING_APP_ID: "test",
			// Any valid key: nothing here talks to the provider.
			ENABLE_BANKING_KEY: generateKeyPairSync("rsa", {
				modulusLength: 2048,
				privateKeyEncoding: { type: "pkcs8", format: "pem" },
				publicKeyEncoding: { type: "spki", format: "pem" },
			}).privateKey,
		});
		({ sql } = await import("./db/client"));
		await sql.unsafe(
			"drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public",
		);
		const { drizzle } = await import("drizzle-orm/postgres-js");
		const { migrate } = await import("drizzle-orm/postgres-js/migrator");
		await migrate(drizzle(sql), {
			migrationsFolder: `${import.meta.dir}/../drizzle`,
		});
		await sql`insert into users (id, email, password_hash, display_name, is_admin) values
			('d', 'd@example.com', 'x', 'Mario Rossi', true), ('k', 'k@example.com', 'x', 'Anna Bianchi', true),
			('o', 'o@example.com', 'x', 'Out Sider', false)`;
		await sql`insert into categories (id, name, type) values
			('food', 'food', 'expense'), ('fun', 'fun', 'expense'), ('pay', 'pay', 'earning')`;
		await sql`insert into bank_accounts (id, identification_hash, uid, aspsp_name, iban) values
			('a1', 'h1', 'u1', 'One', 'IT60X0542811101000000123456'), ('a2', 'h2', 'u2', 'Two', 'LT123250012345678901')`;

		const { sign } = await import("hono/jwt");
		const app = (await import("./index")).default;
		call = async (method, path, body, as = "d") => {
			const token = await sign(
				{ uid: as, email: "", isAdmin: false, exp: Date.now() / 1000 + 600 },
				"test",
			);
			const res = await app.fetch(
				new Request(`http://x/api${path}`, {
					method,
					headers: {
						Authorization: `Bearer ${token}`,
						"Content-Type": "application/json",
					},
					body: body === undefined ? undefined : JSON.stringify(body),
				}),
			);
			return { status: res.status, body: await res.json() };
		};
	});

	test("payer: defaults to the caller, survives an update that omits it", async () => {
		const mine = (await call("POST", "/transactions", tx())).body;
		expect(mine.paidBy).toBe("d");
		const shared = (await call("POST", "/transactions", tx({ paidBy: null })))
			.body;
		expect(shared.paidBy).toBeUndefined();
		// What an older app build sends.
		const old = await call(
			"PUT",
			`/transactions/${mine.id}`,
			tx({ amount: 11 }),
		);
		expect(old.body).toMatchObject({ amount: 11, paidBy: "d" });
		const cleared = await call(
			"PUT",
			`/transactions/${mine.id}`,
			tx({ paidBy: null }),
		);
		expect(cleared.body.paidBy).toBeUndefined();
	});

	test("a replayed create does not add a second expense", async () => {
		const id = "abcdefghij0123456789";
		const first = await call("POST", "/transactions", tx({ id, amount: 12 }));
		expect(first).toMatchObject({ status: 201, body: { id } });
		const again = await call("POST", "/transactions", tx({ id, amount: 12 }));
		expect(again).toMatchObject({ status: 200, body: { id, amount: 12 } });
		const [{ count }] =
			await sql`select count(*)::int as count from transactions where id = ${id}`;
		expect(count).toBe(1);
	});

	test("a split payment matches its bank movement by the sum", async () => {
		await call("POST", "/transactions", tx({ amount: 51.1, splitId: "s1" }));
		await call(
			"POST",
			"/transactions",
			tx({ amount: 28.9, splitId: "s1", category: "fun" }),
		);
		const id = await movement({ amount: "80.00", amount_eur: "80.00" });
		// The writes above may already have matched it in the background.
		await (await import("./lib/bank-match")).autoMatch();
		expect(await stateOf(id)).toMatchObject({
			status: "imported",
			matched_by: "auto",
		});
	});

	test("a rule imports with the account's owner, and leaves doubts alone", async () => {
		await call("PATCH", "/bank/accounts/a1", { ownerId: "k" });
		const sure = await movement({
			counterparty: "ESSELUNGA MILANO",
			amount: "33.00",
			amount_eur: "33.00",
		});
		await call("POST", "/transactions", tx({ amount: 44 }));
		await call("POST", "/transactions", tx({ amount: 44 }));
		const doubt = await movement({
			counterparty: "Esselunga",
			amount: "44.00",
			amount_eur: "44.00",
		});
		const rule = await call("POST", "/bank/rules", {
			pattern: "esselunga",
			type: "expense",
			action: "import",
			category: "food",
		});
		expect(rule).toMatchObject({ status: 201, body: { applied: 1 } });
		const row = await stateOf(sure);
		expect(row).toMatchObject({ status: "imported", matched_by: "rule" });
		const [made] =
			await sql`select * from transactions where id = ${row.transaction_id}`;
		expect(made).toMatchObject({
			amount: "33.00",
			category_id: "food",
			paid_by: "k",
		});
		expect((await stateOf(doubt)).status).toBe("new");
		const wrong = await call("POST", "/bank/rules", {
			pattern: "abc",
			type: "expense",
			action: "import",
			category: "pay",
		});
		expect(wrong.status).toBe(400);
	});

	test("a transfer is dismissed once; restored, it stays", async () => {
		const out = await movement({
			amount: "500.00",
			amount_eur: "500.00",
			description: "Bonifico LT123250012345678901",
		});
		const back = await movement({
			account_id: "a2",
			type: "earning",
			amount: "500.00",
			amount_eur: "500.00",
		});
		const { automateInbox } = await import("./lib/bank-automate");
		expect((await automateInbox()).transfers).toBe(2);
		expect(await stateOf(out)).toMatchObject({
			status: "dismissed",
			matched_by: "transfer",
		});
		await call("POST", "/bank/transactions/status", {
			ids: [out, back],
			status: "new",
		});
		expect((await automateInbox()).transfers).toBe(0);
		expect((await stateOf(out)).status).toBe("new");
	});

	test("settle-up starts from now and resets", async () => {
		expect((await call("GET", "/household")).body).toMatchObject({
			members: [{ uid: "d" }, { uid: "k" }],
			settleUp: false,
			transfers: [],
		});
		await call("PUT", "/household", { settleUp: true });
		await Bun.sleep(5);
		await call("POST", "/transactions", tx({ amount: 60 }));
		await call("POST", "/transactions", tx({ amount: 20 }), "k");
		await call("POST", "/transactions", tx({ amount: 500, paidBy: null }));
		expect((await call("GET", "/household")).body.transfers).toEqual([
			{ from: "k", to: "d", amount: 20 },
		]);
		const settled = await call("POST", "/household/settle");
		expect(settled.body.transfers).toEqual([]);
	});

	test("subscriptions: recognised, ignored, tracked; the forecast answers", async () => {
		const { addMonthsTo } = await import("./lib/cadence");
		for (const back of [4, 3, 2, 1]) {
			const date = addMonthsTo(iso(3), -back);
			await sql`insert into transactions ${sql({
				id: `n${back}`,
				date,
				month: "x",
				year: date.slice(0, 4),
				amount: back === 1 ? "15.99" : "13.99",
				description: "Netflix",
				category_id: "fun",
				type: "expense",
			})}`;
		}
		const find = async () =>
			(await call("GET", "/subscriptions")).body.find(
				(s: any) => s.key === "expense|netflix",
			);
		const found = await find();
		expect(found).toMatchObject({
			everyMonths: 1,
			amount: 15.99,
			templateId: null,
			ignored: false,
		});
		expect(found.priceChange).toMatchObject({ from: 13.99, to: 15.99 });
		await call("POST", "/subscriptions/ignore", {
			key: found.key,
			ignored: true,
		});
		expect((await find()).ignored).toBe(true);
		expect(
			(await call("POST", "/subscriptions/track", { key: found.key })).status,
		).toBe(201);
		expect(
			(await call("POST", "/subscriptions/track", { key: found.key })).status,
		).toBe(409);
		const f = (await call("GET", "/forecast")).body;
		expect(f.basis).toBe("income");
		expect(f.safe).toBeCloseTo(f.available - f.spent - f.bills, 2);
	});
});
