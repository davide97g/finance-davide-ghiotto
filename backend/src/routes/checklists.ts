/**
 * Groceries and todos: two near-identical checklists, one route factory.
 *
 * GET    /                 every item
 * POST   /                 `{ label, checked?, category?, note? }`
 * PUT    /:id              the whole item (`note` is kept when left out)
 * PATCH  /:id              only the keys present
 * DELETE /:id              the item and its photo
 * PUT    /photo/:id        `{ image: "data:image/jpeg;base64,…" }`, answers the item
 * DELETE /photo/:id        answers the item
 * GET    /photo/:id?v=     the image
 *
 * Clients shrink photos before uploading (≈1280 px JPEG). As with profile
 * photos, each upload gives the item a new versioned `photoURL`.
 */
import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { Hono } from "hono";
import { db } from "../db/client";
import { groceries, itemPhotos, todos } from "../db/schema";
import { newId } from "../lib/id";
import { readUpload, servePhoto } from "../lib/photo";
import { type ChangedCollection, publish } from "../lib/realtime";
import { toGrocery, toTodo } from "../lib/serialize";

interface ChecklistBody {
	label: string;
	checked?: boolean;
	category?: string | null;
	note?: string | null;
}

type GroceryRow = typeof groceries.$inferSelect;

/** Identifies the tab that wrote, so its own change event can skip its re-read. */
const originOf = (c: Context) => c.req.header("X-Client-Id") || undefined;

const MAX_NOTE = 2000;
const cleanNote = (note: unknown) =>
	(typeof note === "string" && note.trim().slice(0, MAX_NOTE)) || null;

const checklist = (
	collection: Extract<ChangedCollection, "groceries" | "todo">,
	source: typeof groceries | typeof todos,
) => {
	// The tables differ by `category` alone, which only groceries write or read.
	const table = source as typeof groceries;
	const hasCategory = collection === "groceries";
	const serialize = hasCategory
		? toGrocery
		: (row: GroceryRow) => toTodo(row);
	const routes = new Hono();

	/** The columns present in a body; absent keys are left alone. */
	const columns = (body: Partial<ChecklistBody>) => {
		const set: Partial<typeof groceries.$inferInsert> = {};
		if (body.label !== undefined) set.label = body.label;
		if (body.checked !== undefined) set.checked = body.checked;
		if (body.note !== undefined) set.note = cleanNote(body.note);
		if (hasCategory && body.category !== undefined)
			set.category = body.category || null;
		return set;
	};

	const update = async (
		c: Context,
		id: string,
		set: Partial<typeof groceries.$inferInsert>,
	) => {
		const [row] = await db
			.update(table)
			.set(set)
			.where(eq(table.id, id))
			.returning();
		if (!row) return c.json({ error: "not found" }, 404);
		publish(collection, "update", originOf(c));
		return c.json(serialize(row));
	};

	routes.get("/", async (c) => {
		const rows = await db.select().from(table);
		return c.json(rows.map(serialize));
	});

	routes.post("/", async (c) => {
		const body = await c.req.json<ChecklistBody>();
		const [row] = await db
			.insert(table)
			.values({ ...columns(body), id: newId(), label: body.label })
			.returning();
		publish(collection, "create", originOf(c));
		return c.json(serialize(row), 201);
	});

	routes.put("/:id", async (c) => {
		const body = await c.req.json<ChecklistBody>();
		return update(
			c,
			c.req.param("id"),
			columns({
				...body,
				checked: body.checked ?? false,
				category: body.category ?? null,
			}),
		);
	});

	/**
	 * Ticking a box off in a shop is the one write that has to feel instant, so
	 * it gets its own verb: the client sends `{ checked }` alone, nothing else on
	 * the row can be clobbered by a stale copy, and the updated row comes
	 * straight back — the caller applies it without waiting for a re-read.
	 */
	routes.patch("/:id", async (c) => {
		const id = c.req.param("id");
		const set = columns(await c.req.json<Partial<ChecklistBody>>());
		if (Object.keys(set).length > 0) return update(c, id, set);
		const [row] = await db.select().from(table).where(eq(table.id, id));
		return row ? c.json(serialize(row)) : c.json({ error: "not found" }, 404);
	});

	routes.delete("/:id", async (c) => {
		const id = c.req.param("id");
		const row = await db.transaction(async (tx) => {
			const [gone] = await tx.delete(table).where(eq(table.id, id)).returning();
			if (gone?.photoUrl)
				await tx.delete(itemPhotos).where(eq(itemPhotos.itemId, id));
			return gone;
		});
		if (!row) return c.json({ error: "not found" }, 404);
		publish(collection, "delete", originOf(c));
		return c.json({ ok: true });
	});

	routes.put("/photo/:id", async (c) => {
		const upload = await readUpload(c);
		if ("error" in upload)
			return c.json({ error: upload.error }, upload.status);
		const id = c.req.param("id");
		const photo = { ...upload, updatedAt: new Date() };
		const row = await db.transaction(async (tx) => {
			// The item first: it locks the row, and a photo never outlives it.
			const [item] = await tx
				.update(table)
				.set({
					photoUrl: `/api/${collection}/photo/${id}?v=${photo.updatedAt.getTime()}`,
				})
				.where(eq(table.id, id))
				.returning();
			if (item)
				await tx
					.insert(itemPhotos)
					.values({ itemId: id, ...photo })
					.onConflictDoUpdate({ target: itemPhotos.itemId, set: photo });
			return item;
		});
		if (!row) return c.json({ error: "not found" }, 404);
		publish(collection, "update", originOf(c));
		return c.json(serialize(row));
	});

	routes.delete("/photo/:id", async (c) => {
		const id = c.req.param("id");
		const row = await db.transaction(async (tx) => {
			const [item] = await tx
				.update(table)
				.set({ photoUrl: null })
				.where(eq(table.id, id))
				.returning();
			await tx.delete(itemPhotos).where(eq(itemPhotos.itemId, id));
			return item;
		});
		if (!row) return c.json({ error: "not found" }, 404);
		publish(collection, "update", originOf(c));
		return c.json(serialize(row));
	});

	routes.get("/photo/:id", async (c) => {
		const [photo] = await db
			.select()
			.from(itemPhotos)
			.where(eq(itemPhotos.itemId, c.req.param("id")));
		return servePhoto(c, photo);
	});

	return routes;
};

export const groceryRoutes = checklist("groceries", groceries);
export const todoRoutes = checklist("todo", todos);
