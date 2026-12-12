import { checkNumber, fail, hasErrors, ok, roundTo, type Outcome } from './shared.ts';

/**
 * Percentage-of-max load table (M4-T3). Canonical input is the max
 * load in kilograms; each row is percent x max.
 */
export const PERCENTAGE_TABLE_FORMULA_NAME = 'Load = percentage x one-rep max';
export const PERCENTAGE_TABLE_EXPLANATION =
	'Each row is a share of your one-rep max: the load to lift for work at that intensity. The table is arithmetic only; it does not tell you how many reps that load allows, which depends on the lift and the day.';

export const PERCENTAGE_TABLE_STEPS = [50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100] as const;

export interface PercentageTableInput {
	maxLoadKg: number;
}

export interface PercentageTableRow {
	percent: number;
	loadKg: number;
}

export interface PercentageTableValue {
	maxLoadKg: number;
	rows: PercentageTableRow[];
}

export function calculatePercentageTable(
	input: PercentageTableInput
): Outcome<PercentageTableValue> {
	const errors: Record<string, string> = {};
	checkNumber(errors, 'maxLoadKg', 'One-rep max load', input.maxLoadKg, {
		above: 0,
		atMost: 2000
	});
	if (hasErrors(errors)) return fail(errors);
	return ok({
		maxLoadKg: input.maxLoadKg,
		rows: PERCENTAGE_TABLE_STEPS.map((percent) => ({
			percent,
			loadKg: roundTo((input.maxLoadKg * percent) / 100, 2)
		}))
	});
}