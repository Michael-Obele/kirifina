import { describe, expect, test } from 'bun:test';
import { calculatePace } from './pace.ts';

describe('pace calculator from time and distance', () => {
	test('5 km in 25 minutes is 300 s/km, 482.8 s/mile, 12 km/h', () => {
		const result = calculatePace({ distanceKm: 5, timeSec: 1500 });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.paceSecPerKm).toBe(300);
		expect(result.value.paceSecPerMile).toBe(482.8);
		expect(result.value.speedKmh).toBe(12);
	});

	test('10 km in 47 minutes is 282 s/km', () => {
		const result = calculatePace({ distanceKm: 10, timeSec: 2820 });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.paceSecPerKm).toBe(282);
	});

	test('division guards: zero distance or zero time is an error, never Infinity', () => {
		const zeroDistance = calculatePace({ distanceKm: 0, timeSec: 1500 });
		expect(zeroDistance.ok).toBe(false);
		if (!zeroDistance.ok) expect(zeroDistance.errors.distanceKm).toContain('greater than 0');
		const zeroTime = calculatePace({ distanceKm: 5, timeSec: 0 });
		expect(zeroTime.ok).toBe(false);
		if (!zeroTime.ok) expect(zeroTime.errors.timeSec).toContain('greater than 0');
	});

	test('negative and absurd values are rejected', () => {
		expect(calculatePace({ distanceKm: -5, timeSec: 1500 }).ok).toBe(false);
		expect(calculatePace({ distanceKm: 5, timeSec: -1500 }).ok).toBe(false);
		expect(calculatePace({ distanceKm: 999999, timeSec: 1500 }).ok).toBe(false);
		expect(calculatePace({ distanceKm: Number.NaN, timeSec: 1500 }).ok).toBe(false);
	});
});