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

// Boundaries are low-inclusive / high-exclusive and are applied to the
// rounded BMI that is displayed (rounded < 18.5, rounded < 25,
// rounded < 30), so a value shown as 25.00 is not labelled healthy.
// The healthy-weight range below uses the same rounded boundary.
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
	const bmi = roundTo(raw, 2);
	const category: BmiCategory =
		bmi < 18.5 ? 'underweight' : bmi < 25 ? 'healthy' : bmi < 30 ? 'overweight' : 'obese';
	return ok({
		bmi,
		category,
		categoryLabel: CATEGORY_LABELS[category],
		healthyWeightKg: {
			// Lowest 0.01 kg weight whose rounded BMI reaches 18.5: a raw
			// BMI of 18.495 or more rounds to 18.50 and is healthy above.
			min: roundTo(Math.ceil((18.5 - 0.005) * heightM * heightM * 100 - 1e-9) / 100, 2),
			// Highest 0.01 kg weight whose rounded BMI is still below 25
			// at this height: a raw BMI of 24.995 or more rounds to 25.00
			// and is categorised overweight above, so it is not healthy.
			max: roundTo(Math.floor((25 - 0.005) * heightM * heightM * 100 - 1e-9) / 100, 2)
		}
	});
}