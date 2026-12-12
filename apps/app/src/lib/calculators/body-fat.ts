import { checkNumber, fail, hasErrors, ok, roundTo, type Outcome } from './shared.ts';

/**
 * Body-fat estimate by the US Navy circumference (tape) method
 * (M4-T3). Canonical inputs are centimetres; the published method
 * works in inches and base-10 logarithms:
 * - Men:   86.010 x log10(waist - neck) - 70.041 x log10(height) + 36.76
 * - Women: 163.205 x log10(waist + hip - neck) - 97.684 x log10(height) - 78.387
 * Waist is measured at the navel for men and at the narrowest point
 * for women. Results outside a plausible band are rejected as a
 * measurement error rather than shown.
 */
export const BODY_FAT_FORMULA_NAME = 'US Navy tape method (log10 of circumferences)';
export const BODY_FAT_EXPLANATION =
	'Body fat by tape estimates the share of your weight that is fat from neck, waist, hip and height measurements. It is an estimate, not a scan: take each measure snug but not tight, at the same spots each time, and trend matters more than one reading.';

export type BodyFatSex = 'male' | 'female';

export interface BodyFatInput {
	sex: BodyFatSex;
	heightCm: number;
	neckCm: number;
	waistCm: number;
	/** Required for women; ignored for men. */
	hipCm?: number;
}

export interface BodyFatValue {
	bodyFatPercent: number;
	sex: BodyFatSex;
	categoryLabel: string;
}

function categoryFor(sex: BodyFatSex, percent: number): string {
	if (sex === 'male') {
		if (percent < 6) return 'Essential / very lean (typical athletic range starts near 6%)';
		if (percent < 14) return 'Athletes (6% to 13%)';
		if (percent < 18) return 'Fitness (14% to 17%)';
		if (percent < 25) return 'Average (18% to 24%)';
		return 'Obese range (25% and above)';
	}
	if (percent < 14) return 'Essential / very lean (typical athletic range starts near 14%)';
	if (percent < 21) return 'Athletes (14% to 20%)';
	if (percent < 25) return 'Fitness (21% to 24%)';
	if (percent < 32) return 'Average (25% to 31%)';
	return 'Obese range (32% and above)';
}

const CM_PER_INCH = 2.54;

export function calculateBodyFat(input: BodyFatInput): Outcome<BodyFatValue> {
	const errors: Record<string, string> = {};
	if (input.sex !== 'male' && input.sex !== 'female') {
		errors.sex = 'Choose male or female; the tape formulas differ.';
	}
	checkNumber(errors, 'heightCm', 'Height', input.heightCm, { above: 0, atMost: 300 });
	checkNumber(errors, 'neckCm', 'Neck', input.neckCm, { above: 0, atMost: 200 });
	checkNumber(errors, 'waistCm', 'Waist', input.waistCm, { above: 0, atMost: 400 });
	if (input.sex === 'female') {
		if (input.hipCm === undefined || !Number.isFinite(input.hipCm)) {
			errors.hipCm = 'Hip measurement is required for women.';
		} else {
			checkNumber(errors, 'hipCm', 'Hip', input.hipCm, { above: 0, atMost: 400 });
		}
	}
	if (hasErrors(errors)) return fail(errors);

	const heightIn = input.heightCm / CM_PER_INCH;
	const neckIn = input.neckCm / CM_PER_INCH;
	const waistIn = input.waistCm / CM_PER_INCH;
	let percent: number;
	// Cross-field guard runs before any logarithm, so a waist at or
	// below the neck can never reach log10 of a non-positive number.
	if (input.sex === 'male') {
		const diff = waistIn - neckIn;
		if (diff <= 0) {
			errors.waistCm = 'Waist must be larger than neck for men. Check both measurements.';
			return fail(errors);
		}
		percent = 86.01 * Math.log10(diff) - 70.041 * Math.log10(heightIn) + 36.76;
	} else {
		const hipIn = (input.hipCm as number) / CM_PER_INCH;
		const sum = waistIn + hipIn - neckIn;
		if (sum <= 0) {
			errors.hipCm = 'Waist plus hip must be larger than neck. Check the measurements.';
			return fail(errors);
		}
		percent = 163.205 * Math.log10(sum) - 97.684 * Math.log10(heightIn) - 78.387;
	}
	if (!Number.isFinite(percent) || percent <= 0 || percent > 75) {
		errors.waistCm =
			'Those measurements give an implausible body-fat result. Re-measure snug, not tight.';
		return fail(errors);
	}
	const rounded = roundTo(percent, 2);
	return ok({
		bodyFatPercent: rounded,
		sex: input.sex,
		categoryLabel: categoryFor(input.sex, rounded)
	});
}