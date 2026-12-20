import { useState } from "react";
import { cn } from "../lib/utils";
import type { AppUser } from "../models/user";

export const userInitials = (user: AppUser | null) =>
	(user?.displayName || user?.email || "")
		.split(" ")
		.filter(Boolean)
		.slice(0, 2)
		.map((p) => p[0])
		.join("")
		.toUpperCase() || "·";

/**
 * The user's photo inside a thin lime ring, or their initials on lime (as on
 * iOS). The ring scales with the size: 2.5 px at 46, 3.5 px at 68.
 */
export function UserAvatar({
	user,
	size,
	className,
}: {
	user: AppUser | null;
	size: number;
	className?: string;
}) {
	const photo = user?.photoURL ?? null;
	const [failed, setFailed] = useState<string | null>(null);
	const style = {
		width: size,
		height: size,
		fontSize: Math.round(size * 0.33),
	};
	if (photo && failed !== photo)
		return (
			<img
				src={photo}
				alt=""
				referrerPolicy="no-referrer"
				onError={() => setFailed(photo)}
				style={{ ...style, borderWidth: Math.max(2, size * 0.052) }}
				className={cn(
					"shrink-0 rounded-full border-solid border-lime bg-chip object-cover",
					className,
				)}
			/>
		);
	return (
		<span
			style={style}
			className={cn(
				"grid shrink-0 place-items-center rounded-full bg-lime font-bold text-on-lime",
				className,
			)}
		>
			{userInitials(user)}
		</span>
	);
}
