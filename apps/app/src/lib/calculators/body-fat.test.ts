import { describe, expect, test } from 'bun:test';
import { calculateBodyFat } from './body-fat.ts';

describe('body-fat calculator: US Navy tape method', () => {
	test('man: waist 90, neck 38, height 178 cm is about 20.27%', () => {
		const result = calculateBodyFat({ sex: 'male', heightCm: 178, neckCm: 38, waistCm: 90 });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.bodyFatPercent).toBe(20.27);
		expect(result.value.categoryLabel).toContain('Average');
	});

	test('woman: waist 76, hip 98, neck 36, height 168 cm is about 26.95%', () => {
		const result = calculateBodyFat({
			sex: 'female',
			heightCm: 168,
			neckCm: 36,
			waistCm: 76,
			hipCm: 98
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.bodyFatPercent).toBe(26.95);
		expect(result.value.categoryLabel).toContain('Average');
	});

	test('a woman without a hip measurement is rejected under the hip field', () => {
		const result = calculateBodyFat({ sex: 'female', heightCm: 168, neckCm: 36, waistCm: 76 });
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors.hipCm).toContain('required');
	});

	test('waist at or below neck never reaches the logarithm (division-style guard)', () => {
		const equal = calculateBodyFat({ sex: 'male', heightCm: 178, neckCm: 40, waistCm: 40 });
		expect(equal.ok).toBe(false);
		if (!equal.ok) expect(equal.errors.waistCm).toContain('larger than neck');
		expect(calculateBodyFat({ sex: 'male', heightCm: 178, neckCm: 45, waistCm: 40 }).ok).toBe(false);
	});

	test('zero, negative and absurd measurements are rejected', () => {
		expect(calculateBodyFat({ sex: 'male', heightCm: 0, neckCm: 38, waistCm: 90 }).ok).toBe(false);
		expect(calculateBodyFat({ sex: 'male', heightCm: 178, neckCm: -10, waistCm: 90 }).ok).toBe(false);
		expect(calculateBodyFat({ sex: 'male', heightCm: 999, neckCm: 38, waistCm: 90 }).ok).toBe(false);
		expect(calculateBodyFat({ sex: 'male', heightCm: 178, neckCm: Number.NaN, waistCm: 90 }).ok).toBe(false);
	});

	test('implausible tape results are rejected as measurement errors', () => {
		// Tiny waist and neck at great height drives the estimate below zero.
		const result = calculateBodyFat({ sex: 'male', heightCm: 250, neckCm: 30, waistCm: 45 });
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors.waistCm).toContain('implausible');
	});
});