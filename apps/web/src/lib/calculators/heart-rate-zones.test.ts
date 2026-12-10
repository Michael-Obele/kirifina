import { describe, expect, test } from 'bun:test';
import { calculateHeartRateZones } from './heart-rate-zones.ts';

describe('heart-rate-zones calculator from max HR', () => {
	test('max 190 gives known bpm bands for all five zones', () => {
		const result = calculateHeartRateZones({ maxHeartRateBpm: 190 });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.zones).toHaveLength(5);
		expect(result.value.zones[0]).toMatchObject({ percentLow: 50, percentHigh: 60, lowBpm: 95, highBpm: 114 });
		expect(result.value.zones[1]).toMatchObject({ lowBpm: 114, highBpm: 133 });
		expect(result.value.zones[4]).toMatchObject({ percentLow: 90, percentHigh: 100, lowBpm: 171, highBpm: 190 });
	});

	test('every zone name is text, never colour alone', () => {
		const result = calculateHeartRateZones({ maxHeartRateBpm: 180 });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		for (const zone of result.value.zones) expect(zone.name.length).toBeGreaterThan(6);
	});

	test('zero, negative, fractional and absurd maxima are rejected', () => {
		expect(calculateHeartRateZones({ maxHeartRateBpm: 0 }).ok).toBe(false);
		expect(calculateHeartRateZones({ maxHeartRateBpm: -190 }).ok).toBe(false);
		const fractional = calculateHeartRateZones({ maxHeartRateBpm: 190.5 });
		expect(fractional.ok).toBe(false);
		if (!fractional.ok) expect(fractional.errors.maxHeartRateBpm).toContain('whole number');
		expect(calculateHeartRateZones({ maxHeartRateBpm: 40 }).ok).toBe(false);
		expect(calculateHeartRateZones({ maxHeartRateBpm: 400 }).ok).toBe(false);
		expect(calculateHeartRateZones({ maxHeartRateBpm: Number.NaN }).ok).toBe(false);
	});
});