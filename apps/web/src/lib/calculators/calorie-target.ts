import { checkNumber, fail, hasErrors, ok, type Outcome } from './shared.ts';

/**
 * Calorie target by goal (M4-T3): a fixed, labelled adjustment to
 * maintenance intake. Lose = -500 kcal/day, gain = +300 kcal/day,
 * maintain = no change. A target below the 1200 kcal floor is
 * rejected rather than shown, because such intakes need supervision.
 */
export const CALORIE_TARGET_FORMULA_NAME =
	'Maintenance plus a fixed goal adjustment (lose -500, gain +300 kcal/day)';
export const CALORIE_TARGET_EXPLANATION =
	'The calorie target is maintenance adjusted for your goal: 500 kcal less a day to lose, 300 kcal more a day to gain, unchanged to maintain. Adjust by your real weight trend after a couple of weeks; the target is a starting point, not medical advice.';

export type CalorieGoal = 'lose' | 'maintain' | 'gain';

export const GOAL_ADJUSTMENTS_KCAL: Record<CalorieGoal, number> = {
	lose: -500,
	maintain: 0,
	gain: 300
};

export const MIN_CALORIE_TARGET_KCAL = 1200;

export interface CalorieTargetInput {
	maintenanceKcal: number;
	goal: CalorieGoal;
}

export interface CalorieTargetValue {
	maintenanceKcal: number;
	goal: CalorieGoal;
	adjustmentKcal: number;
	targetKcal: number;
}

export function calculateCalorieTarget(
	input: CalorieTargetInput
): Outcome<CalorieTargetValue> {
	const errors: Record<string, string> = {};
	checkNumber(errors, 'maintenanceKcal', 'Maintenance calories', input.maintenanceKcal, {
		above: 0,
		atMost: 20000
	});
	if (!(input.goal in GOAL_ADJUSTMENTS_KCAL)) {
		errors.goal = 'Choose lose weight, maintain, or gain weight.';
	}
	if (hasErrors(errors)) return fail(errors);

	const adjustmentKcal = GOAL_ADJUSTMENTS_KCAL[input.goal];
	const targetKcal = Math.round(input.maintenanceKcal + adjustmentKcal);
	if (targetKcal < MIN_CALORIE_TARGET_KCAL) {
		errors.maintenanceKcal =
			'That target is below ' +
			MIN_CALORIE_TARGET_KCAL +
			' kcal a day, which needs medical supervision. Raise maintenance or choose maintain.';
		return fail(errors);
	}
	return ok({
		maintenanceKcal: Math.round(input.maintenanceKcal),
		goal: input.goal,
		adjustmentKcal,
		targetKcal
	});
}