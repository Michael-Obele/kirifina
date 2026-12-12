import { describe, expect, test } from 'bun:test';
import { calculateSessionVolume } from './session-volume.ts';

describe('session-volume calculator', () => {
	test('known sets sum load x reps', () => {
		const result = calculateSessionVolume({
			sets: [
				{ loadKg: 60, reps: 10 },
				{ loadKg: 80, reps: 8 },
				{ loadKg: 100, reps: 5 }
			]
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.sets.map((s) => s.volumeKg)).toEqual([600, 640, 500]);
		expect(result.value.totalVolumeKg).toBe(1740);
		expect(result.value.totalReps).toBe(23);
		expect(result.value.setCount).toBe(3);
	});

	test('zero load and zero reps contribute zero without failing', () => {
		const result = calculateSessionVolume({
			sets: [
				{ loadKg: 0, reps: 12 },
				{ loadKg: 50, reps: 0 }
			]
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.totalVolumeKg).toBe(0);
		expect(result.value.totalReps).toBe(12);
	});

	test('an empty session is rejected', () => {
		const result = calculateSessionVolume({ sets: [] });
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors.sets).toContain('at least one set');
	});

	test('negative, fractional-rep and absurd sets fail under their own field', () => {
		const negative = calculateSessionVolume({ sets: [{ loadKg: -5, reps: 10 }] });
		expect(negative.ok).toBe(false);
		if (!negative.ok) expect(negative.errors['loadKg-0']).toContain('between 0 and 2000');
		const fractional = calculateSessionVolume({ sets: [{ loadKg: 50, reps: 7.5 }] });
		expect(fractional.ok).toBe(false);
		if (!fractional.ok) expect(fractional.errors['reps-0']).toContain('whole number');
		expect(calculateSessionVolume({ sets: [{ loadKg: 50, reps: 1e9 }] }).ok).toBe(false);
		expect(calculateSessionVolume({ sets: [{ loadKg: Number.NaN, reps: 5 }] }).ok).toBe(false);
	});
});