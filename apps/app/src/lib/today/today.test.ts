import { describe, expect, test } from 'bun:test';
import type { Routine, RoutineDay, RoutineExercise, Workout, WorkoutSet } from '@kirifina/shared';
import {
	buildTodayDashboard,
	buildWeekdayStrip,
	dominantFamily,
	nextRoutineDay,
	recordsBrokenInLast7Days,
	type TodayInput
} from './today.ts';
import { countableSets } from '../progress/progress.ts';

// Thursday 2026-12-10; its week runs Mon 2026-12-07 to Sun 2026-12-13.
const TODAY = '2026-12-10';
const NOW = '2026-12-10T10:00:00.000Z';

let counter = 0;
function id(): string {
	counter += 1;
	return String(counter).padStart(12, '0');
}

function workoutRecord(overrides: Partial<Workout> = {}): Workout {
	return {
		id: '33333333-3333-4333-8333-' + id(),
		version: 1,
		createdAt: NOW,
		updatedAt: NOW,
		deletedAt: null,
		date: TODAY,
		title: 'Workout',
		routineId: null,
		routineDayId: null,
		placeId: null,
		notes: '',
		finishedAt: NOW,
		...overrides
	};
}

function setRecord(workoutId: string, overrides: Partial<WorkoutSet> = {}): WorkoutSet {
	return {
		id: '11111111-1111-4111-8111-' + id(),
		version: 1,
		createdAt: NOW,
		updatedAt: NOW,
		deletedAt: null,
		workoutId,
		exerciseId: 'exercise-bench-press',
		order: 0,
		setType: 'working',
		reps: null,
		loadKg: null,
		durationSec: null,
		rpe: null,
		rir: null,
		restSec: null,
		completed: true,
		...overrides
	};
}

function routineRecord(overrides: Partial<Routine> = {}): Routine {
	return {
		id: '44444444-4444-4444-8444-' + id(),
		version: 1,
		createdAt: '2026-11-30T10:00:00.000Z',
		updatedAt: NOW,
		deletedAt: null,
		name: 'Starter routine',
		days: [],
		isRotation: true,
		weeklyTarget: 3,
		deloadEveryWeeks: null,
		...overrides
	};
}

function dayRecord(routineId: string, name: string, overrides: Partial<RoutineDay> = {}): RoutineDay {
	return {
		id: '22222222-2222-4222-8222-' + id(),
		version: 1,
		createdAt: NOW,
		updatedAt: NOW,
		deletedAt: null,
		routineId,
		name,
		lightDay: false,
		...overrides
	};
}

function routineExerciseRecord(dayId: string, overrides: Partial<RoutineExercise> = {}): RoutineExercise {
	return {
		id: '55555555-5555-4555-8555-' + id(),
		version: 1,
		createdAt: NOW,
		updatedAt: NOW,
		deletedAt: null,
		routineDayId: dayId,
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

const MUSCLES = new Map([
	['exercise-bench-press', ['chest']],
	['exercise-row', ['back', 'biceps']],
	['exercise-squat', ['quadriceps', 'glutes']]
]);

function baseInput(overrides: Partial<TodayInput> = {}): TodayInput {
	return {
		workouts: [],
		sets: [],
		routines: [],
		routineDays: [],
		routineExercises: [],
		profile: null,
		today: TODAY,
		musclesByExerciseId: MUSCLES,
		...overrides
	};
}

/** One countable workout on a date with the given sets. */
function trained(
	date: string,
	sets: Partial<WorkoutSet>[],
	overrides: Partial<Workout> = {}
): { workout: Workout; sets: WorkoutSet[] } {
	const workout = workoutRecord({ date, ...overrides });
	return {
		workout,
		sets: sets.map((set, index) => setRecord(workout.id, { order: index, ...set }))
	};
}

describe('first run and empty profile', () => {
	test('nothing saved at all is a first run with one clear action, default goal 3 and a 7-day strip', () => {
		const dash = buildTodayDashboard(baseInput());
		expect(dash.isFirstRun).toBe(true);
		expect(dash.hero).toEqual({ kind: 'first-run' });
		expect(dash.countableWorkoutCount).toBe(0);
		expect(dash.completedSetCount).toBe(0);
		expect(dash.weekGoal).toMatchObject({ done: 0, goal: 3, isDefaultGoal: true, percent: 0 });
		expect(dash.streak).toEqual({ current: 0, longest: 0 });
		expect(dash.lastWorkout).toBeNull();
		expect(dash.nextRoutineDay).toBeNull();
		expect(dash.recordsBroken7d).toEqual([]);
		expect(dash.weekdayStrip).toHaveLength(7);
		expect(dash.weekdayStrip[0]).toMatchObject({ date: '2026-12-07', weekdayIndex: 0, isToday: false });
		expect(dash.weekdayStrip[3]).toMatchObject({ date: TODAY, weekdayIndex: 3, isToday: true });
		expect(dash.weekdayStrip[6]).toMatchObject({ date: '2026-12-13', isFuture: true });
		expect(dash.suggestedFocus).toMatchObject({ family: 'push', rationaleKind: 'first-session' });
	});

	test('a profile with no workouts is not a first run: suggested focus prompts the first session', () => {
		const dash = buildTodayDashboard(
			baseInput({ profile: { weeklyGoal: 2, displayName: 'Alex Rider' } })
		);
		expect(dash.isFirstRun).toBe(false);
		expect(dash.hero.kind).toBe('suggested-focus');
		expect(dash.weekGoal).toMatchObject({ goal: 2, isDefaultGoal: false });
	});

	test('a stored weeklyGoal of 0 reads as the unset default, matching Progress', () => {
		const dash = buildTodayDashboard(
			baseInput({ profile: { weeklyGoal: 0, displayName: 'Alex' } })
		);
		expect(dash.weekGoal).toMatchObject({ goal: 3, isDefaultGoal: true });
	});
});

describe('hero precedence', () => {
	test('an unfinished workout resumes first and its sets never count', () => {
		const done = trained('2026-12-09', [{ reps: 10, loadKg: 50 }]);
		const open = workoutRecord({ date: TODAY, title: 'Half done', finishedAt: null });
		const openSets = [
			setRecord(open.id, { reps: 5, loadKg: 80 }),
			setRecord(open.id, { reps: 5, loadKg: 80, completed: false })
		];
		const dash = buildTodayDashboard(
			baseInput({ workouts: [done.workout, open], sets: [...done.sets, ...openSets] })
		);
		expect(dash.hero.kind).toBe('resume');
		if (dash.hero.kind === 'resume') {
			expect(dash.hero.workout.id).toBe(open.id);
			expect(dash.hero.completedSetCount).toBe(1);
			expect(dash.hero.exerciseCount).toBe(1);
		}
		expect(dash.countableWorkoutCount).toBe(1);
		expect(dash.completedSetCount).toBe(1);
		expect(dash.thisWeek.volumeKg).toBe(500);
	});

	test('a countable workout today makes the hero done-today and still names the next routine day', () => {
		const routine = routineRecord({ days: [] });
		const day = dayRecord(routine.id, 'Pull day');
		const withDays = { ...routine, days: [day.id] };
		const todayWorkout = trained(TODAY, [{ reps: 8, loadKg: 40 }]);
		const dash = buildTodayDashboard(
			baseInput({
				workouts: [todayWorkout.workout],
				sets: todayWorkout.sets,
				routines: [withDays],
				routineDays: [day]
			})
		);
		expect(dash.trainedToday).toBe(true);
		expect(dash.workoutsToday).toBe(1);
		expect(dash.hero.kind).toBe('done-today');
		if (dash.hero.kind === 'done-today') {
			expect(dash.hero.nextRoutineDay?.dayName).toBe('Pull day');
		}
	});

	test('week goal met with nothing queued is a rest day, not another workout', () => {
		const monday = trained('2026-12-07', [{ reps: 10, loadKg: 20 }]);
		const dash = buildTodayDashboard(
			baseInput({
				workouts: [monday.workout],
				sets: monday.sets,
				profile: { weeklyGoal: 1, displayName: 'Alex' }
			})
		);
		expect(dash.weekGoal.complete).toBe(true);
		expect(dash.hero).toEqual({ kind: 'rest-day' });
	});
});

describe('week goal, streak, volume and last workout', () => {
	test('numbers trace to completed sets in finished workouts only', () => {
		const monday = trained('2026-12-07', [
			{ reps: 10, loadKg: 60 },
			{ reps: 8, loadKg: 60 },
			{ reps: 12, loadKg: 100, completed: false }
		]);
		const tuesday = trained('2026-12-08', [{ reps: 5, loadKg: 100, exerciseId: 'exercise-squat' }]);
		const wednesday = trained('2026-12-09', [{ reps: 5, loadKg: 20 }], {
			createdAt: '2026-12-09T17:00:00.000Z',
			finishedAt: '2026-12-09T17:42:00.000Z',
			title: 'Wednesday session'
		});
		const dash = buildTodayDashboard(
			baseInput({
				workouts: [monday.workout, tuesday.workout, wednesday.workout],
				sets: [...monday.sets, ...tuesday.sets, ...wednesday.sets],
				profile: { weeklyGoal: 4, displayName: 'Alex' }
			})
		);
		expect(dash.weekGoal).toMatchObject({ done: 3, goal: 4, remaining: 1, percent: 75, complete: false });
		// (10x60 + 8x60) + 5x100 + 5x20; the incomplete 100 kg set never counts.
		expect(dash.thisWeek).toEqual({ volumeKg: 1680, sessionCount: 3, completedSetCount: 4 });
		expect(dash.streak).toEqual({ current: 3, longest: 3 });
		expect(dash.lastWorkout?.workout.id).toBe(wednesday.workout.id);
		expect(dash.lastWorkout).toMatchObject({
			date: '2026-12-09',
			completedSetCount: 1,
			exerciseCount: 1,
			volumeKg: 100,
			durationSec: 2520
		});
		expect(dash.weekdayStrip[0]).toMatchObject({ trained: true, workoutCount: 1, completedSetCount: 2 });
		expect(dash.weekdayStrip[3]).toMatchObject({ trained: false, isToday: true });
	});

	test('current streak survives an untrained today when yesterday counts', () => {
		const tuesday = trained('2026-12-08', [{ reps: 1, loadKg: 10 }]);
		const wednesday = trained('2026-12-09', [{ reps: 1, loadKg: 10 }]);
		const dash = buildTodayDashboard(
			baseInput({ workouts: [tuesday.workout, wednesday.workout], sets: [...tuesday.sets, ...wednesday.sets] })
		);
		expect(dash.streak.current).toBe(2);
	});
});

describe('next routine day', () => {
	test('rotation picks the day after the most recently started day, wraps, counts exercises and flags deload', () => {
		const routine = routineRecord({ isRotation: true, deloadEveryWeeks: 1 });
		const push = dayRecord(routine.id, 'Push day');
		const pull = dayRecord(routine.id, 'Pull day');
		const legs = dayRecord(routine.id, 'Legs day', { lightDay: true });
		const withDays = { ...routine, days: [push.id, pull.id, legs.id] };
		const lastSession = workoutRecord({
			date: '2026-12-08',
			routineId: routine.id,
			routineDayId: pull.id,
			finishedAt: '2026-12-08T18:00:00.000Z'
		});
		const exercises = [
			routineExerciseRecord(legs.id),
			routineExerciseRecord(legs.id, { order: 1, exerciseId: 'exercise-squat' }),
			routineExerciseRecord(push.id)
		];
		const next = nextRoutineDay({
			workouts: [lastSession],
			routines: [withDays],
			routineDays: [push, pull, legs],
			routineExercises: exercises,
			today: TODAY
		});
		expect(next).toMatchObject({
			dayName: 'Legs day',
			routineName: 'Starter routine',
			lightDay: true,
			isRotation: true,
			deload: true,
			exerciseCount: 2,
			position: 3,
			dayCount: 3,
			lastDoneDate: '2026-12-08',
			routineHref: '/train/routines/' + routine.id
		});
	});

	test('a never-started routine wins over a started one; no days means no next day', () => {
		const started = routineRecord({ name: 'Started' });
		const startedDay = dayRecord(started.id, 'A day');
		const fresh = routineRecord({ name: 'Fresh' });
		const freshDay = dayRecord(fresh.id, 'B day');
		const empty = routineRecord({ name: 'Empty' });
		const session = workoutRecord({ date: '2026-12-09', routineId: started.id, finishedAt: NOW });
		const next = nextRoutineDay({
			workouts: [session],
			routines: [{ ...started, days: [startedDay.id] }, { ...fresh, days: [freshDay.id] }, empty],
			routineDays: [startedDay, freshDay],
			routineExercises: [],
			today: TODAY
		});
		expect(next?.routineName).toBe('Fresh');
		expect(next?.dayName).toBe('B day');
		expect(next?.deload).toBe(false);
		expect(
			nextRoutineDay({ workouts: [], routines: [empty], routineDays: [], routineExercises: [], today: TODAY })
		).toBeNull();
	});
});

describe('records broken in the last 7 days', () => {
	test('a heavier load inside the window breaks max-load and estimated-1RM records; first-ever days do not', () => {
		const before = trained('2026-11-20', [{ reps: 5, loadKg: 60 }]);
		const recent = trained('2026-12-08', [
			{ reps: 5, loadKg: 62.5 },
			// Incomplete heavier set: never a record.
			{ reps: 1, loadKg: 120, completed: false }
		]);
		const firstSquat = trained('2026-12-09', [{ exerciseId: 'exercise-squat', reps: 5, loadKg: 100 }]);
		const broken = recordsBrokenInLast7Days(
			[before.workout, recent.workout, firstSquat.workout],
			[...before.sets, ...recent.sets, ...firstSquat.sets],
			TODAY
		);
		expect(broken).toHaveLength(2);
		expect(broken.map((entry) => entry.kind).sort()).toEqual(['estimated-1rm', 'max-load']);
		for (const entry of broken) {
			expect(entry).toMatchObject({ exerciseId: 'exercise-bench-press', date: '2026-12-08' });
		}
		const maxLoad = broken.find((entry) => entry.kind === 'max-load');
		expect(maxLoad).toMatchObject({ valueKg: 62.5, previousBestKg: 60, reps: 5, loadKg: 62.5 });
	});

	test('the window is today plus the previous 6 days, inclusive', () => {
		const before = trained('2026-11-20', [{ reps: 5, loadKg: 60 }]);
		const tooEarly = trained('2026-12-03', [{ reps: 5, loadKg: 70 }]); // 7 days before today
		const edge = trained('2026-12-04', [{ reps: 5, loadKg: 65 }]); // 6 days before today
		const broken = recordsBrokenInLast7Days(
			[before.workout, tooEarly.workout, edge.workout],
			[...before.sets, ...tooEarly.sets, ...edge.sets],
			TODAY
		);
		// 70 kg on 12-03 is outside the window; 65 kg on 12-04 beats the
		// 60 kg prior best recorded before it (prior days win over the
		// out-of-window 70 only through chronology: 65 < 70, so actually
		// no break against 70). Use the edge day alone against 60.
		expect(broken).toEqual([]);
		const edgeOnly = recordsBrokenInLast7Days(
			[before.workout, edge.workout],
			[...before.sets, ...edge.sets],
			TODAY
		);
		expect(edgeOnly.filter((entry) => entry.kind === 'max-load')).toMatchObject([
			{ date: '2026-12-04', valueKg: 65, previousBestKg: 60 }
		]);
	});

	test('two record-breaking days for one exercise give distinct list keys', () => {
		// Regression for the Today crash (each_key_duplicate): the records
		// list keys by date + exerciseId + kind, and one exercise can break
		// the same kind of record on two different days.
		const before = trained('2026-11-20', [{ reps: 5, loadKg: 60 }]);
		const first = trained('2026-12-08', [{ reps: 5, loadKg: 62.5 }]);
		const second = trained('2026-12-09', [{ reps: 5, loadKg: 65 }]);
		const broken = recordsBrokenInLast7Days(
			[before.workout, first.workout, second.workout],
			[...before.sets, ...first.sets, ...second.sets],
			TODAY
		);
		const maxLoad = broken.filter((entry) => entry.kind === 'max-load');
		expect(maxLoad.map((entry) => entry.date).sort()).toEqual(['2026-12-08', '2026-12-09']);
		const keys = broken.map((entry) => entry.date + entry.exerciseId + entry.kind);
		expect(new Set(keys).size).toBe(keys.length);
	});

	test('repeating the same best is not a broken record', () => {
		const before = trained('2026-11-20', [{ reps: 5, loadKg: 60 }]);
		const same = trained('2026-12-09', [{ reps: 5, loadKg: 60 }]);
		expect(
			recordsBrokenInLast7Days([before.workout, same.workout], [...before.sets, ...same.sets], TODAY)
		).toEqual([]);
	});
});

describe('suggested focus rotation', () => {
	test('dominant family counts a set once per family in its primary muscles', () => {
		const squatDay = trained(TODAY, [
			{ exerciseId: 'exercise-squat', reps: 5, loadKg: 80 },
			{ exerciseId: 'exercise-bench-press', reps: 5, loadKg: 60 },
			{ exerciseId: 'exercise-bench-press', reps: 5, loadKg: 60 }
		]);
		const entries = countableSets([squatDay.workout], squatDay.sets);
		// Squat maps to legs only (quadriceps/glutes share one family).
		expect(dominantFamily(entries, MUSCLES)).toBe('push');
	});

	test('prefers the family usually trained on this weekday when it differs from the last session', () => {
		const lastThursday = trained('2026-12-03', [
			{ exerciseId: 'exercise-squat', reps: 5, loadKg: 80 },
			{ exerciseId: 'exercise-squat', reps: 5, loadKg: 80 }
		]);
		const yesterdayPush = trained('2026-12-09', [
			{ reps: 8, loadKg: 60 },
			{ reps: 8, loadKg: 60 }
		]);
		const dash = buildTodayDashboard(
			baseInput({
				workouts: [lastThursday.workout, yesterdayPush.workout],
				sets: [...lastThursday.sets, ...yesterdayPush.sets]
			})
		);
		expect(dash.suggestedFocus).toMatchObject({
			family: 'legs',
			rationaleKind: 'weekday',
			lastFamily: 'push',
			weekdayFamily: 'legs'
		});
		expect(dash.suggestedFocus.rationale).toContain('Thursday');
		expect(dash.hero.kind).toBe('suggested-focus');
	});

	test('rotates away from the most recent family and skips yesterday family', () => {
		const lastThursdayLegs = trained('2026-12-03', [
			{ exerciseId: 'exercise-squat', reps: 5, loadKg: 80 }
		]);
		const tuesdayPull = trained('2026-12-08', [
			{ exerciseId: 'exercise-row', reps: 8, loadKg: 50 },
			{ exerciseId: 'exercise-row', reps: 8, loadKg: 50 }
		]);
		const yesterdayLegs = trained('2026-12-09', [
			{ exerciseId: 'exercise-squat', reps: 5, loadKg: 80 },
			{ exerciseId: 'exercise-squat', reps: 5, loadKg: 80 }
		]);
		const dash = buildTodayDashboard(
			baseInput({
				workouts: [lastThursdayLegs.workout, tuesdayPull.workout, yesterdayLegs.workout],
				sets: [...lastThursdayLegs.sets, ...tuesdayPull.sets, ...yesterdayLegs.sets]
			})
		);
		// Weekday family (legs) is yesterday's family, so it is skipped;
		// rotation after the most recent session (legs on 12-09) also
		// skips legs. The most recent countable workout is yesterday's
		// legs session, so push rotates in.
		expect(dash.suggestedFocus.family).toBe('push');
		expect(dash.suggestedFocus.rationaleKind).toBe('rotation');
		expect(dash.suggestedFocus.regions).toEqual(['chest', 'shoulders', 'triceps']);
	});

	test('matching exercise count comes from the injected counter and defaults to null', () => {
		const monday = trained('2026-12-07', [{ reps: 8, loadKg: 60 }]);
		const withCount = buildTodayDashboard(
			baseInput({
				workouts: [monday.workout],
				sets: monday.sets,
				exerciseCountForRegions: (regions) => (regions.includes('chest') ? 12 : 0)
			})
		);
		// Last family push -> pull rotates in; pull regions have no chest.
		expect(withCount.suggestedFocus.family).toBe('pull');
		expect(withCount.suggestedFocus.matchingExerciseCount).toBe(0);
		const without = buildTodayDashboard(
			baseInput({ workouts: [monday.workout], sets: monday.sets })
		);
		expect(without.suggestedFocus.matchingExerciseCount).toBeNull();
	});
});

describe('weekday strip', () => {
	test('strip marks trained days with counts and leaves future days future', () => {
		const monday = trained('2026-12-07', [{ reps: 10, loadKg: 60 }, { reps: 8, loadKg: 60 }]);
		const strip = buildWeekdayStrip([monday.workout], monday.sets, TODAY);
		expect(strip[0]).toMatchObject({
			date: '2026-12-07',
			trained: true,
			completedSetCount: 2,
			workoutCount: 1,
			isFuture: false
		});
		expect(strip[5]).toMatchObject({ date: '2026-12-12', trained: false, isFuture: true });
	});
});
