import { describe, expect, test } from 'bun:test';
import type { Workout, WorkoutSet } from '@kirifina/shared';
import {
	applyEffort,
	bumpSetVersion,
	canFinishWorkout,
	completedSetCount,
	corruptRowsForWorkout,
	duplicateSourceFor,
	effortModeForSet,
	elapsedSecBetween,
	exerciseCountForSets,
	formatDurationSec,
	formatKg,
	groupSetsByExercise,
	firstPendingSet,
	isBlankPlannedSet,
	isExerciseComplete,
	nextPendingExerciseIndex,
	prefillValuesFrom,
	sessionRecords,
	insertSetAfter,
	nextOrder,
	parseNullableIntegerInput,
	parseNullableNumberInput,
	prefersDurationTracking,
	plannedSetFrom,
	resolveEffortMode,
	sessionVolumeKg,
	setTypeLabel,
	sortWorkoutsNewestFirst,
	summarizeWorkout,
	validateWorkoutSet
} from './session.ts';

const NOW = '2026-12-10T10:00:00.000Z';
let counter = 0;
function setRecord(overrides: Partial<WorkoutSet> = {}): WorkoutSet {
	counter += 1;
	return {
		id: '11111111-1111-4111-8111-' + String(counter).padStart(12, '0'),
		version: 1,
		createdAt: NOW,
		updatedAt: NOW,
		deletedAt: null,
		workoutId: '22222222-2222-4222-8222-222222222222',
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

function workoutRecord(overrides: Partial<Workout> = {}): Workout {
	return {
		id: '33333333-3333-4333-8333-333333333333',
		version: 1,
		createdAt: NOW,
		updatedAt: NOW,
		deletedAt: null,
		date: '2026-12-10',
		title: 'Chest workout',
		routineId: null,
		routineDayId: null,
		placeId: null,
		notes: '',
		finishedAt: null,
		...overrides
	};
}

describe('validateWorkoutSet', () => {
	test('accepts the picker placeholder row (null reps/load, not completed)', () => {
		const result = validateWorkoutSet(setRecord());
		expect(result.success).toBe(true);
	});

	test('accepts a fully logged completed set', () => {
		const result = validateWorkoutSet(
			setRecord({ reps: 8, loadKg: 60, rpe: 8, restSec: 90, completed: true })
		);
		expect(result.success).toBe(true);
	});

	test('rejects out-of-range effort, load, and reps values', () => {
		expect(validateWorkoutSet(setRecord({ rpe: 11 })).success).toBe(false);
		expect(validateWorkoutSet(setRecord({ rpe: 0 })).success).toBe(false);
		expect(validateWorkoutSet(setRecord({ loadKg: -5 })).success).toBe(false);
		expect(validateWorkoutSet(setRecord({ reps: 1.5 })).success).toBe(false);
		expect(validateWorkoutSet(setRecord({ restSec: -1 })).success).toBe(false);
	});

	test('rejects an unknown set type', () => {
		const bad = { ...setRecord(), setType: 'negativ' };
		expect(validateWorkoutSet(bad).success).toBe(false);
	});

	test('every set type has a label', () => {
		for (const setType of ['working', 'warmup', 'drop', 'failure', 'rest-pause', 'cluster'] as const) {
			expect(setTypeLabel(setType).length).toBeGreaterThan(0);
		}
		expect(setTypeLabel('warmup')).toBe('Warm-up');
	});
});

describe('field parsing', () => {
	test('empty text parses to null for planned rows', () => {
		expect(parseNullableIntegerInput('', 'Reps')).toEqual({ ok: true, value: null });
		expect(parseNullableNumberInput('  ', 'Load')).toEqual({ ok: true, value: null });
	});

	test('whole-number fields accept integers and reject fractions', () => {
		expect(parseNullableIntegerInput('12', 'Reps')).toEqual({ ok: true, value: 12 });
		expect(parseNullableIntegerInput('1.5', 'Reps').ok).toBe(false);
		expect(parseNullableIntegerInput('-3', 'Reps').ok).toBe(false);
	});

	test('RPE is capped at 10 and RIR accepts halves', () => {
		expect(parseNullableNumberInput('11', 'RPE', { min: 1, max: 10 }).ok).toBe(false);
		expect(parseNullableNumberInput('0.5', 'RPE', { min: 1, max: 10 }).ok).toBe(false);
		expect(parseNullableNumberInput('1.5', 'RIR', { min: 0 })).toEqual({ ok: true, value: 1.5 });
		expect(parseNullableNumberInput('abc', 'Load').ok).toBe(false);
	});
});

describe('effort toggle', () => {
	test('applyEffort keeps exactly one of RPE/RIR', () => {
		const base = setRecord({ rpe: 8 });
		const asRir = applyEffort(base, 'rir', 2);
		expect(asRir.rpe).toBeNull();
		expect(asRir.rir).toBe(2);
		const cleared = applyEffort(asRir, 'rir', null);
		expect(cleared.rir).toBeNull();
		expect(cleared.rpe).toBeNull();
	});

	test('effortModeForSet falls back to RPE with no rating', () => {
		expect(effortModeForSet(setRecord())).toBe('rpe');
		expect(effortModeForSet(setRecord({ rir: 3 }))).toBe('rir');
		expect(effortModeForSet(setRecord({ rpe: 7 }))).toBe('rpe');
	});

	test('resolveEffortMode keeps a toggled RIR choice on a fresh both-null set', () => {
		const fresh = setRecord();
		expect(resolveEffortMode(fresh, 'rir')).toBe('rir');
		expect(resolveEffortMode(fresh, null)).toBe('rpe');
		expect(resolveEffortMode(fresh, undefined)).toBe('rpe');
		expect(resolveEffortMode(setRecord({ rir: 2 }), null)).toBe('rir');
		expect(resolveEffortMode(setRecord({ rpe: 8 }), 'rir')).toBe('rir');
	});

	test('corruptRowsForWorkout keeps this workout rows and unattributable rows', () => {
		const rows = [
			{ raw: { workoutId: 'w-1' } },
			{ raw: { workoutId: 'w-2' } },
			{ raw: { reps: 'eight' } },
			{ raw: 'not-an-object' }
		];
		expect(corruptRowsForWorkout(rows, 'w-1')).toEqual([rows[0], rows[2], rows[3]]);
		expect(corruptRowsForWorkout(rows, 'w-2')).toEqual([rows[1], rows[2], rows[3]]);
		expect(corruptRowsForWorkout([], 'w-1')).toEqual([]);
	});
});

describe('prefersDurationTracking', () => {
	test('holds, carries, planks, sits, hangs and stretches are timed', () => {
		for (const name of [
			'Plank',
			'Side Plank',
			'Wall Sit',
			'Farmer Carry',
			'Dead Hang',
			'Cable Pallof Hold',
			'Cat-Cow Stretch'
		]) {
			expect(prefersDurationTracking(name)).toBe(true);
		}
	});

	test('reps exercises that merely mention a timed word stay reps-first', () => {
		for (const name of [
			'Bench Press',
			'Hanging Leg Raise',
			'Plank Jack',
			'Plank Shoulder Tap',
			'Glute Bridge',
			'Jump Rope'
		]) {
			expect(prefersDurationTracking(name)).toBe(false);
		}
		expect(prefersDurationTracking(null)).toBe(false);
		expect(prefersDurationTracking('')).toBe(false);
	});
});

describe('session volume and counts', () => {
	test('volume counts completed sets with reps and load only', () => {
		const sets = [
			setRecord({ reps: 10, loadKg: 60, completed: true }),
			setRecord({ reps: 8, loadKg: 60, completed: true }),
			setRecord({ reps: 12, loadKg: 100, completed: false }),
			setRecord({ completed: true }),
			setRecord({ reps: 5, completed: true })
		];
		expect(sessionVolumeKg(sets)).toBe(1080);
		expect(completedSetCount(sets)).toBe(4);
		expect(canFinishWorkout(sets)).toBe(true);
	});

	test('an all-planned workout cannot finish cleanly', () => {
		const sets = [setRecord()];
		expect(sessionVolumeKg(sets)).toBe(0);
		expect(canFinishWorkout(sets)).toBe(false);
	});

	test('counts distinct exercises', () => {
		const sets = [
			setRecord({ exerciseId: 'a' }),
			setRecord({ exerciseId: 'a' }),
			setRecord({ exerciseId: 'b' })
		];
		expect(exerciseCountForSets(sets)).toBe(2);
	});
});

describe('grouping, duplicates, insertion', () => {
	test('groups by exercise in order and does not mutate input', () => {
		const first = setRecord({ exerciseId: 'ex-a', order: 2 });
		const second = setRecord({ exerciseId: 'ex-b', order: 0 });
		const third = setRecord({ exerciseId: 'ex-a', order: 3 });
		const input = [first, second, third];
		const groups = groupSetsByExercise(input);
		expect(groups.map((g) => g.exerciseId)).toEqual(['ex-b', 'ex-a']);
		expect(groups[1].sets.map((s) => s.order)).toEqual([2, 3]);
		expect(input.map((s) => s.order)).toEqual([2, 0, 3]);
	});

	test('duplicateSourceFor gives the row above or itself when first', () => {
		const group = [setRecord({ order: 0 }), setRecord({ order: 1 }), setRecord({ order: 2 })];
		expect(duplicateSourceFor(group, group[2].id)?.id).toBe(group[1].id);
		expect(duplicateSourceFor(group, group[0].id)?.id).toBe(group[0].id);
		expect(duplicateSourceFor(group, 'missing')).toBeNull();
	});

	test('plannedSetFrom copies values but starts uncompleted', () => {
		const source = setRecord({ reps: 8, loadKg: 60, rpe: 9, completed: true });
		const copy = plannedSetFrom(source, {
			id: '44444444-4444-4444-8444-444444444444',
			nowIso: NOW,
			order: 5
		});
		expect(copy.id).not.toBe(source.id);
		expect(copy.reps).toBe(8);
		expect(copy.completed).toBe(false);
		expect(copy.version).toBe(1);
		expect(validateWorkoutSet(copy).success).toBe(true);
	});

	test('insertSetAfter renumbers every row from 0', () => {
		const a = setRecord({ order: 0 });
		const b = setRecord({ order: 1 });
		const fresh = setRecord({ order: 99 });
		const result = insertSetAfter([a, b], a.id, fresh);
		expect(result.map((s) => s.order)).toEqual([0, 1, 2]);
		expect(result[1].id).toBe(fresh.id);
		expect(nextOrder(result)).toBe(3);
		expect(nextOrder([])).toBe(0);
	});

	test('bumpSetVersion increments version', () => {
		const bumped = bumpSetVersion(setRecord({ version: 2 }), NOW);
		expect(bumped.version).toBe(3);
	});
});

describe('one-exercise paging helpers', () => {
	test('firstPendingSet and exercise completeness', () => {
		const a = setRecord({ exerciseId: 'ex-a', completed: true });
		const b = setRecord({ exerciseId: 'ex-a' });
		const c = setRecord({ exerciseId: 'ex-b', completed: true });
		expect(firstPendingSet([a, b])?.id).toBe(b.id);
		expect(firstPendingSet([a, c])).toBeUndefined();
		expect(isExerciseComplete([a])).toBe(true);
		expect(isExerciseComplete([a, b])).toBe(false);
		expect(isExerciseComplete([])).toBe(false);
	});

	test('nextPendingExerciseIndex moves forward, wraps, and reports none', () => {
		const done = (id: string) => setRecord({ exerciseId: id, completed: true });
		const todo = (id: string) => setRecord({ exerciseId: id });
		const groups = groupSetsByExercise([done('a'), todo('b'), done('c'), todo('d')]);
		expect(nextPendingExerciseIndex(groups, 0)).toBe(1);
		expect(nextPendingExerciseIndex(groups, 2)).toBe(3);
		expect(nextPendingExerciseIndex(groups, 3)).toBe(1);
		expect(nextPendingExerciseIndex(groupSetsByExercise([done('a'), done('b')]), 0)).toBe(-1);
		expect(nextPendingExerciseIndex(groupSetsByExercise([todo('a')]), 0)).toBe(-1);
		expect(nextPendingExerciseIndex([], 0)).toBe(-1);
	});

	test('blank planned sets and prefill values', () => {
		expect(isBlankPlannedSet(setRecord())).toBe(true);
		expect(isBlankPlannedSet(setRecord({ reps: 8 }))).toBe(false);
		expect(isBlankPlannedSet(setRecord({ completed: true }))).toBe(false);
		expect(prefillValuesFrom(setRecord({ reps: 8, loadKg: 60 }))).toEqual({
			reps: 8,
			loadKg: 60,
			durationSec: null
		});
		expect(prefillValuesFrom(setRecord())).toBeNull();
	});

	test('sessionRecords only counts beating a prior best load', () => {
		const prior = [setRecord({ reps: 8, loadKg: 60, completed: true })];
		const heavier = [
			setRecord({ reps: 5, loadKg: 50, completed: true }),
			setRecord({ reps: 6, loadKg: 65, completed: true })
		];
		expect(sessionRecords(heavier, prior)).toEqual([
			{ exerciseId: 'exercise-bench-press', reps: 6, loadKg: 65 }
		]);
		expect(sessionRecords([setRecord({ reps: 8, loadKg: 60, completed: true })], prior)).toEqual([]);
		expect(sessionRecords(heavier, [])).toEqual([]);
		expect(sessionRecords([setRecord({ reps: 6, loadKg: 65 })], prior)).toEqual([]);
	});
});

describe('durations, formatting, summaries', () => {
	test('elapsed seconds clamp at zero and handle bad dates', () => {
		expect(elapsedSecBetween('2026-12-10T10:00:00.000Z', '2026-12-10T10:01:30.000Z')).toBe(90);
		expect(elapsedSecBetween('2026-12-10T10:01:30.000Z', '2026-12-10T10:00:00.000Z')).toBe(0);
		expect(elapsedSecBetween('nope', NOW)).toBe(0);
	});

	test('formats durations and kg', () => {
		expect(formatDurationSec(45)).toBe('0:45');
		expect(formatDurationSec(754)).toBe('12:34');
		expect(formatDurationSec(3725)).toBe('1:02:05');
		expect(formatKg(1080)).toBe('1080');
		expect(formatKg(12.5)).toBe('12.5');
	});

	test('summarizeWorkout reports counts, volume, and duration', () => {
		const workout = workoutRecord({ finishedAt: '2026-12-10T11:00:00.000Z' });
		const sets = [
			setRecord({ reps: 10, loadKg: 50, completed: true }),
			setRecord({ exerciseId: 'other' })
		];
		const summary = summarizeWorkout(workout, sets);
		expect(summary.exerciseCount).toBe(2);
		expect(summary.setCount).toBe(2);
		expect(summary.completedSetCount).toBe(1);
		expect(summary.volumeKg).toBe(500);
		expect(summary.durationSec).toBe(3600);
	});

	test('unfinished workouts have no duration', () => {
		expect(summarizeWorkout(workoutRecord(), []).durationSec).toBeNull();
	});

	test('sorts newest first by date then creation', () => {
		const older = workoutRecord({ id: '55555555-5555-4555-8555-555555555555', date: '2026-12-09' });
		const newerDay = workoutRecord({ id: '66666666-6666-4666-8666-666666666666', date: '2026-12-10' });
		const sorted = sortWorkoutsNewestFirst([older, newerDay]);
		expect(sorted.map((w) => w.date)).toEqual(['2026-12-10', '2026-12-09']);
	});
});