import { describe, expect, test } from 'bun:test';
import { calculateMaintenanceCalories } from './maintenance-calories.ts';

describe('maintenance-calories calculator: Mifflin-St Jeor', () => {
	test('man 80 kg, 180 cm, 30 y, moderate: BMR 1780, maintenance 2759', () => {
		const result = calculateMaintenanceCalories({
			sex: 'male',
			weightKg: 80,
			heightCm: 180,
			ageYears: 30,
			activity: 'moderate'
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.bmrKcal).toBe(1780);
		expect(result.value.maintenanceKcal).toBe(2759);
		expect(result.value.multiplier).toBe(1.55);
	});

	test('woman 65 kg, 168 cm, 28 y, light: BMR 1399, maintenance 1924', () => {
		const result = calculateMaintenanceCalories({
			sex: 'female',
			weightKg: 65,
			heightCm: 168,
			ageYears: 28,
			activity: 'light'
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.value.bmrKcal).toBe(1399);
		expect(result.value.maintenanceKcal).toBe(1924);
	});

	test('sedentary multiplies least, athlete most, for the same body', () => {
		const base = { sex: 'male' as const, weightKg: 80, heightCm: 180, ageYears: 30 };
		const sedentary = calculateMaintenanceCalories({ ...base, activity: 'sedentary' });
		const athlete = calculateMaintenanceCalories({ ...base, activity: 'athlete' });
		expect(sedentary.ok && athlete.ok).toBe(true);
		if (sedentary.ok && athlete.ok) {
			expect(sedentary.value.maintenanceKcal).toBe(2136);
			expect(athlete.value.maintenanceKcal).toBe(3382);
		}
	});

	test('zero, negative, fractional-age and absurd inputs are rejected', () => {
		const base = { sex: 'male' as const, weightKg: 80, heightCm: 180, ageYears: 30, activity: 'moderate' as const };
		expect(calculateMaintenanceCalories({ ...base, weightKg: 0 }).ok).toBe(false);
		expect(calculateMaintenanceCalories({ ...base, heightCm: -180 }).ok).toBe(false);
		const fractionalAge = calculateMaintenanceCalories({ ...base, ageYears: 30.5 });
		expect(fractionalAge.ok).toBe(false);
		if (!fractionalAge.ok) expect(fractionalAge.errors.ageYears).toContain('whole number');
		expect(calculateMaintenanceCalories({ ...base, ageYears: 5 }).ok).toBe(false);
		expect(calculateMaintenanceCalories({ ...base, ageYears: 140 }).ok).toBe(false);
		expect(calculateMaintenanceCalories({ ...base, weightKg: Number.POSITIVE_INFINITY }).ok).toBe(false);
		// Tiny weight + old age makes the Mifflin-St Jeor BMR negative for
		// a woman (10 - 500 + small terms - 161); that must be rejected,
		// never displayed as a negative BMR or maintenance figure.
		const implausible = calculateMaintenanceCalories({
			sex: 'female',
			weightKg: 20,
			heightCm: 120,
			ageYears: 100,
			activity: 'sedentary'
		});
		expect(implausible.ok).toBe(false);
	});
});