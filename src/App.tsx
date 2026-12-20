import { useRegisterSW } from "virtual:pwa-register/react";
import React, { Suspense, useEffect, useRef } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { watchProfile } from "./api/profile";
import Shell from "./app/Shell";
import ProgressBar from "./components/ProgressBar";
import SplashScreen from "./components/SplashScreen";
import { useUserStore } from "./stores/user";

const Login = React.lazy(() => import("./pages/Login"));
const Bank = React.lazy(() => import("./pages/Bank"));
const WrappedScreen = React.lazy(
	() => import("./features/wrapped/WrappedScreen"),
);
const HomeScreen = React.lazy(() => import("./features/home/HomeScreen"));
const ActivityScreen = React.lazy(
	() => import("./features/activity/ActivityScreen"),
);
const StatsScreen = React.lazy(() => import("./features/stats/StatsScreen"));
const ListsScreen = React.lazy(() => import("./features/lists/ListsScreen"));
const InvestmentsScreen = React.lazy(
	() => import("./features/investments/InvestmentsScreen"),
);

function ProtectedRoute({ children }: { children: React.ReactNode }) {
	const isLoggedIn = useUserStore((s) => s.isLoggedIn);
	const isAdmin = useUserStore((s) => s.isAdmin);
	// Photo or name changed on another device: re-read the user.
	useEffect(() => (isLoggedIn ? watchProfile() : undefined), [isLoggedIn]);
	if (isLoggedIn === undefined) return null;
	if (!isLoggedIn) return <Navigate to="/login" replace />;
	// The ledger is family-only; other accounts get the placeholder.
	if (!isAdmin) return <PublicPlaceholder />;
	return <>{children}</>;
}

function PublicPlaceholder() {
	return (
		<div className="grid min-h-[100dvh] place-items-center bg-canvas px-8 text-center">
			<div className="max-w-xs rounded-card bg-surface p-6">
				<p className="text-[17px] font-semibold text-ink">Coming soon</p>
				<p className="mt-1 text-[14px] text-ink-2">
					Public areas are still under construction. Check back soon.
				</p>
			</div>
		</div>
	);
}

const UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Keeps the app on the latest deploy. The service worker is registered with
 * registerType "autoUpdate": once a new worker installs it skips waiting and
 * the page reloads on its own. Browsers only look for a new worker on
 * navigation, so an installed PWA left open also polls for updates here.
 */
function useAutoUpdate() {
	const registrationRef = useRef<ServiceWorkerRegistration | undefined>(
		undefined,
	);

	useRegisterSW({
		immediate: true,
		onRegisteredSW(_swUrl, registration) {
			registrationRef.current = registration;
		},
	});

	useEffect(() => {
		const checkForUpdate = () => {
			const registration = registrationRef.current;
			if (!registration || registration.installing || !navigator.onLine) return;
			registration.update().catch(() => {});
		};

		const onVisibilityChange = () => {
			if (document.visibilityState === "visible") checkForUpdate();
		};

		const interval = setInterval(checkForUpdate, UPDATE_CHECK_INTERVAL_MS);
		document.addEventListener("visibilitychange", onVisibilityChange);
		window.addEventListener("online", checkForUpdate);

		return () => {
			clearInterval(interval);
			document.removeEventListener("visibilitychange", onVisibilityChange);
			window.removeEventListener("online", checkForUpdate);
		};
	}, []);
}

export default function App() {
	useAutoUpdate();
	return (
		<>
			<SplashScreen />
			<ProgressBar />
			<Suspense fallback={null}>
				<Routes>
					<Route path="/login" element={<Login />} />
					{/* Year in review: full screen, outside the tab frame. */}
					<Route
						path="/wrapped/:year"
						element={
							<ProtectedRoute>
								<WrappedScreen />
							</ProtectedRoute>
						}
					/>
					<Route
						element={
							<ProtectedRoute>
								<Shell />
							</ProtectedRoute>
						}
					>
						<Route path="/" element={<HomeScreen />} />
						<Route path="/activity" element={<ActivityScreen />} />
						<Route path="/stats" element={<StatsScreen />} />
						<Route path="/lists" element={<ListsScreen />} />
						{/* /bank/callback is where the bank sends the person back after consent. */}
						<Route path="/bank" element={<Bank />} />
						<Route path="/bank/callback" element={<Bank />} />
						<Route path="/investments" element={<InvestmentsScreen />} />
					</Route>
					{/* Old addresses, kept for bookmarks and the installed PWA. */}
					<Route path="/family" element={<Navigate to="/activity" replace />} />
					<Route path="/stats/*" element={<Navigate to="/stats" replace />} />
					<Route
						path="/groceries"
						element={<Navigate to="/lists?list=groceries" replace />}
					/>
					<Route
						path="/todo"
						element={<Navigate to="/lists?list=todo" replace />}
					/>
					<Route
						path="/profile"
						element={<Navigate to="/?profile=1" replace />}
					/>
					<Route path="*" element={<Navigate to="/" replace />} />
				</Routes>
			</Suspense>
		</>
	);
}
