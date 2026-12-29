/** Uploaded photos: profile (`routes/profile.ts`) and list items (`routes/checklists.ts`). */
import type { Context } from "hono";

export const MAX_PHOTO_BYTES = 1_500_000;

/** The image type from its first bytes; null when it is not one we serve. */
export const sniffImage = (bytes: Uint8Array): string | null => {
	const at = (i: number, ...values: number[]) =>
		values.every((v, k) => bytes[i + k] === v);
	if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
	if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
	if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50))
		return "image/webp";
	return null;
};

/** Bytes out of a data URL or bare base64; null when it is not base64. */
export const decodeImage = (value: unknown): Uint8Array | null => {
	if (typeof value !== "string") return null;
	const base64 = value.replace(/^data:[^;,]+;base64,/, "").replace(/\s/g, "");
	if (!base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
	return new Uint8Array(Buffer.from(base64, "base64"));
};

/**
 * The image out of a `{ image }` body, checked for format and size; otherwise
 * the error to answer with.
 */
export const readUpload = async (
	c: Context,
): Promise<
	| { data: Buffer; mime: string }
	| { error: string; status: 400 | 413 | 415 }
> => {
	const body = (await c.req.json().catch(() => null)) as {
		image?: unknown;
	} | null;
	const bytes = decodeImage(body?.image);
	if (!bytes) return { error: "image required", status: 400 };
	if (bytes.length > MAX_PHOTO_BYTES)
		return { error: "image too large", status: 413 };
	const mime = sniffImage(bytes);
	if (!mime) return { error: "use a JPEG, PNG or WebP image", status: 415 };
	return { data: Buffer.from(bytes), mime };
};

/** Serves a stored photo; a URL with its version is cached for good. */
export const servePhoto = (
	c: Context,
	photo: { data: Buffer; mime: string; updatedAt: Date } | undefined,
) => {
	if (!photo) return c.json({ error: "not found" }, 404);
	const etag = `"${photo.updatedAt.getTime()}"`;
	const headers = {
		"Content-Type": photo.mime,
		ETag: etag,
		// The URL carries the version: a cached copy never goes stale.
		"Cache-Control": c.req.query("v")
			? "private, max-age=31536000, immutable"
			: "private, no-cache",
		"X-Content-Type-Options": "nosniff",
	};
	if (c.req.header("If-None-Match") === etag) return c.body(null, 304, headers);
	return c.body(new Uint8Array(photo.data), 200, headers);
};
