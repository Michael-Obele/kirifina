import { describe, expect, test } from 'bun:test';
import { calculateBmi } from './bmi.ts';

describe('bmi calculator', () => {
	test('75 kg at 178 cm is 23.67 in the healthy band', () => {
		const result = calculateBmi({ weightKg: 75, heightCm: 178 });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.bmi).toBe(23.67);
		expect(result.value.category).toBe('healthy');
		expect(result.value.categoryLabel).toContain('Healthy');
		// Healthy band is rounded BMI below 25: at 178 cm a raw BMI of
		// 24.995 or more rounds to 25.00 and is overweight, so the highest
		// healthy 0.01 kg weight is 79.19 kg (79.20 kg rounds to 25.00).
		// The low end is rounded BMI at least 18.5, from 58.60 kg.
		expect(result.value.healthyWeightKg).toEqual({ min: 58.6, max: 79.19 });
		expect(result.value.categoryLabel).toContain('below 25');
	});

	test('underweight, overweight and obese bands land on their labels', () => {
		const under = calculateBmi({ weightKg: 50, heightCm: 170 });
		expect(under.ok).toBe(true);
		if (under.ok) {
			expect(under.value.bmi).toBe(17.3);
			expect(under.value.category).toBe('underweight');
		}
		const over = calculateBmi({ weightKg: 85, heightCm: 175 });
		expect(over.ok).toBe(true);
		if (over.ok) expect(over.value.category).toBe('overweight');
		const obese = calculateBmi({ weightKg: 110, heightCm: 175 });
		expect(obese.ok).toBe(true);
		if (obese.ok) expect(obese.value.category).toBe('obese');
	});

	test('a BMI that rounds to 25.00 is not labelled healthy', () => {
		const borderline = calculateBmi({ weightKg: 79.2, heightCm: 178 });
		expect(borderline.ok).toBe(true);
		if (!borderline.ok) return;
		expect(borderline.value.bmi).toBe(25);
		expect(borderline.value.category).toBe('overweight');
		const justUnder = calculateBmi({ weightKg: 79.19, heightCm: 178 });
		expect(justUnder.ok).toBe(true);
		if (!justUnder.ok) return;
		expect(justUnder.value.bmi).toBe(24.99);
		expect(justUnder.value.category).toBe('healthy');
	});

	test('division guards: zero height and weight are errors, not Infinity', () => {
		const zeroHeight = calculateBmi({ weightKg: 75, heightCm: 0 });
		expect(zeroHeight.ok).toBe(false);
		if (!zeroHeight.ok) expect(zeroHeight.errors.heightCm).toContain('greater than 0');
		expect(calculateBmi({ weightKg: 0, heightCm: 178 }).ok).toBe(false);
	});

	test('negative and absurd values are rejected', () => {
		expect(calculateBmi({ weightKg: -75, heightCm: 178 }).ok).toBe(false);
		expect(calculateBmi({ weightKg: 75, heightCm: -178 }).ok).toBe(false);
		expect(calculateBmi({ weightKg: 99999, heightCm: 178 }).ok).toBe(false);
		expect(calculateBmi({ weightKg: 75, heightCm: 999 }).ok).toBe(false);
		expect(calculateBmi({ weightKg: Number.NaN, heightCm: 178 }).ok).toBe(false);
	});
});