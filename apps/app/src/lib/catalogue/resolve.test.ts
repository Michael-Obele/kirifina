import { describe, expect, test } from 'bun:test';
import type { CustomExercise, ExerciseCatalogueEntry } from '@kirifina/shared';
import { exerciseIdentityIndex } from './resolve.ts';
import { muscleDistribution } from '../progress/progress.ts';

const NOW = '2026-12-10T10:00:00.000Z';

function catalogueEntry(overrides: Partial<ExerciseCatalogueEntry> = {}): ExerciseCatalogueEntry {
	return {
		id: 'exercise-bench-press',
		slug: 'bench-press',
		name: 'Bench Press',
		aliases: [],
		primaryMuscles: ['chest'],
		secondaryMuscles: ['triceps'],
		equipment: 'barbell',
		artId: 'bench-press',
		frames: 2,
		instructions: [],
		tips: [],
		...overrides
	};
}

function customExercise(overrides: Partial<CustomExercise> = {}): CustomExercise {
	return {
		id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
		version: 1,
		createdAt: NOW,
		updatedAt: NOW,
		deletedAt: null,
		slug: 'bent-over-row-barbell',
		name: 'Bent Over Row (Barbell)',
		aliases: [],
		primaryMuscles: ['back'],
		secondaryMuscles: ['biceps'],
		equipment: 'barbell',
		level: 'intermediate',
		artId: null,
		frames: null,
		instructions: [],
		tips: [],
		mediaRefs: [],
		...overrides
	};
}

describe('exercise identity index', () => {
	test('catalogue entries resolve by id to name and primary muscles', () => {
		const index = exerciseIdentityIndex([catalogueEntry()], []);
		expect(index.nameById.get('exercise-bench-press')).toBe('Bench Press');
		expect(index.musclesById.get('exercise-bench-press')).toEqual(['chest']);
	});

	test('imported custom exercises resolve by both id and slug', () => {
		const custom = customExercise();
		const index = exerciseIdentityIndex([], [custom]);
		for (const key of [custom.id, custom.slug as string]) {
			expect(index.nameById.get(key)).toBe('Bent Over Row (Barbell)');
			expect(index.musclesById.get(key)).toEqual(['back']);
		}
	});

	test('Today records keyed by an imported custom slug show the real name', () => {
		// The Today records card looks a record's exerciseId up in nameById;
		// imported records carry the custom slug, not its id.
		const index = exerciseIdentityIndex([catalogueEntry()], [customExercise()]);
		const record = { exerciseId: 'bent-over-row-barbell', kind: 'max-load' as const };
		expect(index.nameById.get(record.exerciseId) ?? record.exerciseId).toBe(
			'Bent Over Row (Barbell)'
		);
		expect(index.musclesById.get(record.exerciseId)).toEqual(['back']);
	});

	test('a custom exercise without a slug resolves by id only', () => {
		const custom = customExercise({ slug: null, name: 'No Slug Row' });
		const index = exerciseIdentityIndex([], [custom]);
		expect(index.nameById.get(custom.id)).toBe('No Slug Row');
		expect(index.nameById.size).toBe(1);
	});

	test('a set keyed by custom slug lands in its real muscle region, not other', () => {
		const index = exerciseIdentityIndex([], [customExercise()]);
		const workouts = [
			{
				id: '33333333-3333-4333-8333-333333333333',
				version: 1,
				createdAt: NOW,
				updatedAt: NOW,
				deletedAt: null,
				date: '2026-12-10',
				title: 'Workout',
				routineId: null,
				routineDayId: null,
				placeId: null,
				notes: '',
				finishedAt: NOW
			}
		];
		const sets = [
			{
				id: '11111111-1111-4111-8111-111111111111',
				version: 1,
				createdAt: NOW,
				updatedAt: NOW,
				deletedAt: null,
				workoutId: workouts[0].id,
				exerciseId: 'bent-over-row-barbell',
				order: 0,
				setType: 'working' as const,
				reps: 8,
				loadKg: 60,
				durationSec: null,
				rpe: null,
				rir: null,
				restSec: null,
				completed: true
			}
		];
		const slices = muscleDistribution(
			workouts,
			sets,
			(exerciseId) => index.musclesById.get(exerciseId) ?? []
		);
		expect(slices).toEqual([{ region: 'back', completedSetCount: 1, share: 1 }]);
	});

	test('catalogue entries also resolve by slug and by name', () => {
		const entry = catalogueEntry({ slug: 'bench-press', name: 'Bench Press' });
		const index = exerciseIdentityIndex([entry], []);
		for (const key of ['bench-press', 'Bench Press', 'bench press']) {
			expect(index.musclesById.get(key)).toEqual(['chest']);
		}
	});

	test('the import full-body fallback charts as unknown, not as Full body', () => {
		const custom = customExercise({
			name: 'Mystery Row',
			primaryMuscles: ['full-body']
		});
		const index = exerciseIdentityIndex([], [custom]);
		expect(index.musclesById.get(custom.slug as string)).toEqual([]);
	});

	test('a custom named like a real full-body catalogue exercise keeps Full body', () => {
		const burpee = catalogueEntry({
			id: 'exercise-burpee',
			slug: 'burpee',
			name: 'Burpee',
			primaryMuscles: ['full-body']
		});
		const custom = customExercise({ name: 'Burpee', primaryMuscles: ['full-body'] });
		const index = exerciseIdentityIndex([burpee], [custom]);
		expect(index.musclesById.get(custom.slug as string)).toEqual(['full-body']);
	});
});
