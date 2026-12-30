import { Trash2, Wand2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Bank, type BankRule, type BankStatus } from "../../api/bank";
import { accountLabel, errorText } from "../../features/bank/store";
import { useCategoryStore } from "../../stores/category";
import { useHousehold } from "../../stores/household";
import { haptic, toast } from "../../stores/toast";
import { categoryTitle } from "../../ui/format";

/** What the inbox does on its own, listed so it can be undone. */
export function RulesCard() {
	const [rules, setRules] = useState<BankRule[] | null>(null);
	const categories = useCategoryStore((s) => s.categories);

	useEffect(() => {
		Bank.rules()
			.then(setRules)
			.catch((error) => console.error("failed to read the rules", error));
	}, []);

	const remove = async (rule: BankRule) => {
		try {
			await Bank.deleteRule(rule.id);
			haptic(8);
			setRules((r) => r?.filter((x) => x.id !== rule.id) ?? null);
			toast.info("Rule removed. What it already did stays.");
		} catch (error) {
			toast.error(errorText(error));
		}
	};

	return (
		<section className="rounded-card bg-surface p-4">
			<p className="flex items-center gap-2 text-[16px] font-semibold text-ink">
				<Wand2 className="h-4 w-4 text-ink-2" strokeWidth={2.4} />
				Rules
			</p>
			<p className="mt-0.5 text-[13px] text-ink-2">
				Turn on “Always do this” while reviewing a movement to add one.
			</p>
			{rules?.map((rule) => (
				<div
					key={rule.id}
					className="mt-1 flex items-center gap-3 border-t border-line pt-2.5"
				>
					<span className="min-w-0 flex-1">
						<span className="block truncate text-[15px] font-medium text-ink">
							{rule.pattern}
						</span>
						<span className="block truncate text-[12px] font-medium text-ink-3">
							{rule.action === "dismiss"
								? "Dismisses"
								: `Imports as ${categoryTitle(categories.find((c) => c.id === rule.category)) || "—"}`}
						</span>
					</span>
					<button
						type="button"
						aria-label={`Remove the rule for ${rule.pattern}`}
						onClick={() => void remove(rule)}
						className="pressable grid h-9 w-9 shrink-0 place-items-center rounded-full bg-well text-ink-2 hover:text-expense"
					>
						<Trash2 className="h-4 w-4" strokeWidth={2.2} />
					</button>
				</div>
			))}
		</section>
	);
}

/** The owner becomes the payer of what is imported from the account. */
export function OwnersCard({
	status,
	onChanged,
}: {
	status: BankStatus;
	onChanged: () => void;
}) {
	const members = useHousehold((s) => s.members);
	if (members.length < 2 || !status.accounts.length) return null;

	const assign = async (id: string, owner: string) => {
		try {
			await Bank.setAccountOwner(id, owner || null);
			haptic(6);
			onChanged();
		} catch (error) {
			toast.error(errorText(error));
		}
	};

	return (
		<section className="rounded-card bg-surface p-4">
			<p className="text-[16px] font-semibold text-ink">Whose account</p>
			<p className="mt-0.5 text-[13px] text-ink-2">
				Imports from it count as paid by them.
			</p>
			{status.accounts.map((account) => (
				<label
					key={account.id}
					className="mt-1 flex items-center justify-between gap-3 border-t border-line pt-2.5"
				>
					<span className="min-w-0 truncate text-[15px] font-medium text-ink">
						{account.name ?? "Account"}{" "}
						<span className="text-ink-3">{accountLabel(account)}</span>
					</span>
					<select
						value={account.ownerId ?? ""}
						onChange={(e) => void assign(account.id, e.target.value)}
						className="h-9 shrink-0 rounded-full bg-well px-3 text-[14px] font-semibold text-ink outline-none"
					>
						<option value="">Shared</option>
						{members.map((m) => (
							<option key={m.uid} value={m.uid}>
								{m.name}
							</option>
						))}
					</select>
				</label>
			))}
		</section>
	);
}
