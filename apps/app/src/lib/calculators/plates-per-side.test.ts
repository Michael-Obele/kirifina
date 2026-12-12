import { describe, expect, test } from 'bun:test';
import { calculatePlatesPerSide } from './plates-per-side.ts';

const PLATES = [25, 20, 15, 10, 5, 2.5, 1.25];

describe('plates-per-side calculator', () => {
	test('100 kg on a 20 kg bar loads 25+15 per side and is exact', () => {
		const result = calculatePlatesPerSide({ targetLoadKg: 100, barLoadKg: 20, platesKg: PLATES });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.perSidePlatesKg).toEqual([25, 15]);
		expect(result.value.perSideKg).toBe(40);
		expect(result.value.achievedLoadKg).toBe(100);
		expect(result.value.remainderKg).toBe(0);
		expect(result.value.exact).toBe(true);
	});

	test('greedy loading repeats a denomination when the split needs it', () => {
		const result = calculatePlatesPerSide({ targetLoadKg: 140, barLoadKg: 20, platesKg: PLATES });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.perSidePlatesKg).toEqual([25, 25, 10]);
	});

	test('the bare bar needs no plates', () => {
		const result = calculatePlatesPerSide({ targetLoadKg: 20, barLoadKg: 20, platesKg: PLATES });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.perSidePlatesKg).toEqual([]);
		expect(result.value.exact).toBe(true);
	});

	test('an unmakeable target reports the shortfall instead of rounding silently', () => {
		const result = calculatePlatesPerSide({ targetLoadKg: 61, barLoadKg: 20, platesKg: [25, 10] });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		// Per side needed 20.5; greedy loads 10 + 10 (25 does not fit).
		expect(result.value.perSidePlatesKg).toEqual([10, 10]);
		expect(result.value.achievedLoadKg).toBe(60);
		expect(result.value.remainderKg).toBe(1);
		expect(result.value.exact).toBe(false);
	});

	test('an overshoot past the target reports a negative remainder, never exact', () => {
		const result = calculatePlatesPerSide({
			targetLoadKg: 100,
			barLoadKg: 20.01,
			platesKg: [39.996]
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.achievedLoadKg).toBe(100.01);
		expect(result.value.remainderKg).toBe(-0.01);
		expect(result.value.exact).toBe(false);
	});

	test('a target below the bar is rejected under the target field', () => {
		const result = calculatePlatesPerSide({ targetLoadKg: 10, barLoadKg: 20, platesKg: PLATES });
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors.targetLoadKg).toContain('below the bar');
	});

	test('zero, negative, empty and absurd plate entries are rejected', () => {
		expect(calculatePlatesPerSide({ targetLoadKg: 0, barLoadKg: 20, platesKg: PLATES }).ok).toBe(false);
		expect(calculatePlatesPerSide({ targetLoadKg: 100, barLoadKg: -1, platesKg: PLATES }).ok).toBe(false);
		const empty = calculatePlatesPerSide({ targetLoadKg: 100, barLoadKg: 20, platesKg: [] });
		expect(empty.ok).toBe(false);
		if (!empty.ok) expect(empty.errors.platesKg).toContain('at least one');
		expect(calculatePlatesPerSide({ targetLoadKg: 100, barLoadKg: 20, platesKg: [0] }).ok).toBe(false);
		expect(calculatePlatesPerSide({ targetLoadKg: 100, barLoadKg: 20, platesKg: [999] }).ok).toBe(false);
		expect(calculatePlatesPerSide({ targetLoadKg: 100, barLoadKg: 20, platesKg: [Number.NaN] }).ok).toBe(false);
	});

	test('a tiny plate that would spin the greedy loop is rejected by minimum', () => {
		const tiny = calculatePlatesPerSide({ targetLoadKg: 100, barLoadKg: 20, platesKg: [0.0001] });
		expect(tiny.ok).toBe(false);
		if (!tiny.ok) expect(tiny.errors.platesKg).toContain('0.1');
	});

	test('needing more plates per side than the cap is an error, not a huge list', () => {
		const result = calculatePlatesPerSide({ targetLoadKg: 100, barLoadKg: 20, platesKg: [0.1] });
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.errors.platesKg).toContain('more than 20');
	});
});