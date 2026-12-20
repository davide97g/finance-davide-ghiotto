import { describe, expect, test } from "bun:test";
import { decodeImage, sniffImage } from "./photo";

describe("profile photo", () => {
	test("sniffs JPEG, PNG and WebP, refuses the rest", () => {
		expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(
			"image/jpeg",
		);
		expect(
			sniffImage(
				new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
			),
		).toBe("image/png");
		expect(sniffImage(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe(
			"image/webp",
		);
		expect(
			sniffImage(new TextEncoder().encode("<svg onload=alert(1)>")),
		).toBeNull();
		expect(sniffImage(new Uint8Array([]))).toBeNull();
	});

	test("decodes data URLs and bare base64", () => {
		expect(decodeImage("data:image/jpeg;base64,/9j/4A==")).toEqual(
			new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
		);
		expect(decodeImage("/9j/4A==")).toEqual(
			new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
		);
		expect(decodeImage("not base64!")).toBeNull();
		expect(decodeImage(42)).toBeNull();
		expect(decodeImage("")).toBeNull();
	});
});
