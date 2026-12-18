import { describe, expect, test } from 'bun:test';
import type { Workout, WorkoutSet } from '@kirifina/shared';
import { openWorkout, planExerciseStart, type ExerciseStartContext } from './quick-start.ts';

const NOW = '2026-12-18T10:00:00.000Z';

function workout(overrides: Partial<Workout> = {}): Workout {
	return {
		id: '11111111-1111-4111-8111-111111111111',
		version: 1,
		createdAt: NOW,
		updatedAt: NOW,
		deletedAt: null,
		date: '2026-12-18',
		title: 'Workout',
		routineId: null,
		routineDayId: null,
		placeId: null,
		notes: '',
		finishedAt: null,
		...overrides
	};
}

function set(overrides: Partial<WorkoutSet> = {}): WorkoutSet {
	return {
		id: '22222222-2222-4222-8222-222222222222',
		version: 1,
		createdAt: NOW,
		updatedAt: NOW,
		deletedAt: null,
		workoutId: '11111111-1111-4111-8111-111111111111',
		exerciseId: 'exercise-bench-press',
		order: 0,
		setType: 'working',
		reps: null,
		loadKg: null,
		durationSec: null,
		rpe: null,
		rir: null,
		restSec: null,
		completed: false,
		...overrides
	};
}

const context: ExerciseStartContext = {
	nowIso: NOW,
	date: '2026-12-18',
	exerciseId: 'exercise-squat',
	exerciseName: 'Squat',
	workoutId: '33333333-3333-4333-8333-333333333333',
	setId: '44444444-4444-4444-8444-444444444444'
};

describe('openWorkout', () => {
	test('is null when every workout is finished', () => {
		expect(openWorkout([workout({ finishedAt: NOW })])).toBeNull();
	});

	test('picks the most recently created unfinished workout', () => {
		const older = workout({ id: 'older', createdAt: '2026-12-17T10:00:00.000Z' });
		const newer = workout({ id: 'newer', createdAt: '2026-12-18T09:00:00.000Z' });
		const finished = workout({ id: 'finished', createdAt: '2026-12-18T11:00:00.000Z', finishedAt: NOW });
		expect(openWorkout([older, finished, newer])?.id).toBe('newer');
	});
});

describe('planExerciseStart', () => {
	test('starts a one-exercise workout when nothing is open', () => {
		const plan = planExerciseStart([], [], context);
		expect(plan.continued).toBe(false);
		expect(plan.workout.id).toBe(context.workoutId);
		expect(plan.workout.title).toBe('Squat');
		expect(plan.workout.finishedAt).toBeNull();
		expect(plan.set.workoutId).toBe(plan.workout.id);
		expect(plan.set.exerciseId).toBe('exercise-squat');
		expect(plan.set.order).toBe(0);
		expect(plan.set.completed).toBe(false);
	});

	test('continues an unfinished workout by appending one blank set', () => {
		const open = workout({ id: 'open' });
		const existing = [set({ order: 0 }), set({ id: 'last', order: 4 })];
		const plan = planExerciseStart([open], existing, context);
		expect(plan.continued).toBe(true);
		expect(plan.workout).toBe(open);
		expect(plan.set.workoutId).toBe('open');
		expect(plan.set.order).toBe(5);
		expect(plan.set.reps).toBeNull();
		expect(plan.set.loadKg).toBeNull();
	});

	test('ignores finished workouts when deciding to continue', () => {
		const plan = planExerciseStart([workout({ finishedAt: NOW })], [], context);
		expect(plan.continued).toBe(false);
		expect(plan.workout.id).toBe(context.workoutId);
	});
});
