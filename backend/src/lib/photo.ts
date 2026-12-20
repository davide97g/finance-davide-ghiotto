/** Checks for uploaded profile photos (see `routes/profile.ts`). */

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
