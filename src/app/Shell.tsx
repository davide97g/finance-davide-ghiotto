import {
	ArrowDownLeft,
	ArrowUpRight,
	CheckCircle2,
	Home,
	Info,
	ListChecks,
	type LucideIcon,
	PieChart,
	Plus,
	ReceiptText,
	TriangleAlert,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { cn } from "../lib/utils";
import { ensureMonth, startLedger } from "../stores/ledger";
import { haptic, useToast } from "../stores/toast";
import { ui, useUi } from "../stores/ui";
import Composer from "./Composer";
import Overlays from "./Overlays";

/**
 * The app frame, as on iOS: content in a phone-width column, a floating glass
 * tab bar with a sliding pill, and the lime "+" beside it. Sheets (composer,
 * profile, budgets) and the toast live here so every tab can open them.
 */
export default function Shell() {
	const month = useUi((s) => s.month);

	useEffect(() => {
		startLedger();
	}, []);
	useEffect(() => {
		ensureMonth(month);
	}, [month]);

	return (
		<div className="min-h-[100dvh] bg-canvas text-ink">
			<main className="mx-auto w-full max-w-[600px] pb-[calc(env(safe-area-inset-bottom)+112px)]">
				<Outlet />
			</main>
			<TabBar />
			<ToastView />
			<Composer />
			<Overlays />
		</div>
	);
}

/** Page wrapper with the standard side padding and safe-area top. */
export function Page({
	children,
	className,
}: {
	children: ReactNode;
	className?: string;
}) {
	return (
		<div
			className={cn(
				"px-5 pt-[calc(env(safe-area-inset-top)+12px)] animate-fade-in",
				className,
			)}
		>
			{children}
		</div>
	);
}

const TABS: { path: string; title: string; icon: LucideIcon }[] = [
	{ path: "/", title: "Home", icon: Home },
	{ path: "/activity", title: "Activity", icon: ReceiptText },
	{ path: "/stats", title: "Stats", icon: PieChart },
	{ path: "/lists", title: "Lists", icon: ListChecks },
];

function TabBar() {
	const location = useLocation();
	const navigate = useNavigate();
	const active =
		TABS.find((t) => t.path !== "/" && location.pathname.startsWith(t.path))
			?.path ?? (location.pathname === "/" ? "/" : null);

	return (
		<nav className="pointer-events-none fixed inset-x-0 bottom-0 z-40">
			{/* Soft fade so rows sliding under the glass don't clash with it. */}
			<div className="absolute inset-x-0 bottom-0 h-[110px] bg-gradient-to-b from-canvas/0 to-canvas/90" />
			<div className="relative mx-auto flex max-w-[600px] items-center gap-2.5 px-4 pb-[max(10px,calc(env(safe-area-inset-bottom)-6px))]">
				<div className="glass pointer-events-auto flex flex-1 items-center gap-0.5 rounded-full p-1.5">
					{TABS.map((tab) => {
						const selected = active === tab.path;
						const Icon = tab.icon;
						return (
							<button
								key={tab.path}
								type="button"
								aria-label={tab.title}
								aria-current={selected ? "page" : undefined}
								onClick={() => {
									if (selected) {
										window.scrollTo({ top: 0, behavior: "smooth" });
										return;
									}
									haptic(6);
									navigate(tab.path);
								}}
								className={cn(
									"pressable flex h-[50px] items-center justify-center gap-[7px] rounded-full transition-[flex-grow,background-color,padding] duration-[420ms] ease-[cubic-bezier(.32,.72,0,1)]",
									selected
										? "grow-0 bg-pill px-4 text-pill-on shadow-[0_3px_10px_rgb(0_0_0/0.22)]"
										: "flex-1 text-ink-2 hover:text-ink",
								)}
							>
								<Icon
									className={cn(
										"h-[20px] w-[20px] shrink-0",
										selected && "animate-bounce-in",
									)}
									strokeWidth={2.2}
								/>
								{selected && (
									<span className="whitespace-nowrap text-[14px] font-semibold animate-fade-in">
										{tab.title}
									</span>
								)}
							</button>
						);
					})}
				</div>
				<AddButton />
			</div>
		</nav>
	);
}

/** Tap for an expense; long-press (or right-click) offers income too. */
function AddButton() {
	const [menu, setMenu] = useState(false);
	const [bounce, setBounce] = useState(0);
	const pressTimer = useRef<ReturnType<typeof setTimeout>>();
	const longPressed = useRef(false);

	useEffect(() => {
		if (!menu) return;
		const close = () => setMenu(false);
		window.addEventListener("pointerdown", close);
		return () => window.removeEventListener("pointerdown", close);
	}, [menu]);

	const open = (type: "expense" | "earning") => {
		setMenu(false);
		haptic(8);
		ui.compose(type);
	};

	return (
		<div className="pointer-events-auto relative">
			{menu && (
				<div
					className="absolute bottom-[74px] right-0 w-48 overflow-hidden rounded-[18px] bg-surface shadow-float animate-pop-in"
					onPointerDown={(e) => e.stopPropagation()}
				>
					<MenuItem
						icon={ArrowUpRight}
						label="New expense"
						onClick={() => open("expense")}
					/>
					<div className="mx-3 h-px bg-line" />
					<MenuItem
						icon={ArrowDownLeft}
						label="New income"
						onClick={() => open("earning")}
					/>
				</div>
			)}
			<button
				type="button"
				aria-label="Add transaction"
				title="Add (hold for income)"
				onPointerDown={() => {
					longPressed.current = false;
					pressTimer.current = setTimeout(() => {
						longPressed.current = true;
						haptic(12);
						setMenu(true);
					}, 450);
				}}
				onPointerUp={() => clearTimeout(pressTimer.current)}
				onPointerLeave={() => clearTimeout(pressTimer.current)}
				onContextMenu={(e) => {
					e.preventDefault();
					setMenu(true);
				}}
				onClick={() => {
					if (longPressed.current) return;
					setBounce((b) => b + 1);
					open("expense");
				}}
				className="pressable grid h-[62px] w-[62px] place-items-center rounded-full text-on-lime shadow-lime ring-1 ring-inset ring-white/55"
				style={{
					background:
						"linear-gradient(135deg, rgb(225 247 150), rgb(var(--lime)))",
				}}
			>
				<Plus
					key={bounce}
					className="h-[26px] w-[26px] animate-bounce-in"
					strokeWidth={2.8}
				/>
			</button>
		</div>
	);
}

function MenuItem({
	icon: Icon,
	label,
	onClick,
}: {
	icon: LucideIcon;
	label: string;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			className="flex w-full items-center justify-between px-4 py-3 text-[15px] font-medium text-ink active:bg-well"
		>
			{label}
			<Icon className="h-4 w-4 text-ink-2" strokeWidth={2.4} />
		</button>
	);
}

function ToastView() {
	const current = useToast((s) => s.current);
	if (!current) return null;
	const Icon =
		current.kind === "success"
			? CheckCircle2
			: current.kind === "info"
				? Info
				: TriangleAlert;
	return (
		<div className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+92px)] z-[60] flex justify-center px-6">
			<div
				key={current.id}
				role="status"
				className="pointer-events-auto flex max-w-[520px] items-center gap-2.5 rounded-full bg-toast py-3.5 pl-[18px] pr-3.5 text-white shadow-[0_8px_30px_rgb(0_0_0/0.18)] animate-pop-in"
			>
				<Icon
					className={cn(
						"h-[19px] w-[19px] shrink-0",
						current.kind === "success"
							? "text-lime"
							: current.kind === "info"
								? "text-white/80"
								: "text-[#FF8A7A]",
					)}
					strokeWidth={2.4}
				/>
				<span className="line-clamp-2 text-[15px] font-medium">
					{current.message}
				</span>
				{current.actionTitle && current.action && (
					<button
						type="button"
						onClick={current.action}
						className="pressable ml-1 h-8 shrink-0 rounded-full bg-lime px-3.5 text-[15px] font-bold text-on-lime"
					>
						{current.actionTitle}
					</button>
				)}
			</div>
		</div>
	);
}
