/**
 * Profile photo, shared by every device of the user.
 *
 * PUT    /api/profile/photo        `{ image: "data:image/jpeg;base64,…" }`
 * DELETE /api/profile/photo
 * GET    /api/profile/photo/:uid   the image (any signed-in household member)
 *
 * Clients crop to a square and shrink to ~512 px before uploading; the server
 * only checks the format by its magic bytes and the size. The user's
 * `photoURL` becomes `/api/profile/photo/<uid>?v=<ms>`, so a new photo is a new
 * URL and caches never serve the old one. Each change is announced as
 * `profile` on `/api/events`, and other devices re-read `/auth/me`.
 */
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { db } from "../db/client";
import { userPhotos, users } from "../db/schema";
import type { SessionUser } from "../lib/auth";
import { readUpload, servePhoto } from "../lib/photo";
import { publish } from "../lib/realtime";
import { toUser } from "../lib/serialize";

export const profileRoutes = new Hono<{ Variables: { user: SessionUser } }>();

profileRoutes.put("/photo", async (c) => {
	const user = c.get("user");
	if (user.scope) return c.json({ error: "forbidden" }, 403);
	const upload = await readUpload(c);
	if ("error" in upload) return c.json({ error: upload.error }, upload.status);
	const { data, mime } = upload;

	const now = new Date();
	await db
		.insert(userPhotos)
		.values({ userId: user.uid, data, mime, updatedAt: now })
		.onConflictDoUpdate({
			target: userPhotos.userId,
			set: { data, mime, updatedAt: now },
		});
	const [row] = await db
		.update(users)
		.set({ photoUrl: `/api/profile/photo/${user.uid}?v=${now.getTime()}` })
		.where(eq(users.id, user.uid))
		.returning();
	publish("profile", "update", c.req.header("X-Client-Id"));
	return c.json(toUser(row));
});

profileRoutes.delete("/photo", async (c) => {
	const user = c.get("user");
	if (user.scope) return c.json({ error: "forbidden" }, 403);
	await db.delete(userPhotos).where(eq(userPhotos.userId, user.uid));
	const [row] = await db
		.update(users)
		.set({ photoUrl: null })
		.where(eq(users.id, user.uid))
		.returning();
	publish("profile", "update", c.req.header("X-Client-Id"));
	return c.json(toUser(row));
});

profileRoutes.get("/photo/:uid", async (c) => {
	const [photo] = await db
		.select()
		.from(userPhotos)
		.where(eq(userPhotos.userId, c.req.param("uid")));
	return servePhoto(c, photo);
});
