import { checkNumber, fail, hasErrors, ok, type Outcome } from './shared.ts';

/**
 * Maintenance calories (M4-T3): Mifflin-St Jeor basal metabolic rate
 * scaled by an activity multiplier. Canonical inputs: weight kg,
 * height cm, age years.
 * - Men:   BMR = 10w + 6.25h - 5a + 5
 * - Women: BMR = 10w + 6.25h - 5a - 161
 */
export const MAINTENANCE_FORMULA_NAME = 'Mifflin-St Jeor BMR x activity multiplier';
export const MAINTENANCE_EXPLANATION =
	'Maintenance calories are the intake estimated to hold your weight steady: what your body burns at rest (BMR), scaled by how active you are. It is a starting estimate; compare against a couple of weeks of actual weight trend and adjust.';

export type MaintenanceSex = 'male' | 'female';
export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'active' | 'athlete';

export const ACTIVITY_MULTIPLIERS: Record<ActivityLevel, number> = {
	sedentary: 1.2,
	light: 1.375,
	moderate: 1.55,
	active: 1.725,
	athlete: 1.9
};

export const ACTIVITY_LABELS: Record<ActivityLevel, string> = {
	sedentary: 'Sedentary (desk work, little exercise)',
	light: 'Light (easy training 1-3 days a week)',
	moderate: 'Moderate (training 3-5 days a week)',
	active: 'Active (hard training 6-7 days a week)',
	athlete: 'Athlete (very hard training, physical job)'
};

export interface MaintenanceInput {
	sex: MaintenanceSex;
	weightKg: number;
	heightCm: number;
	ageYears: number;
	activity: ActivityLevel;
}

export interface MaintenanceValue {
	bmrKcal: number;
	maintenanceKcal: number;
	activity: ActivityLevel;
	multiplier: number;
}

export function calculateMaintenanceCalories(
	input: MaintenanceInput
): Outcome<MaintenanceValue> {
	const errors: Record<string, string> = {};
	if (input.sex !== 'male' && input.sex !== 'female') {
		errors.sex = 'Choose male or female; the BMR formulas differ.';
	}
	checkNumber(errors, 'weightKg', 'Weight', input.weightKg, { above: 0, atMost: 1000 });
	checkNumber(errors, 'heightCm', 'Height', input.heightCm, { above: 0, atMost: 300 });
	checkNumber(errors, 'ageYears', 'Age', input.ageYears, {
		atLeast: 10,
		atMost: 100,
		integer: true
	});
	if (!(input.activity in ACTIVITY_MULTIPLIERS)) {
		errors.activity = 'Choose an activity level.';
	}
	if (hasErrors(errors)) return fail(errors);

	const base = 10 * input.weightKg + 6.25 * input.heightCm - 5 * input.ageYears;
	const bmr = input.sex === 'male' ? base + 5 : base - 161;
	// Extreme-but-individually-valid inputs (tiny weight with great age,
	// huge weight and height) can make the formula non-positive or
	// absurd. Reject those combinations instead of showing a negative
	// or impossible BMR; the error sits under Weight as the field whose
	// combination with height and age produced it.
	if (!(bmr > 0) || bmr < 500) {
		errors.weightKg =
			'These weight, height and age values give an implausibly low basal metabolic rate. Check the three values and try again.';
		return fail(errors);
	}
	if (bmr > 6000) {
		errors.weightKg =
			'These weight, height and age values give an implausibly high basal metabolic rate. Check the three values and try again.';
		return fail(errors);
	}
	const multiplier = ACTIVITY_MULTIPLIERS[input.activity];
	return ok({
		bmrKcal: Math.round(bmr),
		maintenanceKcal: Math.round(bmr * multiplier),
		activity: input.activity,
		multiplier
	});
}