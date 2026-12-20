import { Calendar, WandSparkles, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Keypad, useCategoriesFor } from "../../app/Composer";
import { useCategoryStore } from "../../stores/category";
import {
	budgetUsage,
	ensureYear,
	setBudgets,
	TOTAL_KEY,
	useLedger,
} from "../../stores/ledger";
import { haptic, toast } from "../../stores/toast";
import { ui, useUi } from "../../stores/ui";
import { categoryTitle, Money, Month, type MonthKey } from "../../ui/format";
import { CategoryAvatar, PrimaryButton, RoundIcon } from "../../ui/kit";
import { Sheet } from "../../ui/Sheet";

/**
 * Editor from `ios/Finance/Features/BudgetsView.swift`: a monthly limit for
 * the whole month and per expense category, shared through
 * `settings/budgets`.
 */
export default function BudgetsSheet() {
	const open = useUi((s) => s.budgetsOpen);
	return (
		<Sheet
			open={open}
			onOpenChange={(value) => ui.openBudgets(value)}
			title="Budgets"
			height="large"
		>
			{open && <BudgetsEditor />}
		</Sheet>
	);
}

/** The three full months before the current one. */
function lastThreeMonths(): MonthKey[] {
	const out: MonthKey[] = [];
	let month = Month.previous(Month.current());
	for (let i = 0; i < 3; i++) {
		out.push(month);
		month = Month.previous(month);
	}
	return out;
}

const roundUp = (value: number) => {
	const step = value >= 500 ? 50 : 10;
	return Math.ceil(value / step) * step;
};

/** Digits and one comma; up to 7 whole digits and 2 decimals. */
function clean(text: string) {
	const allowed = text.replace(/\./g, ",").replace(/[^\d,]/g, "");
	const [whole, ...rest] = allowed.split(",");
	if (rest.length === 0) return allowed.slice(0, 7);
	return `${whole.slice(0, 7)},${rest.join("").slice(0, 2)}`;
}

const averageText = (value?: number) =>
	value && value > 0
		? `Avg ${Money.compact(value)} / month`
		: "No spending lately";

function BudgetsEditor() {
	const limits = useLedger((s) => s.budgets.limits);
	const byYear = useLedger((s) => s.byYear);
	const hidden = useLedger((s) => s.hidden);
	const all = useCategoryStore((s) => s.categories);
	const expense = useCategoriesFor("expense");
	const categories = useMemo(
		() => expense.filter((c) => !c.excludeFromBudget),
		[expense],
	);
	const [drafts, setDrafts] = useState<Record<string, string>>(() =>
		Object.fromEntries(
			Object.entries(limits).map(([key, value]) => [key, Keypad.text(value)]),
		),
	);

	useEffect(() => {
		for (const m of lastThreeMonths()) ensureYear(m.year);
	}, []);

	// biome-ignore lint/correctness/useExhaustiveDependencies: byYear, hidden and categories are what budgetUsage reads through getState().
	const averages = useMemo(() => {
		const sums: Record<string, number> = {};
		for (const m of lastThreeMonths())
			for (const [key, value] of Object.entries(
				budgetUsage(useLedger.getState(), m),
			))
				sums[key] = (sums[key] ?? 0) + value;
		return Object.fromEntries(
			Object.entries(sums).map(([key, value]) => [key, value / 3]),
		);
	}, [byYear, hidden, all]);

	const fill = () => {
		haptic(6);
		setDrafts((current) => {
			const next = { ...current };
			for (const key of [...categories.map((c) => c.id), TOTAL_KEY]) {
				const avg = averages[key];
				if (!(next[key] ?? "") && avg > 0)
					next[key] = Keypad.text(roundUp(avg));
			}
			return next;
		});
	};

	const save = () => {
		const next: Record<string, number> = {};
		for (const [key, text] of Object.entries(drafts)) {
			const value = Keypad.value(text);
			if (value > 0) next[key] = value;
		}
		void setBudgets(next).catch(() => {
			// setBudgets rolled back and showed the error.
		});
		haptic(10);
		toast.success(
			Object.keys(next).length === 0 ? "Budgets cleared" : "Budgets saved",
		);
		ui.openBudgets(false);
	};

	const setDraft = (key: string) => (text: string) =>
		setDrafts((current) => ({ ...current, [key]: clean(text) }));

	return (
		<div className="flex min-h-0 flex-1 flex-col text-left animate-fade-in">
			<div className="px-5 pt-3">
				<RoundIcon
					icon={X}
					size={44}
					label="Close"
					onClick={() => ui.openBudgets(false)}
				/>
			</div>
			<div className="flex-1 space-y-4 overflow-y-auto px-5 pb-6">
				<h1 className="pt-2 text-[34px] font-bold tracking-[-0.4px] text-ink">
					Budgets
				</h1>
				<div className="space-y-1.5">
					<p className="text-[14px] text-ink-2">
						Set a monthly limit and Finance tells you at 80% and when you go
						over.
					</p>
					<button
						type="button"
						onClick={fill}
						className="pressable flex items-center gap-1.5 pt-1 text-left text-[14px] font-semibold text-violet"
					>
						<WandSparkles className="h-4 w-4 shrink-0" strokeWidth={2.4} />
						Fill empty ones with my 3-month average
					</button>
				</div>

				<div className="rounded-card bg-surface">
					<Row
						title="Whole month"
						subtitle={averageText(averages[TOTAL_KEY])}
						value={drafts[TOTAL_KEY] ?? ""}
						onChange={setDraft(TOTAL_KEY)}
						leading={
							<span className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-full bg-lime-soft text-lime-ink">
								<Calendar className="h-4 w-4" strokeWidth={2.4} />
							</span>
						}
					/>
				</div>

				{categories.length > 0 && (
					<div className="rounded-card bg-surface">
						{categories.map((category, i) => (
							<div key={category.id}>
								{i > 0 && <div className="ml-[72px] h-px bg-line" />}
								<Row
									title={categoryTitle(category)}
									subtitle={averageText(averages[category.id])}
									value={drafts[category.id] ?? ""}
									onChange={setDraft(category.id)}
									leading={<CategoryAvatar category={category} size={42} />}
								/>
							</div>
						))}
					</div>
				)}
			</div>
			<div className="shrink-0 px-5 pb-[max(8px,env(safe-area-inset-bottom))] pt-2">
				<PrimaryButton onClick={save}>Save budgets</PrimaryButton>
			</div>
		</div>
	);
}

function Row({
	title,
	subtitle,
	value,
	onChange,
	leading,
}: {
	title: string;
	subtitle: string;
	value: string;
	onChange: (text: string) => void;
	leading: ReactNode;
}) {
	return (
		<div className="flex items-center gap-3.5 px-4 py-2.5">
			{leading}
			<div className="min-w-0 flex-1 space-y-0.5">
				<p className="truncate text-[15px] font-semibold text-ink">{title}</p>
				<p className="truncate text-[12px] font-medium text-ink-2">
					{subtitle}
				</p>
			</div>
			<label className="num ml-2 flex h-10 shrink-0 cursor-text items-center gap-1 rounded-full bg-well px-3 text-[17px] font-semibold focus-within:ring-2 focus-within:ring-lime">
				<span className="text-ink-3">€</span>
				<input
					type="text"
					inputMode="decimal"
					enterKeyHint="done"
					autoComplete="off"
					aria-label={`${title} budget`}
					placeholder="—"
					value={value}
					onChange={(e) => onChange(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === "Enter") e.currentTarget.blur();
					}}
					className="w-[84px] bg-transparent text-right text-ink outline-none placeholder:text-ink-3"
				/>
			</label>
		</div>
	);
}
