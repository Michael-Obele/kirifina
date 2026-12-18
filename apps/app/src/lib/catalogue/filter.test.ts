import { describe, expect, test } from 'bun:test';
import { BodyRegions, Equipments, type ExerciseCatalogueEntry } from '@kirifina/shared';
import {
	EQUIPMENT_LABELS,
	REGION_LABELS,
	equipmentLabel,
	exerciseMatchesQuery,
	exerciseMatchesRegions,
	filterCatalogue,
	filterExercises,
	regionLabel,
	toggleBodyRegion,
	toggleEquipment,
	toggleExerciseId
} from './filter.ts';

function exercise(
	overrides: Partial<ExerciseCatalogueEntry>
): ExerciseCatalogueEntry {
	return {
		id: 'exercise-test',
		slug: 'test',
		name: 'Test Exercise',
		aliases: [],
		primaryMuscles: ['chest'],
		secondaryMuscles: [],
		equipment: 'bodyweight',
		artId: 'test',
		frames: 2,
		instructions: [],
		tips: [],
		...overrides
	};
}

const benchPress = exercise({
	id: 'exercise-bench-press',
	name: 'Bench Press',
	aliases: ['Barbell Bench'],
	primaryMuscles: ['chest'],
	secondaryMuscles: ['triceps', 'shoulders'],
	equipment: 'barbell',
	artId: 'bench-press'
});
const pushUp = exercise({
	id: 'exercise-push-up',
	name: 'Push-up',
	aliases: ['Press-up'],
	primaryMuscles: ['chest'],
	secondaryMuscles: ['triceps', 'core'],
	equipment: 'bodyweight',
	artId: 'push-up'
});
const squat = exercise({
	id: 'exercise-bodyweight-squat',
	name: 'Bodyweight Squat',
	aliases: ['Air Squat'],
	primaryMuscles: ['quadriceps'],
	secondaryMuscles: ['glutes'],
	equipment: 'bodyweight',
	artId: 'bodyweight-squat'
});
const deadlift = exercise({
	id: 'exercise-deadlift',
	name: 'Deadlift',
	aliases: [],
	primaryMuscles: ['hamstrings', 'glutes'],
	secondaryMuscles: ['back'],
	equipment: 'barbell',
	artId: 'deadlift'
});
const burpee = exercise({
	id: 'exercise-burpee',
	name: 'Burpee',
	aliases: ['Squat Thrust'],
	primaryMuscles: ['full-body'],
	secondaryMuscles: ['quadriceps', 'chest'],
	equipment: 'bodyweight',
	artId: 'burpee'
});

const catalogue = [benchPress, pushUp, squat, deadlift, burpee];

describe('labels', () => {
	test('every body region has a plain-words label', () => {
		for (const region of BodyRegions) {
			expect(regionLabel(region)).toBe(REGION_LABELS[region]);
			expect(REGION_LABELS[region].length).toBeGreaterThan(0);
		}
		expect(REGION_LABELS['full-body']).toBe('Full body');
		expect(REGION_LABELS.quadriceps).toBe('Quadriceps');
	});

	test('every equipment value has a plain-words label', () => {
		for (const equipment of Equipments) {
			expect(equipmentLabel(equipment)).toBe(EQUIPMENT_LABELS[equipment]);
			expect(EQUIPMENT_LABELS[equipment].length).toBeGreaterThan(0);
		}
		expect(EQUIPMENT_LABELS['smith-machine']).toBe('Smith machine');
		expect(EQUIPMENT_LABELS.bodyweight).toBe('Bodyweight');
	});
});

describe('region matching', () => {
	test('matches a primary muscle', () => {
		expect(exerciseMatchesRegions(benchPress, ['chest'])).toBe(true);
	});

	test('matches a secondary muscle', () => {
		expect(exerciseMatchesRegions(benchPress, ['triceps'])).toBe(true);
		expect(exerciseMatchesRegions(pushUp, ['core'])).toBe(true);
	});

	test('does not match an unpicked region', () => {
		expect(exerciseMatchesRegions(benchPress, ['quadriceps'])).toBe(false);
	});

	test('empty region selection matches nothing', () => {
		expect(exerciseMatchesRegions(benchPress, [])).toBe(false);
		expect(filterExercises(catalogue, { regions: [] })).toEqual([]);
	});

	test('full-body only matches exercises that list full-body', () => {
		expect(exerciseMatchesRegions(burpee, ['full-body'])).toBe(true);
		expect(exerciseMatchesRegions(benchPress, ['full-body'])).toBe(false);
	});
});

describe('query matching', () => {
	test('matches the name case-insensitively and trims whitespace', () => {
		expect(exerciseMatchesQuery(pushUp, '  PUSH  ')).toBe(true);
		expect(exerciseMatchesQuery(pushUp, '')).toBe(true);
		expect(exerciseMatchesQuery(pushUp, '   ')).toBe(true);
		expect(exerciseMatchesQuery(pushUp, undefined)).toBe(true);
	});

	test('matches aliases, including names other apps use', () => {
		expect(exerciseMatchesQuery(pushUp, 'press-up')).toBe(true);
		expect(exerciseMatchesQuery(squat, 'air squat')).toBe(true);
	});

	test('does not match unrelated text', () => {
		expect(exerciseMatchesQuery(pushUp, 'deadlift')).toBe(false);
	});
});

describe('filterExercises', () => {
	test('filters by primary or secondary region, preserving order', () => {
		const result = filterExercises(catalogue, { regions: ['chest'] });
		expect(result.map((entry) => entry.id)).toEqual([
			'exercise-bench-press',
			'exercise-push-up',
			'exercise-burpee'
		]);
	});

	test('combines region, query and equipment filters', () => {
		const result = filterExercises(catalogue, {
			regions: ['chest', 'quadriceps'],
			query: 'air squat',
			equipment: ['bodyweight']
		});
		expect(result.map((entry) => entry.id)).toEqual(['exercise-bodyweight-squat']);
	});

	test('equipment filter accepts several values and empty means all', () => {
		expect(
			filterExercises(catalogue, { regions: ['chest'], equipment: [] }).map((e) => e.id)
		).toEqual(['exercise-bench-press', 'exercise-push-up', 'exercise-burpee']);
		expect(
			filterExercises(catalogue, {
				regions: ['chest'],
				equipment: ['barbell', 'machine']
			}).map((e) => e.id)
		).toEqual(['exercise-bench-press']);
	});

	test('returns an empty list when nothing matches', () => {
		expect(
			filterExercises(catalogue, { regions: ['calves'], query: 'bench' })
		).toEqual([]);
	});

	test('does not mutate the input list or filters', () => {
		const regions: ('chest')[] = ['chest'];
		const equipment: ('barbell')[] = ['barbell'];
		const result = filterExercises(catalogue, { regions, equipment });
		expect(result).not.toBe(catalogue);
		expect(catalogue.map((e) => e.id)).toEqual([
			'exercise-bench-press',
			'exercise-push-up',
			'exercise-bodyweight-squat',
			'exercise-deadlift',
			'exercise-burpee'
		]);
		expect(regions).toEqual(['chest']);
		expect(equipment).toEqual(['barbell']);
	});
});

describe('filterCatalogue', () => {
	test('empty regions means the whole catalogue, not nothing', () => {
		expect(filterCatalogue(catalogue, { regions: [] }).map((e) => e.id)).toEqual(
			catalogue.map((e) => e.id)
		);
	});

	test('regions, query and equipment narrow the catalogue together', () => {
		expect(
			filterCatalogue(catalogue, { regions: ['chest'], equipment: ['bodyweight'] }).map(
				(e) => e.id
			)
		).toEqual(['exercise-push-up', 'exercise-burpee']);
		expect(filterCatalogue(catalogue, { regions: [], query: 'deadlift' }).map((e) => e.id)).toEqual([
			'exercise-deadlift'
		]);
	});

	test('returns an empty list when nothing matches', () => {
		expect(filterCatalogue(catalogue, { regions: ['calves'], query: 'bench' })).toEqual([]);
	});
});

describe('selection toggles', () => {
	test('adds a region once, in pick order, and removes it on a second toggle', () => {
		expect(toggleBodyRegion([], 'chest')).toEqual(['chest']);
		expect(toggleBodyRegion(['chest'], 'back')).toEqual(['chest', 'back']);
		expect(toggleBodyRegion(['chest', 'back'], 'chest')).toEqual(['back']);
		expect(toggleBodyRegion(['chest'], 'chest')).toEqual([]);
	});

	test('toggles equipment and exercise ids the same way', () => {
		expect(toggleEquipment(['band'], 'dumbbell')).toEqual(['band', 'dumbbell']);
		expect(toggleEquipment(['band', 'dumbbell'], 'dumbbell')).toEqual(['band']);
		expect(toggleExerciseId(['a', 'b'], 'a')).toEqual(['b']);
		expect(toggleExerciseId(['b'], 'a')).toEqual(['b', 'a']);
	});
});
