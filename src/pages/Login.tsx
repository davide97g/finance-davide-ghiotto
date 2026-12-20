import { AlertCircle, Loader2, Lock, Mail, WifiOff } from "lucide-react";
import {
	type FormEvent,
	type ReactNode,
	useEffect,
	useRef,
	useState,
} from "react";
import { Navigate } from "react-router-dom";
import { Auth } from "../api/auth";
import { ApiError } from "../api/http";
import { useSyncStore } from "../stores/sync";
import { haptic } from "../stores/toast";
import { useUserStore } from "../stores/user";
import { PrimaryButton } from "../ui/kit";

/**
 * Password sign-in (`LoginView.swift`). Face ID and the server field are
 * iPhone-only; the web signs in to the origin it was served from.
 */
export default function Login() {
	const isLoggedIn = useUserStore((s) => s.isLoggedIn);
	const isOnline = useSyncStore((s) => s.isOnline);
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const passwordRef = useRef<HTMLInputElement>(null);
	const emailRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		emailRef.current?.focus();
	}, []);

	if (isLoggedIn) return <Navigate to="/" replace />;

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		if (!email || !password || busy) return;
		setError(null);
		setBusy(true);
		try {
			await Auth.signInWithPassword(email.trim(), password);
			haptic(12);
			window.location.href = "/";
		} catch (err) {
			haptic([10, 40, 10]);
			// 429 means the account or this address is locked out for a while;
			// saying so beats a wrong-password message the user cannot act on.
			if (err instanceof ApiError && err.status === 429) {
				const seconds = Number(err.body?.retryAfter) || 0;
				const minutes = Math.max(1, Math.ceil(seconds / 60));
				setError(`Too many attempts. Try again in ${minutes} min.`);
			} else if (!(err instanceof ApiError)) {
				setError("Can't reach the server. Check your connection.");
			} else {
				setError("Wrong email or password.");
			}
			setBusy(false);
		}
	};

	return (
		<div className="min-h-[100dvh] bg-canvas text-left text-ink">
			<div className="mx-auto w-full max-w-[440px] px-6 pb-10 pt-[calc(env(safe-area-inset-top)+24px)] animate-fade-in">
				<img
					src="/img/icons/apple-touch-icon-180x180.png"
					alt="Finance"
					className="h-[52px] w-[52px] rounded-[15px]"
				/>

				<h1 className="mt-12 whitespace-pre-line text-[38px] font-semibold leading-[1.1] tracking-[-0.026em] text-ink">
					{"Your money,\nat a glance."}
				</h1>
				<p className="mt-2.5 text-[16px] text-ink-2">
					Sign in to the family ledger.
				</p>

				<form onSubmit={submit} className="mt-9 flex flex-col gap-3">
					<Field title="Email" icon={Mail} htmlFor="login-email">
						<input
							id="login-email"
							ref={emailRef}
							type="email"
							inputMode="email"
							autoComplete="username"
							autoCapitalize="none"
							autoCorrect="off"
							spellCheck={false}
							enterKeyHint="next"
							placeholder="name@example.com"
							value={email}
							onChange={(e) => setEmail(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter") {
									e.preventDefault();
									passwordRef.current?.focus();
								}
							}}
							className="w-full bg-transparent text-[17px] font-medium text-ink outline-none placeholder:text-ink-3"
						/>
					</Field>
					<Field title="Password" icon={Lock} htmlFor="login-password">
						<input
							id="login-password"
							ref={passwordRef}
							type="password"
							autoComplete="current-password"
							enterKeyHint="go"
							placeholder="••••••••"
							value={password}
							onChange={(e) => setPassword(e.target.value)}
							className="w-full bg-transparent text-[17px] font-medium text-ink outline-none placeholder:text-ink-3"
						/>
					</Field>

					<PrimaryButton
						type="submit"
						disabled={!isOnline || busy || !email || !password}
						className="mt-4"
					>
						{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : "Sign in"}
					</PrimaryButton>

					{/* Signing in is the one thing that needs the network. */}
					{!isOnline && (
						<p className="flex items-center justify-center gap-1.5 text-[14px] font-medium text-ink-2">
							<WifiOff className="h-4 w-4" strokeWidth={2.4} />
							You're offline. Connect once to sign in.
						</p>
					)}
				</form>

				{error && (
					<p
						role="alert"
						className="mt-3.5 flex items-center gap-1.5 text-[14px] font-medium text-expense animate-fade-in"
					>
						<AlertCircle
							className="h-4 w-4 shrink-0 fill-expense text-canvas"
							strokeWidth={2.4}
						/>
						{error}
					</p>
				)}
			</div>
		</div>
	);
}

function Field({
	title,
	icon: Icon,
	htmlFor,
	children,
}: {
	title: string;
	icon: typeof Mail;
	htmlFor: string;
	children: ReactNode;
}) {
	return (
		<label
			htmlFor={htmlFor}
			className="flex h-[66px] cursor-text items-center gap-3.5 rounded-[20px] bg-surface px-[18px] focus-within:ring-2 focus-within:ring-lime"
		>
			<Icon className="h-5 w-5 shrink-0 text-ink-2" strokeWidth={2} />
			<span className="flex min-w-0 flex-1 flex-col gap-0.5">
				<span className="text-[12px] font-medium text-ink-2">{title}</span>
				{children}
			</span>
		</label>
	);
}
