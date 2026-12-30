/**
 * Recurring catch-up, on the server.
 *
 * Used to run only in the browser (`src/services/recurring.ts`) when someone
 * opened the Family page, so months went missing if nobody did, and two
 * clients opening at once could both generate the same month. Here each
 * template is handled in its own transaction with the row locked, so the
 * scheduler, the web app and the iOS app can all ask for a run and a month is
 * still generated exactly once. `lastPeriod` stays the idempotency guard.
 */
import { eq } from "drizzle-orm";
import { db } from "../db/client";
import { recurring, transactions } from "../db/schema";
import { newId } from "./id";
import { duePeriods } from "./periods";
import { publish } from "./realtime";

const HOUR_MS = 60 * 60 * 1000;

/** Generates every transaction due; returns how many were created. */
export const runRecurring = async (): Promise<number> => {
	const templates = await db
		.select({ id: recurring.id })
		.from(recurring)
		.where(eq(recurring.active, true));

	let created = 0;
	for (const { id } of templates) {
		created += await db.transaction(async (tx) => {
			const [template] = await tx
				.select()
				.from(recurring)
				.where(eq(recurring.id, id))
				.for("update");
			if (!template?.active) return 0;

			const due = duePeriods(template);
			if (!due.length) return 0;

			await tx.insert(transactions).values(
				due.map((entry) => ({
					id: newId(),
					date: entry.date,
					month: entry.month,
					year: entry.year,
					amount: template.amount,
					description: template.description,
					categoryId: template.categoryId,
					type: template.type,
					tagId: template.tagId,
					recurringId: template.id,
					paidBy: template.paidBy,
					createdAt: Date.now(),
				})),
			);
			await tx
				.update(recurring)
				.set({ lastPeriod: due[due.length - 1].period })
				.where(eq(recurring.id, template.id));
			return due.length;
		});
	}

	if (created) {
		publish("transactions", "create");
		publish("recurring", "update");
	}
	return created;
};

/** Hourly, so a template due today is created soon after midnight. */
export const startRecurringScheduler = () => {
	const tick = () =>
		runRecurring()
			.then((created) => {
				if (created)
					console.log(`recurring: ${created} transaction(s) created`);
			})
			.catch((error) => console.error("recurring run failed", error));
	setTimeout(tick, 5_000);
	setInterval(tick, HOUR_MS);
};
