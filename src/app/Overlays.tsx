import BudgetsSheet from "../features/budgets/BudgetsSheet";
import ProfileSheet from "../features/profile/ProfileSheet";

/** Sheets any tab can open (iOS presents these from the root). */
export default function Overlays() {
	return (
		<>
			<ProfileSheet />
			<BudgetsSheet />
		</>
	);
}
