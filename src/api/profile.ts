/**
 * Profile photo: cropped to a centred square and shrunk to 512 px on this
 * device, then sent as a JPEG data URL. The server stores it and gives the
 * user a new versioned `photoURL`; other devices hear `profile` on the change
 * feed and re-read the user.
 */
import type { AppUser } from "../models/user";
import { useUserStore } from "../stores/user";
import { api } from "./http";
import { onCollectionChange, type Unsubscribe } from "./realtime";

export const PHOTO_SIZE = 512;

/** A square JPEG data URL of `file`, honouring its EXIF orientation. */
export const preparePhoto = async (file: File): Promise<string> => {
	let bitmap: ImageBitmap;
	try {
		bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
	} catch {
		throw new Error("This browser can't read that image. Try a JPEG or PNG.");
	}
	const side = Math.min(bitmap.width, bitmap.height);
	const size = Math.min(PHOTO_SIZE, side);
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Can't process the image here.");
	ctx.imageSmoothingQuality = "high";
	ctx.drawImage(
		bitmap,
		(bitmap.width - side) / 2,
		(bitmap.height - side) / 2,
		side,
		side,
		0,
		0,
		size,
		size,
	);
	bitmap.close();
	return canvas.toDataURL("image/jpeg", 0.85);
};

export const uploadPhoto = async (image: string): Promise<AppUser> => {
	const user = await api.put<AppUser>("/profile/photo", { image });
	useUserStore.getState().setUser(user);
	return user;
};

export const removePhoto = async (): Promise<AppUser> => {
	const user = await api.delete<AppUser>("/profile/photo");
	useUserStore.getState().setUser(user);
	return user;
};

/** Keeps the signed-in user (name, photo) in step with other devices. */
export const watchProfile = (): Unsubscribe =>
	onCollectionChange("profile", () => {
		void api
			.get<AppUser>("/auth/me")
			.then((user) => useUserStore.getState().setUser(user))
			.catch(() => {});
	});
