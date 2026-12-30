import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { db } from "../db/client";
import { pushDevices } from "../db/schema";
import { apnsConfigured, sendPush } from "../lib/apns";
import type { SessionUser } from "../lib/auth";
import { DEFAULT_LARGE_EXPENSE, type PushPrefs } from "../lib/notify";

/** Device registration for push notifications; people only, not API tokens. */
export const pushRoutes = new Hono<{ Variables: { user: SessionUser } }>();

pushRoutes.use("*", async (c, next) => {
	if (c.get("user").scope) return c.json({ error: "forbidden" }, 403);
	await next();
});

const cleanPrefs = (input: unknown): PushPrefs => {
	const value = (input ?? {}) as Record<string, unknown>;
	const prefs: PushPrefs = {};
	for (const key of ["budget", "partner", "bank", "consent", "digest"] as const)
		if (typeof value[key] === "boolean") prefs[key] = value[key] as boolean;
	const threshold = Number(value.largeExpense);
	if (Number.isFinite(threshold) && threshold > 0)
		prefs.largeExpense = Math.round(threshold);
	return prefs;
};

const view = (row: typeof pushDevices.$inferSelect) => ({
	token: row.token,
	environment: row.environment,
	prefs: { largeExpense: DEFAULT_LARGE_EXPENSE, ...(row.prefs as PushPrefs) },
	configured: apnsConfigured,
});

/** Registers (or moves to this user) a device token; keeps its prefs. */
pushRoutes.post("/devices", async (c) => {
	const body = await c.req.json<{
		token?: string;
		environment?: string;
		prefs?: unknown;
	}>();
	const token = body.token?.trim().toLowerCase();
	if (!token || !/^[0-9a-f]{64,200}$/.test(token))
		return c.json({ error: "invalid token" }, 400);
	const environment =
		body.environment === "production" ? "production" : "sandbox";
	const uid = c.get("user").uid;
	const prefs = body.prefs === undefined ? undefined : cleanPrefs(body.prefs);

	const [row] = await db
		.insert(pushDevices)
		.values({ token, uid, environment, prefs: prefs ?? {} })
		.onConflictDoUpdate({
			target: pushDevices.token,
			set: {
				uid,
				environment,
				updatedAt: new Date(),
				...(prefs ? { prefs } : {}),
			},
		})
		.returning();
	return c.json(view(row));
});

pushRoutes.put("/devices/:token", async (c) => {
	const prefs = cleanPrefs((await c.req.json<{ prefs?: unknown }>()).prefs);
	const [row] = await db
		.update(pushDevices)
		.set({ prefs, updatedAt: new Date() })
		.where(eq(pushDevices.token, c.req.param("token").toLowerCase()))
		.returning();
	if (!row || row.uid !== c.get("user").uid)
		return c.json({ error: "not found" }, 404);
	return c.json(view(row));
});

/** Called on sign-out, so the phone stops getting the household's alerts. */
pushRoutes.delete("/devices/:token", async (c) => {
	await db
		.delete(pushDevices)
		.where(eq(pushDevices.token, c.req.param("token").toLowerCase()));
	return c.json({ ok: true });
});

/** "Send a test" in the app: proves the key, the token and the environment. */
pushRoutes.post("/devices/:token/test", async (c) => {
	const [row] = await db
		.select()
		.from(pushDevices)
		.where(eq(pushDevices.token, c.req.param("token").toLowerCase()));
	if (!row || row.uid !== c.get("user").uid)
		return c.json({ error: "not found" }, 404);
	if (!apnsConfigured)
		return c.json(
			{ error: "push notifications aren't set up on the server" },
			503,
		);
	const result = await sendPush(
		row.token,
		row.environment === "production" ? "production" : "sandbox",
		{
			title: "Notifications are on",
			body: "This is how Finance will reach you.",
			data: { open: "home" },
		},
	);
	if (result.ok) return c.json({ ok: true });
	if (result.gone)
		await db.delete(pushDevices).where(eq(pushDevices.token, row.token));
	return c.json({ error: `Apple refused it: ${result.reason}` }, 502);
});
