import { describe, expect, test } from 'bun:test';
import { PERCENTAGE_TABLE_STEPS, calculatePercentageTable } from './percentage-table.ts';

describe('percentage-table calculator', () => {
	test('a 120 kg max gives known loads at every step', () => {
		const result = calculatePercentageTable({ maxLoadKg: 120 });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.rows).toHaveLength(11);
		expect(result.value.rows[0]).toEqual({ percent: 50, loadKg: 60 });
		expect(result.value.rows[7]).toEqual({ percent: 85, loadKg: 102 });
		expect(result.value.rows[10]).toEqual({ percent: 100, loadKg: 120 });
	});

	test('steps run 50 to 100 in fives', () => {
		expect([...PERCENTAGE_TABLE_STEPS]).toEqual([50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100]);
	});

	test('a fractional max still produces exact percentages', () => {
		const result = calculatePercentageTable({ maxLoadKg: 102.5 });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.rows[10].loadKg).toBe(102.5);
		expect(result.value.rows[8].loadKg).toBe(92.25);
	});

	test('zero, negative and absurd maxima are rejected', () => {
		expect(calculatePercentageTable({ maxLoadKg: 0 }).ok).toBe(false);
		expect(calculatePercentageTable({ maxLoadKg: -80 }).ok).toBe(false);
		const absurd = calculatePercentageTable({ maxLoadKg: 5000 });
		expect(absurd.ok).toBe(false);
		if (!absurd.ok) expect(absurd.errors.maxLoadKg).toContain('at most 2000');
		expect(calculatePercentageTable({ maxLoadKg: Number.NaN }).ok).toBe(false);
	});
});