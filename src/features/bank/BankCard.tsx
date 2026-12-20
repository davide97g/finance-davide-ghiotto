import { AlertCircle, ChevronRight } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { haptic } from "../../stores/toast";
import { Money } from "../../ui/format";
import {
	BankName,
	banksOf,
	consentWarnings,
	euroBalance,
	useBankStatus,
} from "./store";

/**
 * Home: bank balance and what's waiting in the inbox. Hidden when the server
 * has no bank feeds or no account is linked yet (`BankCard` in BankView.swift).
 */
export default function BankCard() {
	const navigate = useNavigate();
	const { availability, status } = useBankStatus();

	if (availability !== "on" || !status || status.accounts.length === 0)
		return null;

	const banks = banksOf(status).slice(0, 3);
	const warned = consentWarnings(status).length > 0;

	return (
		<button
			type="button"
			onClick={() => {
				haptic(6);
				navigate("/bank");
			}}
			className="pressable flex w-full items-center gap-3.5 rounded-card bg-surface p-4 text-left animate-fade-in"
		>
			<span className="flex shrink-0">
				{banks.map((name, i) => (
					<span
						key={name}
						className="grid h-[34px] w-[34px] place-items-center rounded-full text-[14px] font-bold text-white ring-2 ring-surface"
						style={{
							background: BankName.color(name),
							marginLeft: i === 0 ? 0 : -10,
						}}
						aria-hidden
					>
						{BankName.initial(name)}
					</span>
				))}
			</span>
			<span className="min-w-0 flex-1">
				<span className="block text-[13px] font-medium text-ink-2">
					In the bank
				</span>
				<span className="num block truncate text-[20px] font-semibold text-ink">
					{Money.format(euroBalance(status))}
				</span>
			</span>
			{status.inbox > 0 ? (
				<span className="flex h-[30px] shrink-0 items-center whitespace-nowrap rounded-full bg-lime px-3 text-[13px] font-bold text-on-lime">
					{status.inbox} to review
				</span>
			) : warned ? (
				<AlertCircle
					className="h-5 w-5 shrink-0 fill-warn text-surface"
					strokeWidth={2.4}
					aria-label="Bank access needs renewing"
				/>
			) : null}
			<ChevronRight
				className="h-4 w-4 shrink-0 text-ink-3"
				strokeWidth={2.6}
				aria-hidden
			/>
		</button>
	);
}
