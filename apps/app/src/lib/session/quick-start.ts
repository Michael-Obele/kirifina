import type { Workout, WorkoutSet } from '@kirifina/shared';
import { nextOrder } from './session';

/** Inputs the Add-to-workout action writes with. Injected so planning
 * stays pure and can be unit-tested without IndexedDB. */
export interface ExerciseStartContext {
	nowIso: string;
	date: string;
	exerciseId: string;
	exerciseName: string;
	/** Ids reserved for a new workout and its first set. */
	workoutId: string;
	setId: string;
}

export interface ExerciseStartPlan {
	workout: Workout;
	set: WorkoutSet;
	/** True when the plan extends an unfinished workout: write only the set. */
	continued: boolean;
}

/** The workout an Add-to-workout action should extend: the most recently
 * created unfinished workout, if one is still open. */
export function openWorkout(workouts: readonly Workout[]): Workout | null {
	let latest: Workout | null = null;
	for (const workout of workouts) {
		if (workout.finishedAt !== null) continue;
		if (latest === null || workout.createdAt > latest.createdAt) latest = workout;
	}
	return latest;
}

function plannedSet(context: ExerciseStartContext, workoutId: string, order: number): WorkoutSet {
	return {
		id: context.setId,
		version: 1,
		createdAt: context.nowIso,
		updatedAt: context.nowIso,
		deletedAt: null,
		workoutId,
		exerciseId: context.exerciseId,
		order,
		setType: 'working',
		reps: null,
		loadKg: null,
		durationSec: null,
		rpe: null,
		rir: null,
		restSec: null,
		completed: false
	};
}

/**
 * Plan the Add-to-workout action: continue the newest unfinished workout
 * with one blank planned set for the exercise, or start a one-exercise
 * workout when none is open. The caller writes plan.workout only when
 * continued is false.
 */
export function planExerciseStart(
	workouts: readonly Workout[],
	sets: readonly WorkoutSet[],
	context: ExerciseStartContext
): ExerciseStartPlan {
	const open = openWorkout(workouts);
	if (open !== null) {
		return {
			workout: open,
			set: plannedSet(context, open.id, nextOrder(sets)),
			continued: true
		};
	}
	const workout: Workout = {
		id: context.workoutId,
		version: 1,
		createdAt: context.nowIso,
		updatedAt: context.nowIso,
		deletedAt: null,
		date: context.date,
		title: context.exerciseName,
		routineId: null,
		routineDayId: null,
		placeId: null,
		notes: 'Started from the exercise library.',
		finishedAt: null
	};
	return { workout, set: plannedSet(context, workout.id, 0), continued: false };
}
