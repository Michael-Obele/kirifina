import { describe, expect, test } from 'bun:test';
import type { RoutineExercise, Workout, WorkoutSet } from '@kirifina/shared';
import {
	MAX_TARGET_DURATION_SEC,
	MAX_TARGET_REPS,
	MAX_TARGET_SETS,
	anchorDateOf,
	assessTarget,
	buildPlannedSets,
	exercisesForDay,
	isDeloadWeek,
	localDatePartOfInstant,
	mostRecentPerformance,
	mostRecentRoutineDayId,
	mostRecentRoutineDayName,
	nextDeloadWeekIndex,
	nextRotationDayId,
	orderedRoutineDays,
	parseRoutineProvenance,
	performanceSetsFrom,
	planExercise,
	roundUpToHalfKg,
	routineProvenanceNotes,
	weekIndexFromAnchor,
	type PerformanceSet
} from './routine.ts';

// Anchor: Monday 2026-01-05. All dates below are injected fixtures.
const ANCHOR = '2026-01-05';

let counter = 0;
function routineExercise(overrides: Partial<RoutineExercise> = {}): RoutineExercise {
	counter += 1;
	return {
		id: '11111111-1111-4111-8111-' + String(counter).padStart(12, '0'),
		version: 1,
		createdAt: '2026-01-05T08:00:00.000Z',
		updatedAt: '2026-01-05T08:00:00.000Z',
		deletedAt: null,
		routineDayId: '22222222-2222-4222-8222-222222222222',
		exerciseId: 'exercise-bench-press',
		order: 0,
		targetSets: 3,
		targetReps: 8,
		targetDurationSec: null,
		loadGuidance: '',
		notes: '',
		...overrides
	};
}

function perfSet(overrides: Partial<PerformanceSet> = {}): PerformanceSet {
	return {
		exerciseId: 'exercise-bench-press',
		workoutDate: '2026-01-12',
		createdAt: '2026-01-12T18:00:00.000Z',
		order: 0,
		setType: 'working',
		reps: 8,
		loadKg: 60,
		durationSec: null,
		completed: true,
		...overrides
	};
}

function workout(overrides: Partial<Workout> = {}): Workout {
	return {
		id: '33333333-3333-4333-8333-333333333333',
		version: 1,
		createdAt: '2026-01-05T09:00:00.000Z',
		updatedAt: '2026-01-05T09:00:00.000Z',
		deletedAt: null,
		date: '2026-01-05',
		title: 'Push',
		routineId: '44444444-4444-4444-8444-444444444444',
		routineDayId: null,
		placeId: null,
		notes: '',
		finishedAt: null,
		...overrides
	};
}

function workoutSet(workoutId: string, overrides: Partial<WorkoutSet> = {}): WorkoutSet {
	counter += 1;
	return {
		id: '12121212-1212-4121-8121-' + String(counter).padStart(12, '0'),
		version: 1,
		createdAt: '2026-01-12T18:00:00.000Z',
		updatedAt: '2026-01-12T18:00:00.000Z',
		deletedAt: null,
		workoutId,
		exerciseId: 'exercise-bench-press',
		order: 0,
		setType: 'working',
		reps: 8,
		loadKg: 60,
		durationSec: null,
		rpe: null,
		rir: null,
		restSec: null,
		completed: true,
		...overrides
	};
}

describe('anchorDateOf', () => {
	test('derives the local calendar date of the creation instant, not the UTC slice', () => {
		const instant = '2026-01-05T00:30:00.000Z';
		const parsed = new Date(instant);
		const month = String(parsed.getMonth() + 1).padStart(2, '0');
		const day = String(parsed.getDate()).padStart(2, '0');
		const expectedLocal = parsed.getFullYear() + '-' + month + '-' + day;
		expect(anchorDateOf({ createdAt: instant })).toBe(expectedLocal);
		expect(localDatePartOfInstant(instant)).toBe(expectedLocal);
	});

	test('keeps date-only values and falls back to the literal date when unreadable', () => {
		expect(anchorDateOf({ createdAt: '2026-01-05' })).toBe('2026-01-05');
		expect(anchorDateOf({ createdAt: 'garbage' })).toBe('');
	});
});

describe('weekIndexFromAnchor', () => {
	test('anchor day and the rest of its 7-day block are week 1', () => {
		expect(weekIndexFromAnchor(ANCHOR, '2026-01-05')).toBe(1);
		expect(weekIndexFromAnchor(ANCHOR, '2026-01-11')).toBe(1);
	});

	test('each following 7-day block is the next week', () => {
		expect(weekIndexFromAnchor(ANCHOR, '2026-01-12')).toBe(2);
		expect(weekIndexFromAnchor(ANCHOR, '2026-01-18')).toBe(2);
		expect(weekIndexFromAnchor(ANCHOR, '2026-01-19')).toBe(3);
		expect(weekIndexFromAnchor(ANCHOR, '2026-02-02')).toBe(5);
	});

	test('dates before the anchor and unreadable dates clamp to week 1', () => {
		expect(weekIndexFromAnchor(ANCHOR, '2026-01-01')).toBe(1);
		expect(weekIndexFromAnchor(ANCHOR, 'not-a-date')).toBe(1);
		expect(weekIndexFromAnchor('garbage', '2026-01-12')).toBe(1);
	});
});

describe('isDeloadWeek', () => {
	test('every 4th week is a deload week, others are not', () => {
		expect(isDeloadWeek(1, 4)).toBe(false);
		expect(isDeloadWeek(3, 4)).toBe(false);
		expect(isDeloadWeek(4, 4)).toBe(true);
		expect(isDeloadWeek(5, 4)).toBe(false);
		expect(isDeloadWeek(8, 4)).toBe(true);
	});

	test('next deload week index rolls forward to the cadence', () => {
		expect(nextDeloadWeekIndex(1, 4)).toBe(4);
		expect(nextDeloadWeekIndex(4, 4)).toBe(4);
		expect(nextDeloadWeekIndex(5, 4)).toBe(8);
		expect(nextDeloadWeekIndex(3, null)).toBe(3);
	});

	test('no deload cadence means never; cadence 1 means every week', () => {
		expect(isDeloadWeek(4, null)).toBe(false);
		expect(isDeloadWeek(1, 1)).toBe(true);
		expect(isDeloadWeek(7, 1)).toBe(true);
	});
});

describe('rotation', () => {
	test('a 3-day rotation repeats week to week', () => {
		const days = ['day-push', 'day-pull', 'day-legs'];
		let last: string | null = null;
		const started: string[] = [];
		// Two weeks of three starts each: week 2 repeats week 1 exactly.
		for (let index = 0; index < 6; index += 1) {
			const next = nextRotationDayId(days, last);
			expect(next).not.toBeNull();
			started.push(next as string);
			last = next;
		}
		expect(started.slice(0, 3)).toEqual(['day-push', 'day-pull', 'day-legs']);
		expect(started.slice(3, 6)).toEqual(['day-push', 'day-pull', 'day-legs']);
	});

	test('unknown or missing last day starts at the first template; empty list is null', () => {
		expect(nextRotationDayId(['a', 'b'], null)).toBe('a');
		expect(nextRotationDayId(['a', 'b'], 'deleted-day')).toBe('a');
		expect(nextRotationDayId([], null)).toBeNull();
	});
});

describe('orderedRoutineDays and exercisesForDay', () => {
	test('days follow Routine.days order and skip missing or deleted templates', () => {
		const day = (id: string, deletedAt: string | null = null) => ({
			id,
			version: 1,
			createdAt: '2026-01-05T08:00:00.000Z',
			updatedAt: '2026-01-05T08:00:00.000Z',
			deletedAt,
			routineId: '44444444-4444-4444-8444-444444444444',
			name: id,
			lightDay: false
		});
		const ordered = orderedRoutineDays(
			{ days: ['d2', 'missing', 'd1', 'd3'] },
			[day('d1'), day('d2'), day('d3', '2026-01-06T08:00:00.000Z')]
		);
		expect(ordered.map((entry) => entry.id)).toEqual(['d2', 'd1']);
	});

	test('exercises come back in stored order for one day only', () => {
		const dayId = '22222222-2222-4222-8222-222222222222';
		const first = routineExercise({ routineDayId: dayId, order: 1 });
		const second = routineExercise({ routineDayId: dayId, order: 0 });
		const otherDay = routineExercise({ routineDayId: '99999999-9999-4999-8999-999999999999', order: 0 });
		expect(exercisesForDay(dayId, [first, second, otherDay]).map((entry) => entry.id)).toEqual([
			second.id,
			first.id
		]);
	});
});

describe('performanceSetsFrom', () => {
	test('includes only finished, non-deleted workouts (unfinished history excluded)', () => {
		const finished = workout({ finishedAt: '2026-01-12T19:00:00.000Z' });
		const unfinished = workout({
			id: '99999999-9999-4999-8999-999999999999',
			date: '2026-01-19',
			finishedAt: null
		});
		const deleted = workout({
			id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
			date: '2026-01-26',
			finishedAt: '2026-01-26T19:00:00.000Z',
			deletedAt: '2026-01-27T09:00:00.000Z'
		});
		const sets = [
			workoutSet(finished.id, { reps: 8 }),
			workoutSet(unfinished.id, { reps: 12, loadKg: 100 }),
			workoutSet(deleted.id, { reps: 12, loadKg: 100 })
		];
		const performance = performanceSetsFrom([finished, unfinished, deleted], sets);
		expect(performance).toHaveLength(1);
		expect(performance[0].workoutDate).toBe('2026-01-05');
		expect(performance[0].reps).toBe(8);
		// And the abandoned session cannot shadow the finished performance.
		expect(mostRecentPerformance(performance, 'exercise-bench-press')).toHaveLength(1);
	});
});

describe('mostRecentPerformance', () => {
	test('returns only the latest completed workout date for the exercise', () => {
		const history = [
			perfSet({ workoutDate: '2026-01-05', reps: 5 }),
			perfSet({ workoutDate: '2026-01-12', order: 0 }),
			perfSet({ workoutDate: '2026-01-12', order: 1 }),
			perfSet({ workoutDate: '2026-01-19', completed: false, reps: 99 })
		];
		const latest = mostRecentPerformance(history, 'exercise-bench-press');
		expect(latest).toHaveLength(2);
		expect(latest.every((set) => set.workoutDate === '2026-01-12')).toBe(true);
		expect(mostRecentPerformance(history, 'exercise-squat')).toEqual([]);
	});

	test('a warmup-only latest session does not shadow earlier working performance', () => {
		const history = [
			perfSet({ workoutDate: '2026-01-12', order: 0, reps: 8 }),
			perfSet({ workoutDate: '2026-01-19', order: 0, setType: 'warmup', reps: 5, loadKg: 20 }),
			perfSet({ workoutDate: '2026-01-19', order: 1, setType: 'warmup', reps: 5, loadKg: 30 })
		];
		const latest = mostRecentPerformance(history, 'exercise-bench-press');
		expect(latest).toHaveLength(1);
		expect(latest[0].workoutDate).toBe('2026-01-12');
	});

	test('warmup-only history everywhere returns empty', () => {
		const history = [perfSet({ setType: 'warmup' })];
		expect(mostRecentPerformance(history, 'exercise-bench-press')).toEqual([]);
	});
});

describe('half-kg rounding and date validation', () => {
	test('roundUpToHalfKg always lands at or above the value', () => {
		expect(roundUpToHalfKg(60.1)).toBe(60.5);
		expect(roundUpToHalfKg(60.24)).toBe(60.5);
		expect(roundUpToHalfKg(60.5)).toBe(60.5);
		expect(roundUpToHalfKg(60)).toBe(60);
	});

	test('an overflow anchor date is invalid, not rolled into March', () => {
		// 2026-02-31 does not exist; week counting clamps to week 1
		// instead of treating the anchor as 2026-03-03.
		expect(weekIndexFromAnchor('2026-02-31', '2026-03-15')).toBe(1);
		expect(weekIndexFromAnchor('2026-02-28', '2026-03-15')).toBe(3);
	});
});

describe('progression', () => {
	test('increments load by 2.5 kg after a beaten target', () => {
		const history = [
			perfSet({ order: 0, reps: 10 }),
			perfSet({ order: 1, reps: 9 }),
			perfSet({ order: 2, reps: 8 })
		];
		const plan = planExercise(routineExercise({ targetReps: 8 }), history, false);
		expect(plan.beaten).toBe(true);
		expect(plan.loadKg).toBe(62.5);
		expect(plan.reps).toBe(8);
		expect(plan.sets).toBe(3);
		expect(plan.note).toContain('Up 2.5 kg');
	});

	test('repeats the last best load when the target was not beaten', () => {
		const history = [
			perfSet({ order: 0, reps: 8 }),
			perfSet({ order: 1, reps: 8 }),
			perfSet({ order: 2, reps: 6 })
		];
		const plan = planExercise(routineExercise({ targetReps: 8 }), history, false);
		expect(plan.beaten).toBe(false);
		expect(plan.loadKg).toBe(60);
		expect(plan.note).toContain('Repeating 60 kg');
	});

	test('adds 1 rep after a beaten bodyweight target', () => {
		const history = [
			perfSet({ exerciseId: 'exercise-push-up', loadKg: null, reps: 12 }),
			perfSet({ exerciseId: 'exercise-push-up', loadKg: null, reps: 11, order: 1 })
		];
		const plan = planExercise(
			routineExercise({ exerciseId: 'exercise-push-up', targetReps: 10 }),
			history,
			false
		);
		expect(plan.beaten).toBe(true);
		expect(plan.loadKg).toBeNull();
		expect(plan.reps).toBe(13); // best 12 reps beaten, so +1 rep
	});

	test('adds 5 seconds after a beaten bodyweight duration target', () => {
		const history = [
			perfSet({
				exerciseId: 'exercise-plank',
				loadKg: null,
				reps: null,
				durationSec: 70
			}),
			perfSet({
				exerciseId: 'exercise-plank',
				loadKg: null,
				reps: null,
				durationSec: 65,
				order: 1
			})
		];
		const plan = planExercise(
			routineExercise({
				exerciseId: 'exercise-plank',
				targetReps: null,
				targetDurationSec: 60
			}),
			history,
			false
		);
		expect(plan.beaten).toBe(true);
		expect(plan.loadKg).toBeNull();
		expect(plan.durationSec).toBe(75); // best 70 seconds beaten, so +5 seconds
		expect(plan.note).toContain('Up 5 seconds');
	});

	test('no history prefills only the target, with no load', () => {
		const plan = planExercise(routineExercise({ targetReps: 8 }), [], false);
		expect(plan.loadKg).toBeNull();
		expect(plan.reps).toBe(8);
		expect(plan.durationSec).toBeNull();
	});

	test('warm-up sets do not count toward beating the target', () => {
		const history = [
			perfSet({ setType: 'warmup', reps: 12, loadKg: 20 }),
			perfSet({ order: 1, reps: 7 })
		];
		const assessment = assessTarget({ targetReps: 8, targetDurationSec: null }, history);
		expect(assessment.beaten).toBe(false);
		expect(assessment.topLoadKg).toBe(60);
	});
});

describe('deload planning', () => {
	test('deload triggers on the Nth week with one set at 60% load', () => {
		const week = weekIndexFromAnchor(ANCHOR, '2026-02-02'); // week 5? anchor+28d = week 5
		expect(isDeloadWeek(week, 5)).toBe(true);
		const history = [perfSet({ reps: 10 }), perfSet({ order: 1, reps: 9 })];
		const plan = planExercise(routineExercise({ targetReps: 8 }), history, true);
		// Progression load would be 62.5 kg; deload is 60% of that.
		expect(plan.sets).toBe(1);
		expect(plan.loadKg).toBe(37.5);
		expect(plan.reps).toBe(8);
		expect(plan.note).toContain('Deload week');
	});

	test('buildPlannedSets applies the deload reduction to every exercise', () => {
		let idCounter = 0;
		const sets = buildPlannedSets({
			workoutId: '55555555-5555-4555-8555-555555555555',
			exercises: [
				routineExercise({ order: 0, targetSets: 3 }),
				routineExercise({ order: 1, exerciseId: 'exercise-squat', targetSets: 4 })
			],
			history: [perfSet({ reps: 7 })],
			deload: true,
			nowIso: '2026-02-02T09:00:00.000Z',
			makeId: () => '66666666-6666-4666-8666-' + String(++idCounter).padStart(12, '0')
		});
		expect(sets).toHaveLength(2);
		expect(sets.map((set) => set.order)).toEqual([0, 1]);
		expect(sets[0].loadKg).toBe(36); // 60 kg repeated, deload 60% = 36 kg
		expect(sets[1].loadKg).toBeNull(); // no history for squat: no load to deload
		expect(sets.every((set) => !set.completed)).toBe(true);
	});
});

describe('buildPlannedSets', () => {
	test('creates target sets per exercise in order with progression prefill', () => {
		let idCounter = 0;
		const sets = buildPlannedSets({
			workoutId: '55555555-5555-4555-8555-555555555555',
			exercises: [
				routineExercise({ order: 0, targetSets: 2, targetReps: 8 }),
				routineExercise({
					order: 1,
					exerciseId: 'exercise-plank',
					targetSets: 3,
					targetReps: null,
					targetDurationSec: 60
				})
			],
			history: [perfSet({ reps: 8 }), perfSet({ order: 1, reps: 8 })],
			deload: false,
			nowIso: '2026-01-19T09:00:00.000Z',
			makeId: () => '66666666-6666-4666-8666-' + String(++idCounter).padStart(12, '0')
		});
		expect(sets).toHaveLength(5);
		expect(sets.map((set) => set.order)).toEqual([0, 1, 2, 3, 4]);
		expect(sets[0].loadKg).toBe(62.5); // beaten at target reps, so load goes up 2.5 kg
	});

	test('rejects oversized targets before generating planned sets', () => {
		const base = {
			workoutId: '55555555-5555-4555-8555-555555555555',
			history: [] as PerformanceSet[],
			deload: false,
			nowIso: '2026-01-19T09:00:00.000Z',
			makeId: () => '66666666-6666-4666-8666-666666666666'
		};
		expect(() => buildPlannedSets({ ...base, exercises: [routineExercise({ targetSets: MAX_TARGET_SETS + 1 })] })).toThrow('Target sets');
		expect(() => buildPlannedSets({ ...base, exercises: [routineExercise({ targetReps: MAX_TARGET_REPS + 1 })] })).toThrow('Target reps');
		expect(() => buildPlannedSets({ ...base, exercises: [routineExercise({ targetReps: null, targetDurationSec: MAX_TARGET_DURATION_SEC + 1 })] })).toThrow('Target duration');
	});

	test('rejects a day whose total planned sets exceed the cap', () => {
		let idCounter = 0;
		const exercises = Array.from({ length: 11 }, (_, index) =>
			routineExercise({ order: index, targetSets: MAX_TARGET_SETS })
		);
		expect(() =>
			buildPlannedSets({
				workoutId: '55555555-5555-4555-8555-555555555555',
				exercises,
				history: [],
				deload: false,
				nowIso: '2026-01-19T09:00:00.000Z',
				makeId: () => '66666666-6666-4666-8666-' + String(++idCounter).padStart(12, '0')
			})
		).toThrow('more than');
	});
});

describe('provenance', () => {
	test('notes round-trip day name and deload marker', () => {
		const notes = routineProvenanceNotes('Push', true, 4);
		expect(parseRoutineProvenance(notes)).toEqual({ dayName: 'Push', deload: true });
		expect(parseRoutineProvenance(routineProvenanceNotes('Pull', false, 2))).toEqual({
			dayName: 'Pull',
			deload: false
		});
		expect(parseRoutineProvenance('Started from the body map.')).toEqual({
			dayName: null,
			deload: false
		});
	});

	test('most recent started day name wins, newest workout first', () => {
		const older = workout({
			id: '77777777-7777-4777-8777-777777777777',
			date: '2026-01-05',
			notes: routineProvenanceNotes('Push', false, 1)
		});
		const newer = workout({
			id: '88888888-8888-4888-8888-888888888888',
			date: '2026-01-12',
			createdAt: '2026-01-12T09:00:00.000Z',
			notes: routineProvenanceNotes('Pull', false, 2)
		});
		expect(mostRecentRoutineDayName([older, newer])).toBe('Pull');
		expect(mostRecentRoutineDayName([])).toBeNull();
	});

	test('mostRecentRoutineDayId prefers the persisted day id over the notes name', () => {
		const pushId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
		const pullId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
		const days = [
			{ id: pushId, name: 'Push' },
			{ id: pullId, name: 'Pull' }
		];
		// Day was renamed after the session started: notes say the old name,
		// but the persisted id still targets the same day.
		const renamed = workout({
			id: '77777777-7777-4777-8777-777777777777',
			date: '2026-01-12',
			routineDayId: pullId,
			notes: routineProvenanceNotes('Old pull name', false, 2)
		});
		expect(mostRecentRoutineDayId([renamed], days)).toBe(pullId);
		// Duplicate day names: the id disambiguates where the name cannot.
		const duplicateDays = [
			{ id: pushId, name: 'Day A' },
			{ id: pullId, name: 'Day A' }
		];
		const second = workout({
			id: '88888888-8888-4888-8888-888888888888',
			date: '2026-01-19',
			routineDayId: pullId,
			notes: routineProvenanceNotes('Day A', false, 3)
		});
		expect(mostRecentRoutineDayId([second], duplicateDays)).toBe(pullId);
	});

	test('mostRecentRoutineDayId falls back to the notes name only for legacy rows', () => {
		const pushId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
		const days = [{ id: pushId, name: 'Push' }];
		const legacy = workout({
			date: '2026-01-12',
			routineDayId: null,
			notes: routineProvenanceNotes('Push', false, 2)
		});
		expect(mostRecentRoutineDayId([legacy], days)).toBe(pushId);
		// Legacy name no longer matches any day (renamed): unknown, not an
		// older session quietly taking its place.
		const legacyRenamed = workout({
			date: '2026-01-12',
			routineDayId: null,
			notes: routineProvenanceNotes('Renamed away', false, 2)
		});
		const olderWithId = workout({
			id: '88888888-8888-4888-8888-888888888888',
			date: '2026-01-05',
			routineDayId: pushId,
			notes: ''
		});
		expect(mostRecentRoutineDayId([legacyRenamed, olderWithId], days)).toBeNull();
		expect(mostRecentRoutineDayId([], days)).toBeNull();
	});
});
