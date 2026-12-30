import type { Category } from "../models/category";
import type { Tag } from "../models/tag";
import type { Transaction } from "../models/transaction";
import type { AppUser } from "../models/user";

/**
 * The last state read from the server, so the app opens without a network.
 * Lives on this device until sign-out, like the iOS snapshot.
 */
export interface Cached {
	byYear: Record<number, Transaction[]>;
	categories: Category[];
	tags: Tag[];
	usage: Record<string, number>;
	limits: Record<string, number>;
}

const USER = "finance.user";
const data = (uid: string) => `finance.cache.${uid}`;

const read = <T>(key: string): T | null => {
	try {
		return JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
	} catch {
		return null;
	}
};
const write = (key: string, value: unknown) => {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// Full or blocked storage only costs the offline copy.
	}
};

export const cachedUser = () => read<AppUser>(USER);
export const cacheUser = (user: AppUser) => write(USER, user);
export const cachedData = (uid: string) => read<Cached>(data(uid));
export const cacheData = (uid: string, value: Cached) =>
	write(data(uid), value);
export const wipeCache = (uid?: string) => {
	localStorage.removeItem(USER);
	localStorage.removeItem("finance.members");
	if (uid) localStorage.removeItem(data(uid));
};
