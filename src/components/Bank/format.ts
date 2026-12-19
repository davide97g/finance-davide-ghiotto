import { ApiError } from "../../api/http";

export const card =
	"rounded-2xl bg-card/70 backdrop-blur-sm border border-card/80 shadow-sm overflow-hidden";
export const label =
	"text-[11px] font-medium text-muted-foreground uppercase tracking-wide";

/** Italian format with a separator from the thousands on (`9.254,67 €`). */
export const money = (amount: number, currency = "EUR") =>
	new Intl.NumberFormat("it-IT", {
		style: "currency",
		currency,
		// Italian only groups from five digits by default.
		useGrouping: "always" as unknown as boolean,
	}).format(amount);

export const shortDate = (iso: string) =>
	new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

export const ago = (iso: string | null) => {
	if (!iso) return "never";
	const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
	if (minutes < 60) return `${minutes} min ago`;
	const hours = Math.round(minutes / 60);
	if (hours < 48) return `${hours} h ago`;
	return `${Math.round(hours / 24)} days ago`;
};

export const errorText = (error: unknown) => {
	if (error instanceof ApiError) {
		const detail = error.body?.detail ?? error.body?.error;
		return typeof detail === "string" ? detail : error.message;
	}
	return error instanceof Error ? error.message : String(error);
};
