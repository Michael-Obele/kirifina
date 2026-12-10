import { describe, expect, test } from 'bun:test';
import { calculateCalorieTarget } from './calorie-target.ts';

describe('calorie-target calculator by goal', () => {
	test('lose subtracts 500, maintain holds, gain adds 300', () => {
		const lose = calculateCalorieTarget({ maintenanceKcal: 2500, goal: 'lose' });
		const maintain = calculateCalorieTarget({ maintenanceKcal: 2500, goal: 'maintain' });
		const gain = calculateCalorieTarget({ maintenanceKcal: 2500, goal: 'gain' });
		expect(lose.ok && maintain.ok && gain.ok).toBe(true);
		if (lose.ok) expect(lose.value).toMatchObject({ adjustmentKcal: -500, targetKcal: 2000 });
		if (maintain.ok) expect(maintain.value.targetKcal).toBe(2500);
		if (gain.ok) expect(gain.value).toMatchObject({ adjustmentKcal: 300, targetKcal: 2800 });
	});

	test('a target below the 1200 kcal floor is rejected, not shown', () => {
		const result = calculateCalorieTarget({ maintenanceKcal: 1400, goal: 'lose' });
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors.maintenanceKcal).toContain('below 1200');
	});

	test('exactly at the floor is allowed', () => {
		const result = calculateCalorieTarget({ maintenanceKcal: 1700, goal: 'lose' });
		expect(result.ok).toBe(true);
		if (result.ok) expect(result.value.targetKcal).toBe(1200);
	});

	test('zero, negative and absurd maintenance values are rejected', () => {
		expect(calculateCalorieTarget({ maintenanceKcal: 0, goal: 'gain' }).ok).toBe(false);
		expect(calculateCalorieTarget({ maintenanceKcal: -2500, goal: 'gain' }).ok).toBe(false);
		expect(calculateCalorieTarget({ maintenanceKcal: 999999, goal: 'gain' }).ok).toBe(false);
		expect(calculateCalorieTarget({ maintenanceKcal: Number.NaN, goal: 'lose' }).ok).toBe(false);
	});
});