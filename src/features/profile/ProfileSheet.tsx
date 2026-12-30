import {
	CalendarClock,
	Camera,
	ChevronRight,
	CircleCheck,
	Contrast,
	Hash,
	Image as ImageIcon,
	Info,
	Landmark,
	LoaderCircle,
	LogOut,
	type LucideIcon,
	RefreshCw,
	Repeat,
	Tag as TagIcon,
	Target,
	Trash2,
	TrendingUp,
	WifiOff,
	X,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import packageJson from "../../../package.json";
import { Auth } from "../../api/auth";
import { ApiError } from "../../api/http";
import { preparePhoto, removePhoto, uploadPhoto } from "../../api/profile";
import { type Appearance, useTheme } from "../../hooks/useTheme";
import { cn } from "../../lib/utils";
import { useCategoryStore } from "../../stores/category";
import { useLedger } from "../../stores/ledger";
import { selectPendingCount, useSyncStore } from "../../stores/sync";
import { useTagStore } from "../../stores/tag";
import { haptic, toast } from "../../stores/toast";
import { ui, useUi } from "../../stores/ui";
import { useUserStore } from "../../stores/user";
import { RoundIcon } from "../../ui/kit";
import { Sheet } from "../../ui/Sheet";
import { UserAvatar } from "../../ui/UserAvatar";
import { useBankStatus } from "../bank/store";
import SubscriptionsView from "../planning/SubscriptionsView";
import { CategoriesView, RecurringView, TagsView } from "./Manage";

type Screen = "root" | "categories" | "tags" | "recurring" | "subscriptions";

/**
 * Profile (`ProfileView.swift`): who's signed in, sync state, shortcuts to
 * Bank and Budgets, appearance, sign out. The web also keeps what the iPhone
 * leaves to it: categories, tags and recurring templates.
 */
export default function ProfileSheet() {
	const open = useUi((s) => s.profileOpen);
	const [params, setParams] = useSearchParams();
	const [screen, setScreen] = useState<Screen>("root");

	// Old /profile links land on "/?profile=1".
	useEffect(() => {
		if (params.get("profile") === null) return;
		ui.openProfile(true);
		const next = new URLSearchParams(params);
		next.delete("profile");
		setParams(next, { replace: true });
	}, [params, setParams]);

	// Each opening starts from the top.
	useEffect(() => {
		if (open) setScreen("root");
	}, [open]);

	return (
		<Sheet
			open={open}
			onOpenChange={(o) => ui.openProfile(o)}
			title="Profile"
			height="large"
		>
			<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain text-left">
				{screen === "root" ? (
					<Root onOpen={setScreen} />
				) : screen === "categories" ? (
					<CategoriesView onBack={() => setScreen("root")} />
				) : screen === "tags" ? (
					<TagsView onBack={() => setScreen("root")} />
				) : screen === "subscriptions" ? (
					<div className="px-5 pt-2">
						<SubscriptionsView onBack={() => setScreen("root")} />
					</div>
				) : (
					<RecurringView onBack={() => setScreen("root")} />
				)}
			</div>
		</Sheet>
	);
}

function Root({ onOpen }: { onOpen: (screen: Screen) => void }) {
	const navigate = useNavigate();
	const user = useUserStore((s) => s.user);
	const { appearance, setAppearance } = useTheme();
	const { availability, status } = useBankStatus();
	const budgets = useLedger((s) => Object.keys(s.budgets.limits).length);
	const categories = useCategoryStore((s) => s.categories.length);
	const tags = useTagStore((s) => s.tags.length);
	const isOnline = useSyncStore((s) => s.isOnline);
	const pending = useSyncStore(selectPendingCount);
	const [confirmLogout, setConfirmLogout] = useState(false);

	const syncNow = () => {
		haptic(6);
		if (!navigator.onLine) {
			toast.info("Offline. Connect to sync.");
			return;
		}
		// A fresh load sends what waits in the outbox and re-reads everything.
		window.location.reload();
	};

	return (
		<div className="flex flex-col gap-4 px-5 pb-[max(24px,env(safe-area-inset-bottom))] animate-fade-in">
			<div className="flex items-center justify-between pt-2">
				<h1 className="text-[30px] font-semibold tracking-[-0.02em] text-ink">
					Profile
				</h1>
				<RoundIcon
					icon={X}
					size={40}
					label="Close"
					onClick={() => ui.openProfile(false)}
				/>
			</div>

			<div className="flex items-center gap-4 rounded-card bg-surface p-5">
				<PhotoPicker />
				<div className="min-w-0">
					<p className="truncate text-[20px] font-semibold text-ink">
						{user?.displayName ?? "—"}
					</p>
					<p className="mt-1 truncate text-[14px] text-ink-2">
						{user?.email ?? ""}
					</p>
				</div>
			</div>

			<Group>
				<SyncRow isOnline={isOnline} pending={pending} />
				<Divider />
				<NavRow icon={RefreshCw} title="Sync now" onClick={syncNow} />
			</Group>

			<Group>
				{availability === "on" && (
					<>
						<NavRow
							icon={Landmark}
							title="Bank accounts"
							detail={`${status?.accounts.length ?? 0} linked`}
							onClick={() => {
								ui.openProfile(false);
								navigate("/bank");
							}}
						/>
						<Divider />
					</>
				)}
				<NavRow
					icon={TrendingUp}
					title="Investments"
					onClick={() => {
						ui.openProfile(false);
						navigate("/investments");
					}}
				/>
				<Divider />
				<NavRow
					icon={Target}
					title="Budgets"
					detail={budgets ? `${budgets} set` : "Not set"}
					onClick={() => {
						ui.openProfile(false);
						// Let the profile sheet slide away first, as on iOS.
						setTimeout(() => ui.openBudgets(true), 300);
					}}
				/>
				<Divider />
				<Row icon={Contrast} minHeight={56}>
					<span className="flex-1">Theme</span>
					<SystemSegmented value={appearance} onChange={setAppearance} />
				</Row>
			</Group>

			<Group>
				<NavRow
					icon={TagIcon}
					title="Categories"
					detail={String(categories)}
					onClick={() => onOpen("categories")}
				/>
				<Divider />
				<NavRow
					icon={Hash}
					title="Tags"
					detail={String(tags)}
					onClick={() => onOpen("tags")}
				/>
				<Divider />
				<NavRow
					icon={Repeat}
					title="Recurring"
					onClick={() => onOpen("recurring")}
				/>
				<Divider />
				<NavRow
					icon={CalendarClock}
					title="Subscriptions"
					onClick={() => onOpen("subscriptions")}
				/>
				<Divider />
				<Row icon={Info} minHeight={52}>
					<span className="flex-1">Version</span>
					<span className="text-ink-2">{packageJson.version}</span>
				</Row>
			</Group>

			<button
				type="button"
				onClick={() => setConfirmLogout(true)}
				className="pressable mt-1.5 flex h-[54px] w-full items-center justify-center gap-2 rounded-full bg-surface text-[16px] font-semibold text-expense"
			>
				<LogOut className="h-[18px] w-[18px]" strokeWidth={2.4} />
				Sign out
			</button>

			<Sheet
				open={confirmLogout}
				onOpenChange={setConfirmLogout}
				title="Sign out of Finance?"
			>
				<div className="flex flex-col gap-2.5 px-5 pb-[max(20px,env(safe-area-inset-bottom))] pt-2 text-center">
					<p className="text-[17px] font-semibold text-ink">
						Sign out of Finance?
					</p>
					<p className="text-[14px] text-ink-2">
						{pending > 0
							? `${pending} change${pending === 1 ? " hasn't" : "s haven't"} reached the server yet and will be lost.`
							: "You'll need your password to sign back in."}
					</p>
					<button
						type="button"
						onClick={() => void Auth.signOut()}
						className="pressable mt-2 h-[54px] w-full rounded-full bg-surface text-[17px] font-semibold text-expense"
					>
						{pending > 0 ? "Sign out and discard" : "Sign out"}
					</button>
					<button
						type="button"
						onClick={() => setConfirmLogout(false)}
						className="pressable h-[54px] w-full rounded-full text-[17px] font-semibold text-ink"
					>
						Cancel
					</button>
				</div>
			</Sheet>
		</div>
	);
}

/**
 * The avatar, tappable: pick a photo (cropped square and shrunk on this
 * device) or remove the current one. Same photo on iOS.
 */
function PhotoPicker() {
	const user = useUserStore((s) => s.user);
	const isOnline = useSyncStore((s) => s.isOnline);
	const input = useRef<HTMLInputElement>(null);
	const [menu, setMenu] = useState(false);
	const [busy, setBusy] = useState(false);
	const hasPhoto = !!user?.photoURL;

	const run = async (work: () => Promise<unknown>, done: string) => {
		if (!isOnline) {
			toast.info("Offline. Connect to change your photo.");
			return;
		}
		setBusy(true);
		try {
			await work();
			toast.success(done);
		} catch (error) {
			toast.error(
				error instanceof Error && !(error instanceof ApiError)
					? error.message
					: "Couldn't update the photo. Try again.",
			);
		} finally {
			setBusy(false);
		}
	};

	const choose = () => {
		setMenu(false);
		input.current?.click();
	};

	return (
		<div className="relative shrink-0">
			<button
				type="button"
				aria-label={hasPhoto ? "Change or remove photo" : "Add a photo"}
				title={hasPhoto ? "Change or remove photo" : "Add a photo"}
				disabled={busy}
				onClick={() => {
					haptic(6);
					if (hasPhoto) setMenu((open) => !open);
					else choose();
				}}
				className="pressable relative block rounded-full"
			>
				<UserAvatar
					user={user}
					size={68}
					className={cn(busy && "opacity-40")}
				/>
				{busy && (
					<LoaderCircle
						size={24}
						className="absolute inset-0 m-auto animate-spin text-ink"
					/>
				)}
				<span className="absolute -bottom-0.5 -right-0.5 grid h-[26px] w-[26px] place-items-center rounded-full border-[3px] border-surface bg-ink text-canvas">
					<Camera size={13} strokeWidth={2.4} />
				</span>
			</button>
			<input
				ref={input}
				type="file"
				accept="image/*"
				className="hidden"
				onChange={(event) => {
					const file = event.target.files?.[0];
					event.target.value = "";
					if (file)
						void run(
							async () => uploadPhoto(await preparePhoto(file)),
							"Photo updated",
						);
				}}
			/>
			{menu && (
				<>
					<button
						type="button"
						aria-label="Close menu"
						className="fixed inset-0 z-10 cursor-default"
						onClick={() => setMenu(false)}
					/>
					<div className="absolute left-0 top-[76px] z-20 w-[200px] overflow-hidden rounded-[18px] bg-chip shadow-lg animate-fade-in">
						<button
							type="button"
							onClick={choose}
							className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium text-ink hover:bg-line/40"
						>
							<ImageIcon size={17} className="text-ink-2" />
							Choose new photo
						</button>
						<div className="mx-4 h-px bg-line" />
						<button
							type="button"
							onClick={() => {
								setMenu(false);
								void run(removePhoto, "Photo removed");
							}}
							className="flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium text-expense hover:bg-line/40"
						>
							<Trash2 size={17} />
							Remove photo
						</button>
					</div>
				</>
			)}
		</div>
	);
}

function SyncRow({
	isOnline,
	pending,
}: {
	isOnline: boolean;
	pending: number;
}) {
	const [Icon, title, detail, tone]: [LucideIcon, string, string, string] =
		!isOnline
			? [
					WifiOff,
					"Offline",
					pending > 0 ? `${pending} waiting` : "No connection",
					"text-ink-2",
				]
			: pending > 0
				? [LoaderCircle, "Syncing", `${pending} to send`, "text-ink-2"]
				: [CircleCheck, "All synced", "", "text-income"];
	return (
		<div className="flex min-h-[56px] items-center gap-3.5 px-4 text-[16px] font-medium text-ink">
			<Icon
				className={cn(
					"h-[18px] w-[22px] shrink-0",
					tone,
					Icon === LoaderCircle && "animate-spin",
				)}
				strokeWidth={2.4}
			/>
			<span className="flex-1">{title}</span>
			<span className="text-ink-2">{detail}</span>
		</div>
	);
}

/** iOS system segmented control (grey track, white thumb). */
function SystemSegmented({
	value,
	onChange,
}: {
	value: Appearance;
	onChange: (value: Appearance) => void;
}) {
	const options: Appearance[] = ["system", "light", "dark"];
	return (
		<div className="flex w-[190px] shrink-0 rounded-[9px] bg-chip p-0.5">
			{options.map((o) => {
				const on = o === value;
				return (
					<button
						key={o}
						type="button"
						aria-pressed={on}
						onClick={() => {
							haptic(4);
							onChange(o);
						}}
						className={cn(
							"h-7 flex-1 rounded-[7px] text-[13px] capitalize transition-colors duration-200",
							on
								? "bg-surface font-semibold text-ink shadow-[0_3px_8px_rgb(0_0_0/0.12),0_3px_1px_rgb(0_0_0/0.04)]"
								: "font-medium text-ink-2 hover:text-ink",
						)}
					>
						{o}
					</button>
				);
			})}
		</div>
	);
}

// MARK: Rows

function Group({ children }: { children: ReactNode }) {
	return (
		<div className="overflow-hidden rounded-card bg-surface">{children}</div>
	);
}

function Divider() {
	return <div className="ml-[52px] h-px bg-line" />;
}

function Row({
	icon: Icon,
	minHeight,
	children,
}: {
	icon: LucideIcon;
	minHeight: number;
	children: ReactNode;
}) {
	return (
		<div
			className="flex items-center gap-3.5 px-4 text-[16px] font-medium text-ink"
			style={{ minHeight }}
		>
			<Icon
				className="h-[18px] w-[22px] shrink-0 text-ink-2"
				strokeWidth={2.2}
			/>
			{children}
		</div>
	);
}

function NavRow({
	icon: Icon,
	title,
	detail,
	onClick,
}: {
	icon: LucideIcon;
	title: string;
	detail?: string;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			className="flex min-h-[56px] w-full items-center gap-3.5 px-4 text-left text-[16px] font-medium text-ink transition-colors hover:bg-well/60 active:bg-well"
		>
			<Icon
				className="h-[18px] w-[22px] shrink-0 text-ink-2"
				strokeWidth={2.2}
			/>
			<span className="flex-1">{title}</span>
			{detail && <span className="text-ink-3">{detail}</span>}
			<ChevronRight className="h-4 w-4 shrink-0 text-ink-3" strokeWidth={2.6} />
		</button>
	);
}
