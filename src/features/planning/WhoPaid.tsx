import { useMemo, useState } from "react";
import { Toggle } from "../../app/Composer";
import type { Category } from "../../models/category";
import { setSettleUp, settleNow, useHousehold } from "../../stores/household";
import { counts, transactionsIn, useLedger } from "../../stores/ledger";
import { haptic, toast } from "../../stores/toast";
import { Money, type MonthKey } from "../../ui/format";
import { Card } from "../../ui/kit";
import { Sheet } from "../../ui/Sheet";
import { UserAvatar } from "../../ui/UserAvatar";
import { errorText } from "../bank/store";

/** The month's expenses by payer, and the optional even settle-up. */
export default function WhoPaid({
	month,
	index,
}: {
	month: MonthKey;
	index: Map<string, Category>;
}) {
	const ledger = useLedger();
	const { members, settleUp, transfers } = useHousehold();
	const [confirm, setConfirm] = useState(false);
	const [busy, setBusy] = useState(false);

	const { byPayer, shared, total } = useMemo(() => {
		const byPayer = new Map<string, number>();
		let shared = 0;
		for (const t of transactionsIn(ledger, month)) {
			if (t.type !== "expense" || !counts(t, index)) continue;
			if (t.paidBy && members.some((m) => m.uid === t.paidBy))
				byPayer.set(t.paidBy, (byPayer.get(t.paidBy) ?? 0) + t.amount);
			else shared += t.amount;
		}
		const paid = [...byPayer.values()].reduce((a, b) => a + b, 0);
		return { byPayer, shared, total: paid + shared };
	}, [ledger, month, index, members]);

	if (members.length < 2 || !byPayer.size) return null;
	const name = (uid: string) =>
		members.find((m) => m.uid === uid)?.name ?? "Someone";

	const run = async (action: () => Promise<void>, done?: string) => {
		if (busy) return;
		setBusy(true);
		try {
			await action();
			haptic(10);
			if (done) toast.success(done);
		} catch (error) {
			toast.error(errorText(error));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Card className="flex flex-col gap-4 p-5">
			<h2 className="text-[17px] font-semibold text-ink">Who paid</h2>
			{members.map((m) => (
				<Payer
					key={m.uid}
					title={m.name}
					value={byPayer.get(m.uid) ?? 0}
					total={total}
					avatar={
						<UserAvatar
							user={{
								uid: m.uid,
								displayName: m.name,
								email: null,
								photoURL: m.photoURL,
							}}
							size={30}
						/>
					}
				/>
			))}
			{shared > 0 && (
				<Payer title="Shared or not set" value={shared} total={total} />
			)}

			<div className="h-px bg-line" />
			<div className="flex items-center justify-between gap-3">
				<span>
					<span className="block text-[15px] font-medium text-ink">
						Split expenses evenly
					</span>
					<span className="block text-[12px] font-medium text-ink-3">
						Counts from when you turn it on; shared ones stay out
					</span>
				</span>
				<Toggle
					on={settleUp}
					label="Split expenses evenly"
					onChange={(on) => void run(() => setSettleUp(on))}
				/>
			</div>
			{settleUp &&
				(transfers.length ? (
					<>
						{transfers.map((t) => (
							<p
								key={t.from + t.to}
								className="text-[17px] font-semibold text-ink"
							>
								{name(t.from)} owes {name(t.to)}{" "}
								<span className="num">{Money.format(t.amount)}</span>
							</p>
						))}
						<button
							type="button"
							disabled={busy}
							onClick={() => setConfirm(true)}
							className="pressable h-11 rounded-full bg-well text-[15px] font-semibold text-ink"
						>
							Mark as settled
						</button>
					</>
				) : (
					<p className="text-[15px] font-semibold text-income">You're even</p>
				))}

			<Sheet open={confirm} onOpenChange={setConfirm} title="Mark as settled?">
				<div className="flex flex-col gap-2.5 px-5 pb-[max(20px,env(safe-area-inset-bottom))] pt-2 text-center">
					<p className="text-[17px] font-semibold text-ink">Mark as settled?</p>
					<p className="text-[14px] text-ink-2">
						The count starts again from zero for everyone. No money moves and no
						transaction changes.
					</p>
					<button
						type="button"
						onClick={() => {
							setConfirm(false);
							void run(settleNow, "Settled");
						}}
						className="pressable mt-2 h-[54px] rounded-full bg-lime text-[17px] font-semibold text-on-lime"
					>
						Mark as settled
					</button>
					<button
						type="button"
						onClick={() => setConfirm(false)}
						className="pressable h-[54px] rounded-full text-[17px] font-semibold text-ink"
					>
						Cancel
					</button>
				</div>
			</Sheet>
		</Card>
	);
}

function Payer({
	title,
	value,
	total,
	avatar,
}: {
	title: string;
	value: number;
	total: number;
	avatar?: React.ReactNode;
}) {
	const share = total > 0 ? value / total : 0;
	return (
		<div className="flex items-center gap-3">
			{avatar ?? <span className="h-[30px] w-[30px] rounded-full bg-chip" />}
			<span className="min-w-0 flex-1">
				<span className="flex justify-between gap-3 text-[15px]">
					<span className="truncate font-medium text-ink">{title}</span>
					<span className="num shrink-0 font-semibold text-ink">
						{Money.format(value)}{" "}
						<span className="text-[12px] font-medium text-ink-3">
							{Money.percent(share)}
						</span>
					</span>
				</span>
				<span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-well">
					<span
						className={
							avatar
								? "block h-full rounded-full bg-lime"
								: "block h-full rounded-full bg-ink-3"
						}
						style={{ width: `${share * 100}%` }}
					/>
				</span>
			</span>
		</div>
	);
}
