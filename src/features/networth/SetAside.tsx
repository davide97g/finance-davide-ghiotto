import { ChevronLeft, PiggyBank, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { create } from "zustand";
import { api } from "../../api/http";
import { onCollectionChange } from "../../api/realtime";
import { Keypad, Toggle } from "../../app/Composer";
import { makeId } from "../../lib/outbox";
import { cn } from "../../lib/utils";
import { haptic, toast } from "../../stores/toast";
import { Dates, Money, Month } from "../../ui/format";
import { Card, PrimaryButton, RoundIcon } from "../../ui/kit";

/**
 * Goals with money set aside by hand (`settings/goals`), next to the one net
 * worth goal in `settings/goal`, which stays as it is.
 */
export interface Pot {
	id: string;
	label: string;
	amount: number;
	saved: number;
	date?: string;
}

const usePots = create<{ goals: Pot[]; loaded: boolean }>(() => ({
	goals: [],
	loaded: false,
}));

const load = async () => {
	try {
		const value = await api.get<{ goals?: Pot[] } | null>("/settings/goals");
		usePots.setState({ goals: value?.goals ?? [], loaded: true });
	} catch (error) {
		console.error("failed to read the goals", error);
	}
};

const save = async (goals: Pot[]) => {
	const previous = usePots.getState().goals;
	usePots.setState({ goals });
	try {
		await api.put("/settings/goals", { goals });
		return true;
	} catch {
		usePots.setState({ goals: previous });
		toast.error("Couldn't save the goal.");
		return false;
	}
};

/** Over the months left, the current one included; none once the date is past. */
const perMonth = (pot: Pot) => {
	if (!pot.date) return null;
	const end = Month.of(Dates.parse(pot.date));
	const now = Month.current();
	const months = (end.year - now.year) * 12 + end.month - now.month + 1;
	return months > 0 ? (pot.amount - pot.saved) / months : null;
};

export function SetAsideCard({
	onEdit,
}: {
	onEdit: (pot: Pot | null) => void;
}) {
	const { goals, loaded } = usePots();
	useEffect(() => {
		void load();
		return onCollectionChange("settings", () => void load());
	}, []);
	const total = goals.reduce((sum, g) => sum + g.saved, 0);
	return (
		<Card className="flex flex-col gap-4 p-5">
			<div className="flex items-center justify-between gap-3">
				<h2 className="text-[20px] font-semibold text-ink">Set aside</h2>
				{total > 0 && (
					<span className="num text-[15px] font-semibold text-ink">
						{Money.compact(total)}
					</span>
				)}
			</div>
			{loaded && goals.length === 0 && (
				<p className="text-[14px] text-ink-2">
					A holiday, a new car, an emergency fund: give each its own target and
					note what you've put aside.
				</p>
			)}
			{goals.map((pot) => {
				const done = pot.saved >= pot.amount;
				const monthly = perMonth(pot);
				return (
					<button
						key={pot.id}
						type="button"
						onClick={() => {
							haptic(5);
							onEdit(pot);
						}}
						className="pressable flex flex-col gap-1.5 text-left"
					>
						<span className="flex w-full justify-between gap-3">
							<span className="truncate text-[15px] font-semibold text-ink">
								{pot.label}
							</span>
							<span className="num shrink-0 text-[14px] font-medium text-ink-2">
								{Money.compact(pot.saved)} of {Money.compact(pot.amount)}
							</span>
						</span>
						<span className="block h-2 w-full overflow-hidden rounded-full bg-well">
							<span
								className="block h-full rounded-full bg-lime transition-[width] duration-500"
								style={{
									width: `${Math.min(pot.saved / pot.amount, 1) * 100}%`,
								}}
							/>
						</span>
						{(done || monthly !== null) && (
							<span
								className={cn(
									"num text-[12px] font-medium",
									done ? "text-income" : "text-ink-3",
								)}
							>
								{done
									? "Reached"
									: `${Money.compact(Math.ceil(monthly ?? 0))} / month until ${Month.title(Month.of(Dates.parse(pot.date ?? "")))}`}
							</span>
						)}
					</button>
				);
			})}
			<button
				type="button"
				onClick={() => {
					haptic(5);
					onEdit(null);
				}}
				className="pressable flex h-11 items-center justify-center gap-2 rounded-full bg-well text-[15px] font-semibold text-ink"
			>
				<Plus className="h-4 w-4" strokeWidth={2.6} />
				Add a goal
			</button>
		</Card>
	);
}

/** Digits and one comma, two decimals. */
const clean = (text: string) => {
	const [whole, ...rest] = text
		.replace(/\./g, ",")
		.replace(/[^\d,]/g, "")
		.split(",");
	return rest.length
		? `${whole.slice(0, 8)},${rest.join("").slice(0, 2)}`
		: whole.slice(0, 8);
};

export function SetAsideEditor({
	pot,
	onDone,
}: {
	pot: Pot | null;
	onDone: () => void;
}) {
	const [label, setLabel] = useState(pot?.label ?? "");
	const [amount, setAmount] = useState(pot ? Keypad.text(pot.amount) : "");
	const [saved, setSaved] = useState(pot ? Keypad.text(pot.saved) : "");
	const [dated, setDated] = useState(!!pot?.date);
	const [date, setDate] = useState(
		pot?.date ??
			Dates.iso(new Date(new Date().setFullYear(new Date().getFullYear() + 1))),
	);
	const [busy, setBusy] = useState(false);
	const target = Keypad.value(amount);
	const { goals } = usePots.getState();

	const commit = async (next: Pot[], done: string) => {
		setBusy(true);
		const ok = await save(next);
		setBusy(false);
		if (!ok) return;
		haptic(10);
		toast.success(done);
		onDone();
	};
	const submit = () => {
		const next: Pot = {
			id: pot?.id ?? makeId(),
			label: label.trim(),
			amount: target,
			saved: Keypad.value(saved),
			...(dated && date ? { date } : {}),
		};
		void commit(
			pot ? goals.map((g) => (g.id === pot.id ? next : g)) : [...goals, next],
			"Goal saved",
		);
	};

	const field =
		"min-w-0 flex-1 bg-transparent text-right text-[16px] font-medium text-ink outline-none placeholder:text-ink-3";
	return (
		<div className="flex min-h-0 flex-1 flex-col text-left animate-fade-in">
			<div className="flex items-center gap-3 px-5 pt-3">
				<RoundIcon icon={ChevronLeft} size={44} label="Back" onClick={onDone} />
				<h1 className="text-[17px] font-semibold text-ink">
					{pot ? "Edit goal" : "New goal"}
				</h1>
			</div>
			<div className="flex-1 space-y-4 overflow-y-auto px-5 pb-6 pt-4">
				<div className="divide-y divide-line rounded-card bg-surface px-[18px]">
					<label className="flex h-14 items-center gap-3 text-[16px] text-ink-2">
						Name
						<input
							value={label}
							onChange={(e) => setLabel(e.target.value)}
							placeholder="Holiday"
							className={field}
						/>
					</label>
					<label className="flex h-14 items-center gap-3 text-[16px] text-ink-2">
						Target
						<input
							inputMode="decimal"
							value={amount}
							onChange={(e) => setAmount(clean(e.target.value))}
							placeholder="0"
							className={cn(field, "num")}
						/>
						<span className="text-ink-3">€</span>
					</label>
					<label className="flex h-14 items-center gap-3 text-[16px] text-ink-2">
						Set aside so far
						<input
							inputMode="decimal"
							value={saved}
							onChange={(e) => setSaved(clean(e.target.value))}
							placeholder="0"
							className={cn(field, "num")}
						/>
						<span className="text-ink-3">€</span>
					</label>
					<div className="flex h-14 items-center justify-between text-[16px] text-ink-2">
						Target date
						<Toggle on={dated} onChange={setDated} label="Target date" />
					</div>
					{dated && (
						<div className="py-3">
							<input
								type="date"
								aria-label="Target date"
								value={date}
								min={Dates.iso(new Date())}
								onChange={(e) => setDate(e.target.value)}
								className="h-11 w-full rounded-full bg-well px-4 text-[16px] font-medium text-ink outline-none focus:ring-2 focus:ring-lime"
							/>
						</div>
					)}
				</div>
				<p className="flex items-start gap-2 text-[13px] text-ink-2">
					<PiggyBank className="mt-px h-4 w-4 shrink-0" strokeWidth={2.2} />
					Only a note: no money moves between your accounts.
				</p>
				{pot && (
					<button
						type="button"
						disabled={busy}
						onClick={() =>
							void commit(
								goals.filter((g) => g.id !== pot.id),
								"Goal removed",
							)
						}
						className="pressable h-[50px] w-full text-[16px] font-semibold text-expense"
					>
						Remove goal
					</button>
				)}
			</div>
			<div className="shrink-0 px-5 pb-[max(8px,env(safe-area-inset-bottom))] pt-2">
				<PrimaryButton
					disabled={!label.trim() || target <= 0 || busy}
					onClick={submit}
				>
					Save goal
				</PrimaryButton>
			</div>
		</div>
	);
}
