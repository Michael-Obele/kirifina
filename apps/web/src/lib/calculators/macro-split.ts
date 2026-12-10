import { checkNumber, fail, hasErrors, ok, type Outcome } from './shared.ts';

/**
 * Macro split from a calorie target (M4-T3). Percentages must add to
 * 100. Grams use 4 kcal/g for protein and carbohydrate, 9 kcal/g for
 * fat: grams = kcal x percent/100 / kcal-per-gram.
 */
export const MACRO_SPLIT_FORMULA_NAME =
	'Grams per macro = target kcal x percent / 100 / (4 protein, 4 carbohydrate, 9 fat)';
export const MACRO_SPLIT_EXPLANATION =
	'The macro split turns your calorie target into grams of protein, carbohydrate and fat. Protein is set first by most lifters because it supports muscle; the rest is split between carbohydrate and fat to suit training and preference.';

export interface MacroSplitInput {
	caloriesKcal: number;
	proteinPercent: number;
	carbohydratePercent: number;
	fatPercent: number;
}

export interface MacroValue {
	percent: number;
	kcal: number;
	grams: number;
}

export interface MacroSplitValue {
	caloriesKcal: number;
	protein: MacroValue;
	carbohydrate: MacroValue;
	fat: MacroValue;
}

export function calculateMacroSplit(input: MacroSplitInput): Outcome<MacroSplitValue> {
	const errors: Record<string, string> = {};
	checkNumber(errors, 'caloriesKcal', 'Calorie target', input.caloriesKcal, {
		atLeast: 300,
		atMost: 20000
	});
	checkNumber(errors, 'proteinPercent', 'Protein percent', input.proteinPercent, {
		above: 0,
		atMost: 100
	});
	checkNumber(errors, 'carbohydratePercent', 'Carbohydrate percent', input.carbohydratePercent, {
		atLeast: 0,
		atMost: 100
	});
	checkNumber(errors, 'fatPercent', 'Fat percent', input.fatPercent, {
		atLeast: 0,
		atMost: 100
	});
	if (
		Number.isFinite(input.proteinPercent) &&
		Number.isFinite(input.carbohydratePercent) &&
		Number.isFinite(input.fatPercent)
	) {
		const total = input.proteinPercent + input.carbohydratePercent + input.fatPercent;
		if (Math.abs(total - 100) > 0.01) {
			errors.fatPercent =
				'Protein, carbohydrate and fat must add up to 100% (currently ' +
				Math.round(total * 100) / 100 +
				'%).';
		}
	}
	if (hasErrors(errors)) return fail(errors);

	const split = (percent: number, kcalPerGram: number): MacroValue => ({
		percent,
		kcal: Math.round((input.caloriesKcal * percent) / 100),
		grams: Math.round((input.caloriesKcal * percent) / 100 / kcalPerGram)
	});
	return ok({
		caloriesKcal: Math.round(input.caloriesKcal),
		protein: split(input.proteinPercent, 4),
		carbohydrate: split(input.carbohydratePercent, 4),
		fat: split(input.fatPercent, 9)
	});
}