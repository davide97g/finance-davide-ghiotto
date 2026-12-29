/** Image compression on the device, before an upload. */

const decode = async (file: Blob): Promise<ImageBitmap> => {
	try {
		return await createImageBitmap(file, { imageOrientation: "from-image" });
	} catch {
		throw new Error("This browser can't read that image. Try a JPEG or PNG.");
	}
};

/** Bytes behind a base64 data URL. */
export const dataUrlBytes = (url: string) =>
	Math.floor(((url.length - url.indexOf(",") - 1) * 3) / 4);

/**
 * `file` as a JPEG data URL, whole (not cropped), its long side at most `side`
 * px. Quality steps down until it fits `maxBytes`, so a busy photo weighs about
 * the same as a plain one. Re-drawing also drops the EXIF data (location).
 */
export const compressImage = async (
	file: Blob,
	{ side = 1280, maxBytes = 300_000 } = {},
): Promise<string> => {
	const bitmap = await decode(file);
	const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(bitmap.width * scale));
	canvas.height = Math.max(1, Math.round(bitmap.height * scale));
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Can't process the image here.");
	// JPEG has no transparency: without this a cut-out PNG turns black.
	ctx.fillStyle = "#fff";
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.imageSmoothingQuality = "high";
	ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	bitmap.close();

	let url = "";
	for (const quality of [0.8, 0.7, 0.6, 0.5, 0.4]) {
		url = canvas.toDataURL("image/jpeg", quality);
		if (dataUrlBytes(url) <= maxBytes) break;
	}
	return url;
};
