import { describe, expect, test } from 'bun:test';
import { calculateMacroSplit } from './macro-split.ts';

describe('macro-split calculator', () => {
	test('2500 kcal at 30/40/30 gives 188/250/83 g', () => {
		const result = calculateMacroSplit({
			caloriesKcal: 2500,
			proteinPercent: 30,
			carbohydratePercent: 40,
			fatPercent: 30
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.protein).toEqual({ percent: 30, kcal: 750, grams: 188 });
		expect(result.value.carbohydrate).toEqual({ percent: 40, kcal: 1000, grams: 250 });
		expect(result.value.fat).toEqual({ percent: 30, kcal: 750, grams: 83 });
	});

	test('a zero-carb split is valid when the other two sum to 100', () => {
		const result = calculateMacroSplit({
			caloriesKcal: 2000,
			proteinPercent: 35,
			carbohydratePercent: 0,
			fatPercent: 65
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.carbohydrate.grams).toBe(0);
		expect(result.value.protein.grams).toBe(175);
	});

	test('percentages that do not sum to 100 are rejected with the running total', () => {
		const result = calculateMacroSplit({
			caloriesKcal: 2500,
			proteinPercent: 30,
			carbohydratePercent: 40,
			fatPercent: 20
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors.fatPercent).toContain('add up to 100%');
		expect(result.errors.fatPercent).toContain('90');
	});

	test('zero protein, negative percents and absurd calories are rejected', () => {
		expect(
			calculateMacroSplit({ caloriesKcal: 2500, proteinPercent: 0, carbohydratePercent: 60, fatPercent: 40 }).ok
		).toBe(false);
		expect(
			calculateMacroSplit({ caloriesKcal: 2500, proteinPercent: -10, carbohydratePercent: 60, fatPercent: 50 }).ok
		).toBe(false);
		expect(
			calculateMacroSplit({ caloriesKcal: 0, proteinPercent: 30, carbohydratePercent: 40, fatPercent: 30 }).ok
		).toBe(false);
		expect(
			calculateMacroSplit({ caloriesKcal: 999999, proteinPercent: 30, carbohydratePercent: 40, fatPercent: 30 }).ok
		).toBe(false);
		expect(
			calculateMacroSplit({ caloriesKcal: 2500, proteinPercent: Number.NaN, carbohydratePercent: 40, fatPercent: 60 }).ok
		).toBe(false);
	});
});