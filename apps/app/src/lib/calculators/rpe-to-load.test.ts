import { describe, expect, test } from 'bun:test';
import { RPE_CHART, calculateRpeToLoad, percentForRpe } from './rpe-to-load.ts';

describe('rpe-to-load calculator: chart lookup', () => {
	test('RPE 8 on a 120 kg max is 90% and 108 kg, about 2 reps in reserve', () => {
		const result = calculateRpeToLoad({ oneRepMaxKg: 120, rpe: 8 });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.percentOneRepMax).toBe(90);
		expect(result.value.loadKg).toBe(108);
		expect(result.value.repsInReserve).toBe(2);
	});

	test('RPE 10 is the max itself and RPE 5 is three quarters', () => {
		const max = calculateRpeToLoad({ oneRepMaxKg: 100, rpe: 10 });
		const half = calculateRpeToLoad({ oneRepMaxKg: 100, rpe: 5 });
		expect(max.ok && half.ok).toBe(true);
		if (max.ok) expect(max.value.loadKg).toBe(100);
		if (half.ok) expect(half.value.loadKg).toBe(75);
	});

	test('half-steps interpolate linearly between chart anchors', () => {
		expect(percentForRpe(8.5)).toBe(92.5);
		expect(percentForRpe(9.5)).toBe(97.5);
		const result = calculateRpeToLoad({ oneRepMaxKg: 100, rpe: 8.5 });
		expect(result.ok).toBe(true);
		if (result.ok) expect(result.value.loadKg).toBe(92.5);
	});

	test('the chart itself is the published ten-anchor table', () => {
		expect(RPE_CHART.map((a) => a.percentOneRepMax)).toEqual([55, 60, 65, 70, 75, 80, 85, 90, 95, 100]);
	});

	test('out-of-range RPE, zero max and absurd values are rejected', () => {
		expect(calculateRpeToLoad({ oneRepMaxKg: 100, rpe: 0 }).ok).toBe(false);
		expect(calculateRpeToLoad({ oneRepMaxKg: 100, rpe: 11 }).ok).toBe(false);
		expect(calculateRpeToLoad({ oneRepMaxKg: 100, rpe: -3 }).ok).toBe(false);
		expect(calculateRpeToLoad({ oneRepMaxKg: 0, rpe: 8 }).ok).toBe(false);
		expect(calculateRpeToLoad({ oneRepMaxKg: 99999, rpe: 8 }).ok).toBe(false);
		expect(calculateRpeToLoad({ oneRepMaxKg: 100, rpe: Number.NaN }).ok).toBe(false);
	});
});