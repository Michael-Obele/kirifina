import { checkNumber, fail, hasErrors, ok, roundTo, type Outcome } from './shared.ts';

/**
 * Plates per side for a target load (M4-T3). Canonical inputs are
 * kilograms: target load, bar load, and the plate denominations on
 * offer per side. The splitter is greedy, largest plate first, which
 * is how a lifter loads a bar in practice; when the offered plates
 * cannot make the target exactly it reports the closest load that
 * greedy loading reaches and the shortfall, never a silent rounding.
 */
export const PLATES_PER_SIDE_FORMULA_NAME =
	'Greedy largest-first split of (target - bar) / 2 over the available plates';
export const PLATES_PER_SIDE_EXPLANATION =
	'Plates per side is what you put on each end of the bar. Achieved load is the bar plus both sides as loaded; when the plates on offer cannot make the target exactly, the signed remainder (target minus achieved) is shown so you can bump the target or change plates. Exact means within 0.005 kg either way.';

export interface PlatesPerSideInput {
	targetLoadKg: number;
	barLoadKg: number;
	/** Plate denominations available per side, kg, any order. */
	platesKg: number[];
}

export interface PlatesPerSideValue {
	targetLoadKg: number;
	barLoadKg: number;
	/** Plates on one side, largest first, kg. Empty for the bare bar. */
	perSidePlatesKg: number[];
	perSideKg: number;
	achievedLoadKg: number;
	/** Target minus achieved (signed): negative only when epsilon-tolerant
	 * loading overshot the target by less than EPSILON_KG. */
	remainderKg: number;
	exact: boolean;
}

const EPSILON_KG = 0.005;

/** Smallest plate denomination accepted, kg. Below this the greedy loop
 * can spin out millions of plates (a mistyped 0.0001) and freeze the
 * tools page, so tiny plates are rejected before any loading. 0.1 kg
 * still admits a 0.25 lb micro plate (0.113 kg) after conversion. */
export const MIN_PLATE_KG = 0.1;

/** Hard cap on plates loaded per side. A real bar never takes this
 * many; past it the greedy split is a typo (or a tiny plate slipped
 * through), so the calculator errors instead of building a huge list. */
export const MAX_PLATES_PER_SIDE = 20;

export function calculatePlatesPerSide(
	input: PlatesPerSideInput
): Outcome<PlatesPerSideValue> {
	const errors: Record<string, string> = {};
	checkNumber(errors, 'targetLoadKg', 'Target load', input.targetLoadKg, {
		above: 0,
		atMost: 2000
	});
	checkNumber(errors, 'barLoadKg', 'Bar load', input.barLoadKg, {
		atLeast: 0,
		atMost: 100
	});
	const plates = [...new Set(input.platesKg)].sort((a, b) => b - a);
	if (!Array.isArray(input.platesKg) || input.platesKg.length === 0) {
		errors.platesKg = 'Enter at least one plate size you have.';
	} else if (
		input.platesKg.some((p) => !Number.isFinite(p) || p < MIN_PLATE_KG || p > 100)
	) {
		errors.platesKg = 'Every plate size must be at least 0.1 kg and at most 100 kg.';
	}
	if (
		Number.isFinite(input.targetLoadKg) &&
		Number.isFinite(input.barLoadKg) &&
		input.targetLoadKg < input.barLoadKg
	) {
		errors.targetLoadKg =
			'Target load is below the bar load. Lower the bar or raise the target.';
	}
	if (hasErrors(errors)) return fail(errors);

	let remainingPerSide = (input.targetLoadKg - input.barLoadKg) / 2;
	const perSidePlatesKg: number[] = [];
	for (const plate of plates) {
		while (remainingPerSide + EPSILON_KG >= plate) {
			perSidePlatesKg.push(plate);
			if (perSidePlatesKg.length > MAX_PLATES_PER_SIDE) {
				return fail({
					platesKg:
						'Those plates would need more than ' +
						MAX_PLATES_PER_SIDE +
						' plates per side. Use larger plates or a lower target.'
				});
			}
			remainingPerSide -= plate;
		}
	}
	const perSideKg = roundTo(perSidePlatesKg.reduce((sum, p) => sum + p, 0), 2);
	const achievedLoadKg = roundTo(input.barLoadKg + 2 * perSideKg, 2);
	// Signed remainder: never clamp an overshoot to zero, or a load that
	// went past the target would falsely report as exact.
	const signedRemainderKg = input.targetLoadKg - achievedLoadKg;
	const remainderKg = roundTo(signedRemainderKg, 2);
	return ok({
		targetLoadKg: input.targetLoadKg,
		barLoadKg: input.barLoadKg,
		perSidePlatesKg,
		perSideKg,
		achievedLoadKg,
		remainderKg,
		exact: Math.abs(signedRemainderKg) <= EPSILON_KG
	});
}