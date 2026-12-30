/**
 * Session handling against the finance API.
 *
 * Google sign-in is gone: the app is used by two people, so the backend owns
 * email + password accounts and the session is an httpOnly cookie. Accounts are
 * created server-side with `bun run user:create`; there is no signup flow.
 */
import type { AppUser } from "../models/user";
import { setIsLoading } from "../services/utils";
import { cachedUser, cacheUser, wipeCache } from "../stores/cache";
import { flushOutbox, isUnreachable } from "../stores/outbox";
import { useUserStore } from "../stores/user";
import { api } from "./http";
import { closeRealtime } from "./realtime";

export const checkUserIsLoggedIn = async (): Promise<AppUser> => {
	setIsLoading(true);
	try {
		const user = await api.get<AppUser>("/auth/me");
		useUserStore.getState().setUser(user);
		cacheUser(user);
		return user;
	} catch (error) {
		// Offline with a session on this device: open from the cache.
		const known = isUnreachable(error) ? cachedUser() : null;
		if (known) {
			useUserStore.getState().setUser(known);
			return known;
		}
		useUserStore.getState().setUser(null);
		throw error;
	} finally {
		setIsLoading(false);
	}
};

export const Auth = {
	async signInWithPassword(email: string, password: string): Promise<AppUser> {
		const user = await api.post<AppUser>("/auth/login", { email, password });
		useUserStore.getState().setUser(user);
		cacheUser(user);
		return user;
	},

	async signOut(): Promise<void> {
		try {
			// What waits needs this session. Anything that still can't be sent
			// stays on the device, for the next time this person signs in.
			await flushOutbox();
			await api.post("/auth/logout");
		} finally {
			// The change feed is authenticated; drop it with the session.
			closeRealtime();
			wipeCache(useUserStore.getState().user?.uid);
			useUserStore.getState().setUser(null);
			window.location.href = "/";
		}
	},
};
