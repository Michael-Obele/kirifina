import { checkNumber, fail, hasErrors, ok, roundTo, type Outcome } from './shared.ts';

/**
 * Body mass index (M4-T3). Canonical inputs: weight kg, height cm.
 * BMI = kg / m^2. Categories use the standard cut points.
 */
export const BMI_FORMULA_NAME = 'BMI = weight (kg) / height (m) squared';
export const BMI_EXPLANATION =
	'BMI sorts weight for height into underweight, healthy, overweight and obese bands. It is a screening number only: it cannot tell muscle from fat, so a heavily muscled lifter can land in overweight with low body fat.';

export interface BmiInput {
	weightKg: number;
	heightCm: number;
}

export type BmiCategory = 'underweight' | 'healthy' | 'overweight' | 'obese';

export interface BmiValue {
	bmi: number;
	category: BmiCategory;
	categoryLabel: string;
	/** Weight range (kg) whose BMI falls in the healthy band at this height. */
	healthyWeightKg: { min: number; max: number };
}

// Boundaries are low-inclusive / high-exclusive, matching the category
// test below (raw < 18.5, raw < 25, raw < 30), so the labels and the
// healthy-weight range describe the same bands the test uses.
const CATEGORY_LABELS: Record<BmiCategory, string> = {
	underweight: 'Underweight (below 18.5)',
	healthy: 'Healthy range (18.5 to below 25)',
	overweight: 'Overweight (25 to below 30)',
	obese: 'Obese (30 and above)'
};

export function calculateBmi(input: BmiInput): Outcome<BmiValue> {
	const errors: Record<string, string> = {};
	checkNumber(errors, 'weightKg', 'Weight', input.weightKg, { above: 0, atMost: 1000 });
	checkNumber(errors, 'heightCm', 'Height', input.heightCm, {
		above: 0,
		atMost: 300
	});
	if (hasErrors(errors)) return fail(errors);

	const heightM = input.heightCm / 100;
	const raw = input.weightKg / (heightM * heightM);
	const category: BmiCategory =
		raw < 18.5 ? 'underweight' : raw < 25 ? 'healthy' : raw < 30 ? 'overweight' : 'obese';
	return ok({
		bmi: roundTo(raw, 2),
		category,
		categoryLabel: CATEGORY_LABELS[category],
		healthyWeightKg: {
			min: roundTo(18.5 * heightM * heightM, 2),
			// Highest 0.01 kg weight still below BMI 25 at this height:
			// the healthy band is BMI < 25, so the weight at exactly 25
			// already falls in the overweight band.
			max: roundTo(Math.floor(25 * heightM * heightM * 100 - 1e-9) / 100, 2)
		}
	});
}