import { checkNumber, fail, hasErrors, ok, roundTo, type Outcome } from './shared.ts';

/**
 * Estimated one-rep maximum from a load lifted for reps (M4-T3).
 * Canonical input is kilograms; the screen converts display units.
 * Formulas (all return the load itself for a true single, because a
 * completed one-rep lift is measured, not estimated):
 * - Epley:    w x (1 + reps/30)
 * - Brzycki:  w x 36/(37 - reps); undefined at 37 or more reps
 * - Lombardi: w x reps^0.10
 * - O'Conner: w x (1 + 0.025 x reps)
 * - Mayhew:   100w / (52.2 + 41.9 x e^(-0.055 x reps))
 * Consensus is the mean of the formulas that produced a value.
 */
export const ONE_REP_MAX_FORMULA_NAME =
	'Epley, Brzycki, Lombardi, O\u2019Conner and Mayhew, with a consensus mean';
export const ONE_REP_MAX_EXPLANATION =
	'Estimated 1RM is the heaviest load you could lift once, inferred from a lighter set taken close to failure. It is a guide for choosing loads, not a promise: the formulas spread wider as reps rise, and only a tested single is exact.';

export interface OneRepMaxInput {
	loadKg: number;
	reps: number;
}

export interface OneRepMaxValue {
	loadKg: number;
	reps: number;
	epleyKg: number;
	brzyckiKg: number | null;
	lombardiKg: number;
	oconnerKg: number;
	mayhewKg: number;
	consensusKg: number;
	/** How many formulas fed the consensus (4 when Brzycki is undefined). */
	formulaCount: number;
	brzyckiNote: string | null;
}

export function calculateOneRepMax(input: OneRepMaxInput): Outcome<OneRepMaxValue> {
	const errors: Record<string, string> = {};
	checkNumber(errors, 'loadKg', 'Load lifted', input.loadKg, { above: 0, atMost: 2000 });
	checkNumber(errors, 'reps', 'Reps completed', input.reps, {
		atLeast: 1,
		atMost: 100,
		integer: true
	});
	if (hasErrors(errors)) return fail(errors);

	const { loadKg, reps } = input;
	if (reps === 1) {
		return ok({
			loadKg,
			reps,
			epleyKg: loadKg,
			brzyckiKg: loadKg,
			lombardiKg: loadKg,
			oconnerKg: loadKg,
			mayhewKg: loadKg,
			consensusKg: loadKg,
			formulaCount: 5,
			brzyckiNote: null
		});
	}
	const epleyKg = loadKg * (1 + reps / 30);
	const brzyckiKg = reps >= 37 ? null : (loadKg * 36) / (37 - reps);
	const lombardiKg = loadKg * reps ** 0.1;
	const oconnerKg = loadKg * (1 + 0.025 * reps);
	const mayhewKg = (100 * loadKg) / (52.2 + 41.9 * Math.exp(-0.055 * reps));
	const values = [epleyKg, lombardiKg, oconnerKg, mayhewKg];
	if (brzyckiKg !== null) values.push(brzyckiKg);
	const consensusKg = values.reduce((sum, v) => sum + v, 0) / values.length;
	return ok({
		loadKg,
		reps,
		epleyKg: roundTo(epleyKg, 2),
		brzyckiKg: brzyckiKg === null ? null : roundTo(brzyckiKg, 2),
		lombardiKg: roundTo(lombardiKg, 2),
		oconnerKg: roundTo(oconnerKg, 2),
		mayhewKg: roundTo(mayhewKg, 2),
		consensusKg: roundTo(consensusKg, 2),
		formulaCount: values.length,
		brzyckiNote:
			brzyckiKg === null
				? 'Brzycki is undefined at 37 or more reps, so it is left out of the consensus.'
				: null
	});
}