import { describe, expect, test } from 'bun:test';
import { calculateOneRepMax } from './one-rep-max.ts';

describe('one-rep-max calculator: five named formulas plus consensus', () => {
	test('100 kg x 5 gives the known estimate from every formula', () => {
		const result = calculateOneRepMax({ loadKg: 100, reps: 5 });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.epleyKg).toBe(116.67);
		expect(result.value.brzyckiKg).toBe(112.5);
		expect(result.value.lombardiKg).toBe(117.46);
		expect(result.value.oconnerKg).toBe(112.5);
		expect(result.value.mayhewKg).toBe(119.01);
		expect(result.value.consensusKg).toBe(115.63);
		expect(result.value.formulaCount).toBe(5);
		expect(result.value.brzyckiNote).toBeNull();
	});

	test('a true single is measured, not estimated: 1RM equals the load', () => {
		const result = calculateOneRepMax({ loadKg: 140, reps: 1 });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.epleyKg).toBe(140);
		expect(result.value.consensusKg).toBe(140);
	});

	test('Brzycki drops out at 37 reps and the consensus uses four formulas', () => {
		const result = calculateOneRepMax({ loadKg: 50, reps: 40 });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.brzyckiKg).toBeNull();
		expect(result.value.formulaCount).toBe(4);
		expect(result.value.brzyckiNote).toContain('37 or more');
		expect(result.value.epleyKg).toBe(116.67);
	});

	test('zero and negative loads are rejected under the load field', () => {
		expect(calculateOneRepMax({ loadKg: 0, reps: 5 })).toEqual({
			ok: false,
			errors: { loadKg: 'Load lifted must be greater than 0.' }
		});
		const negative = calculateOneRepMax({ loadKg: -20, reps: 5 });
		expect(negative.ok).toBe(false);
		if (negative.ok) return;
		expect(negative.errors.loadKg).toContain('greater than 0');
	});

	test('zero reps, fractional reps and absurd loads are rejected', () => {
		expect(calculateOneRepMax({ loadKg: 60, reps: 0 }).ok).toBe(false);
		const fractional = calculateOneRepMax({ loadKg: 60, reps: 4.5 });
		expect(fractional.ok).toBe(false);
		if (!fractional.ok) expect(fractional.errors.reps).toContain('whole number');
		const absurd = calculateOneRepMax({ loadKg: 99999, reps: 5 });
		expect(absurd.ok).toBe(false);
		if (!absurd.ok) expect(absurd.errors.loadKg).toContain('at most 2000');
	});

	test('non-finite inputs never reach a formula', () => {
		expect(calculateOneRepMax({ loadKg: Number.NaN, reps: 5 }).ok).toBe(false);
		expect(calculateOneRepMax({ loadKg: 60, reps: Number.POSITIVE_INFINITY }).ok).toBe(false);
	});
});