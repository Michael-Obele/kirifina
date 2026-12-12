import { describe, expect, test } from 'bun:test';
import type { Workout, WorkoutSet } from '@kirifina/shared';
import {
	addDays,
	formatDisplayNumberCompact,
	formatDisplayWeight,
	buildHeatmap,
	convertKgToDisplay,
	countableSets,
	countableTrainingDates,
	currentStreak,
	currentWeekRange,
	estimatedOneRepMaxBrzycki,
	estimatedOneRepMaxEpley,
	exercisesWithOneRepMaxData,
	heatmapLevel,
	heatmapMonthSummaries,
	isValidDateString,
	localDateString,
	longestStreak,
	mondayOfWeek,
	muscleDistribution,
	oneRepMaxSeries,
	personalRecords,
	setTypeWeeklySeries,
	resolveWeeklyGoal,
	summarizeProgress,
	sundayOfWeek,
	totalVolumeKg,
	weeklyGoalProgress,
	weeklyVolumeSeries,
	workoutDurations,
	workoutsThisWeek
} from './progress.ts';

const TODAY = '2026-12-10'; // Thursday; its week runs Mon 2026-12-07 to Sun 2026-12-13.
const NOW = '2026-12-10T10:00:00.000Z';
let counter = 0;

function workoutRecord(overrides: Partial<Workout> = {}): Workout {
	counter += 1;
	return {
		id: '33333333-3333-4333-8333-' + String(counter).padStart(12, '0'),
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
	counter += 1;
	return {
		id: '11111111-1111-4111-8111-' + String(counter).padStart(12, '0'),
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

/** Known week: Mon 2026-12-07 to today, plus distractors that must not count. */
function weekFixture() {
	const monday = workoutRecord({ date: '2026-12-07' });
	const tuesday = workoutRecord({ date: '2026-12-08' });
	const wednesday = workoutRecord({ date: '2026-12-09' });
	const thursday = workoutRecord({ date: '2026-12-10' });
	const previousWeek = workoutRecord({ date: '2026-12-02' });
	const unfinished = workoutRecord({ date: '2026-12-10', finishedAt: null });
	const workouts = [monday, tuesday, wednesday, thursday, previousWeek, unfinished];
	const sets = [
		setRecord(monday.id, { reps: 10, loadKg: 60 }),
		setRecord(monday.id, { reps: 8, loadKg: 60 }),
		// Incomplete: never counts, even though it is the heaviest bench set.
		setRecord(monday.id, { reps: 12, loadKg: 100, completed: false }),
		setRecord(tuesday.id, { exerciseId: 'exercise-squat', reps: 5, loadKg: 100 }),
		setRecord(tuesday.id, { reps: 5, loadKg: 80 }),
		setRecord(wednesday.id, { exerciseId: 'exercise-squat', reps: 5, loadKg: 100 }),
		setRecord(thursday.id, { reps: 3, loadKg: 90 }),
		setRecord(previousWeek.id, { reps: 10, loadKg: 50 }),
		// Unfinished workout: its completed set is still excluded.
		setRecord(unfinished.id, { reps: 10, loadKg: 200 })
	];
	return { workouts, sets };
}

describe('calendar dates are timezone-safe', () => {
	test('localDateString uses local calendar fields', () => {
		expect(localDateString(new Date(2026, 0, 15, 23, 30))).toBe('2026-01-15');
		expect(localDateString(new Date(2026, 11, 31, 0, 5))).toBe('2026-12-31');
	});

	test('weeks run Monday to Sunday', () => {
		expect(mondayOfWeek(TODAY)).toBe('2026-12-07');
		expect(sundayOfWeek(TODAY)).toBe('2026-12-13');
		expect(mondayOfWeek('2026-12-13')).toBe('2026-12-07');
		expect(currentWeekRange(TODAY)).toEqual({ start: '2026-12-07', end: '2026-12-13' });
	});

	test('day arithmetic crosses month, leap day and year boundaries', () => {
		expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
		expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
		expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
		expect(isValidDateString('2026-02-30')).toBe(false);
		expect(isValidDateString('2026-13-01')).toBe(false);
		expect(isValidDateString('2026-12-10')).toBe(true);
	});
});

describe('countable sets: incomplete and unfinished never count', () => {
	test('only completed sets in finished workouts are countable', () => {
		const { workouts, sets } = weekFixture();
		// 9 sets stored, minus 1 incomplete and 1 in the unfinished workout.
		expect(countableSets(workouts, sets)).toHaveLength(7);
		expect(countableTrainingDates(workouts, sets)).toEqual([
			'2026-12-02',
			'2026-12-07',
			'2026-12-08',
			'2026-12-09',
			'2026-12-10'
		]);
	});

	test('deleted workouts and sets are excluded', () => {
		const deletedWorkout = workoutRecord({ deletedAt: NOW });
		const live = workoutRecord({ date: '2026-12-09' });
		const sets = [
			setRecord(deletedWorkout.id, { reps: 10, loadKg: 60 }),
			setRecord(live.id, { reps: 10, loadKg: 60, deletedAt: NOW }),
			setRecord(live.id, { reps: 5, loadKg: 60 })
		];
		expect(countableSets([deletedWorkout, live], sets)).toHaveLength(1);
		expect(totalVolumeKg([deletedWorkout, live], sets)).toBe(300);
	});
});

describe('weekly volume and this-week counts', () => {
	test('known sets produce known volume', () => {
		const { workouts, sets } = weekFixture();
		// (10x60 + 8x60) + (5x100 + 5x80) + 5x100 + 3x90 + previous week 10x50.
		expect(totalVolumeKg(workouts, sets)).toBe(3250);
		expect(workoutsThisWeek(workouts, sets, TODAY)).toBe(4);
	});

	test('the current week bucket holds this week only', () => {
		const { workouts, sets } = weekFixture();
		const series = weeklyVolumeSeries(workouts, sets, TODAY, 12);
		expect(series).toHaveLength(12);
		const current = series[series.length - 1];
		const previous = series[series.length - 2];
		expect(current.weekStart).toBe('2026-12-07');
		expect(current.volumeKg).toBe(2750);
		expect(current.workoutCount).toBe(4);
		expect(current.completedSetCount).toBe(6);
		expect(previous.volumeKg).toBe(500);
		expect(previous.workoutCount).toBe(1);
	});

	test('zero weeks and empty history stay zero', () => {
		const series = weeklyVolumeSeries([], [], TODAY, 3);
		expect(series).toHaveLength(3);
		expect(series.every((bucket) => bucket.volumeKg === 0)).toBe(true);
		expect(summarizeProgress([], [], TODAY)).toEqual({
			totalVolumeKg: 0,
			workoutsThisWeek: 0,
			currentStreakDays: 0,
			longestStreakDays: 0,
			countableWorkoutCount: 0,
			completedSetCount: 0,
			trainingDayCount: 0
		});
	});
});

describe('streaks', () => {
	test('consecutive days ending today form the current streak', () => {
		const dates = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'];
		expect(currentStreak(dates, TODAY)).toBe(4);
	});

	test('yesterday ending still counts while today is unfinished', () => {
		expect(currentStreak(['2026-12-08', '2026-12-09'], TODAY)).toBe(2);
	});

	test('a gap yesterday breaks the streak to zero', () => {
		expect(currentStreak(['2026-12-07', '2026-12-08'], TODAY)).toBe(0);
		expect(currentStreak([], TODAY)).toBe(0);
	});

	test('streaks cross month and leap-day boundaries', () => {
		expect(currentStreak(['2026-11-29', '2026-11-30', '2026-12-01'], '2026-12-01')).toBe(3);
		expect(currentStreak(['2024-02-28', '2024-02-29', '2024-03-01'], '2024-03-01')).toBe(3);
	});

	test('longest streak is the best run anywhere in history', () => {
		const dates = [
			'2026-11-26',
			'2026-11-27',
			'2026-11-28',
			'2026-11-29',
			'2026-11-30',
			'2026-12-09',
			'2026-12-10'
		];
		expect(longestStreak(dates)).toBe(5);
		expect(longestStreak([])).toBe(0);
	});

	test('the week fixture streak ends today', () => {
		const { workouts, sets } = weekFixture();
		const summary = summarizeProgress(workouts, sets, TODAY);
		expect(summary.currentStreakDays).toBe(4);
		expect(summary.longestStreakDays).toBe(4);
		expect(summary.countableWorkoutCount).toBe(5);
		expect(summary.completedSetCount).toBe(7);
	});
});

describe('weekly goal', () => {
	test('profile goal wins; a missing or zero goal resolves to the labelled default', () => {
		expect(resolveWeeklyGoal(4)).toEqual({ goal: 4, isDefault: false });
		expect(resolveWeeklyGoal(0)).toEqual({ goal: 3, isDefault: true });
		expect(resolveWeeklyGoal(undefined)).toEqual({ goal: 3, isDefault: true });
	});

	test('progress is workouts this week against the goal', () => {
		const { workouts, sets } = weekFixture();
		expect(weeklyGoalProgress(workouts, sets, TODAY, 3)).toEqual({
			workoutsThisWeek: 4,
			goal: 3,
			remaining: 0,
			percent: 100,
			complete: true
		});
		const mondayOnly = workouts.filter((w) => w.date === '2026-12-07');
		const mondaySets = sets.filter((s) => mondayOnly.some((w) => w.id === s.workoutId));
		expect(weeklyGoalProgress(mondayOnly, mondaySets, TODAY, 3)).toEqual({
			workoutsThisWeek: 1,
			goal: 3,
			remaining: 2,
			percent: 33,
			complete: false
		});
	});
});

describe('estimated 1RM formulas', () => {
	test('Epley and Brzycki agree on the classic fixtures', () => {
		expect(estimatedOneRepMaxEpley(60, 10)).toBe(80);
		expect(estimatedOneRepMaxBrzycki(60, 10)).toBeCloseTo(80);
		// Epley overshoots at a single rep by design: 100 x (1 + 1/30).
		expect(estimatedOneRepMaxEpley(100, 1)).toBeCloseTo(103.3333, 3);
		expect(estimatedOneRepMaxBrzycki(100, 1)).toBe(100);
		expect(estimatedOneRepMaxEpley(100, 5)).toBeCloseTo(116.6667, 3);
		expect(estimatedOneRepMaxBrzycki(100, 5)).toBeCloseTo(112.5);
	});

	test('invalid inputs produce null, never a number', () => {
		expect(estimatedOneRepMaxEpley(0, 10)).toBeNull();
		expect(estimatedOneRepMaxEpley(60, 0)).toBeNull();
		expect(estimatedOneRepMaxBrzycki(100, 37)).toBeNull();
		expect(estimatedOneRepMaxBrzycki(100, 40)).toBeNull();
		expect(estimatedOneRepMaxBrzycki(0, 5)).toBeNull();
	});
});

describe('records and 1RM series', () => {
	test('best set by Epley wins each day; incomplete sets never win', () => {
		const { workouts, sets } = weekFixture();
		const series = oneRepMaxSeries(workouts, sets, 'exercise-bench-press');
		expect(series.map((point) => point.date)).toEqual([
			'2026-12-02',
			'2026-12-07',
			'2026-12-08',
			'2026-12-10'
		]);
		const monday = series.find((point) => point.date === '2026-12-07');
		// The incomplete 12x100 (Epley 140) must not appear here.
		expect(monday?.loadKg).toBe(60);
		expect(monday?.reps).toBe(10);
		expect(monday?.epleyKg).toBeCloseTo(80);
		expect(monday?.brzyckiKg).toBeCloseTo(80);
		const thursday = series.find((point) => point.date === '2026-12-10');
		expect(thursday?.epleyKg).toBeCloseTo(99);
	});

	test('records report max load and best estimated 1RM per exercise', () => {
		const { workouts, sets } = weekFixture();
		const records = personalRecords(workouts, sets);
		expect(records.map((record) => record.exerciseId)).toEqual([
			'exercise-squat',
			'exercise-bench-press'
		]);
		const squat = records[0];
		expect(squat.maxLoadKg).toBe(100);
		expect(squat.bestOneRepMax?.epleyKg).toBeCloseTo(116.6667, 3);
		expect(squat.bestOneRepMax?.brzyckiKg).toBeCloseTo(112.5);
		expect(squat.totalVolumeKg).toBe(1000);
		const bench = records[1];
		expect(bench.maxLoadKg).toBe(90);
		expect(bench.maxLoadSet.date).toBe('2026-12-10');
		expect(bench.maxLoadSet.reps).toBe(3);
		expect(bench.bestOneRepMax?.epleyKg).toBeCloseTo(99);
		expect(bench.bestOneRepMax?.brzyckiKg).toBeCloseTo(95.2941, 3);
		expect(bench.totalVolumeKg).toBe(2250);
		expect(bench.completedSetCount).toBe(5);
		expect(bench.lastTrainedDate).toBe('2026-12-10');
	});

	test('exercises with loads are listed, most recently trained first', () => {
		const { workouts, sets } = weekFixture();
		const ids = exercisesWithOneRepMaxData(workouts, sets);
		expect(ids).toContain('exercise-bench-press');
		expect(ids).toContain('exercise-squat');
		expect(ids[0]).toBe('exercise-bench-press');
	});

	test('bodyweight-only history has volume-free records none', () => {
		const day = workoutRecord({ date: '2026-12-09' });
		const sets = [setRecord(day.id, { exerciseId: 'exercise-push-up', reps: 15, loadKg: null })];
		expect(personalRecords([day], sets)).toEqual([]);
		expect(oneRepMaxSeries([day], sets, 'exercise-push-up')).toEqual([]);
		expect(totalVolumeKg([day], sets)).toBe(0);
		// The completed bodyweight set still makes its day a training day.
		expect(summarizeProgress([day], sets, '2026-12-09').trainingDayCount).toBe(1);
	});
});

describe('heatmap buckets', () => {
	test('levels step at 1-3, 4-7, 8-12 and 13+ completed sets', () => {
		expect(heatmapLevel(0)).toBe(0);
		expect(heatmapLevel(1)).toBe(1);
		expect(heatmapLevel(3)).toBe(1);
		expect(heatmapLevel(4)).toBe(2);
		expect(heatmapLevel(7)).toBe(2);
		expect(heatmapLevel(8)).toBe(3);
		expect(heatmapLevel(12)).toBe(3);
		expect(heatmapLevel(13)).toBe(4);
	});

	test('known days produce known buckets; incomplete sets are excluded', () => {
		const { workouts, sets } = weekFixture();
		const days = buildHeatmap(workouts, sets, TODAY, 10);
		expect(days).toHaveLength(10);
		expect(days[0].date).toBe('2026-12-01');
		expect(days[days.length - 1].date).toBe(TODAY);
		const monday = days.find((day) => day.date === '2026-12-07');
		expect(monday).toEqual({
			date: '2026-12-07',
			level: 1,
			workoutCount: 1,
			completedSetCount: 2,
			volumeKg: 1080
		});
		const tuesday = days.find((day) => day.date === '2026-12-08');
		expect(tuesday?.completedSetCount).toBe(2);
		expect(tuesday?.volumeKg).toBe(900);
		const rest = days.find((day) => day.date === '2026-12-05');
		expect(rest?.level).toBe(0);
		expect(rest?.completedSetCount).toBe(0);
	});

	test('a thirteen-set day reaches level 4', () => {
		const day = workoutRecord({ date: '2026-12-09' });
		const sets = Array.from({ length: 13 }, () =>
			setRecord(day.id, { reps: 1, loadKg: 10 })
		);
		const days = buildHeatmap([day], sets, '2026-12-10', 3);
		const target = days.find((entry) => entry.date === '2026-12-09');
		expect(target?.level).toBe(4);
		expect(target?.completedSetCount).toBe(13);
		expect(target?.volumeKg).toBe(130);
	});

	test('month summaries aggregate the window for the text equivalent', () => {
		const { workouts, sets } = weekFixture();
		const summaries = heatmapMonthSummaries(buildHeatmap(workouts, sets, TODAY, 40));
		// 40 days ending 2026-12-10 starts 2026-11-01.
		expect(summaries.map((summary) => summary.month)).toEqual(['2026-11', '2026-12']);
		const november = summaries.find((summary) => summary.month === '2026-11');
		expect(november?.trainingDays).toBe(0);
		// Window starts 2026-11-01, so November is a full month; December
		// holds only Dec 1-10 of the window ending today, hence partial.
		expect(november?.partial).toBe(false);
		expect(november?.daysInWindow).toBe(30);
		const december = summaries.find((summary) => summary.month === '2026-12');
		expect(december?.partial).toBe(true);
		expect(december?.daysInWindow).toBe(10);
		// Dec 2 (previous week) plus Dec 7-10.
		expect(december?.trainingDays).toBe(5);
		expect(december?.completedSetCount).toBe(7);
		expect(december?.volumeKg).toBe(3250);
	});

	test('the default window is the last 365 days ending today', () => {
		const days = buildHeatmap([], [], TODAY);
		expect(days).toHaveLength(365);
		expect(days[days.length - 1].date).toBe(TODAY);
		expect(days[0].date).toBe('2025-12-11');
	});
});

describe('display units', () => {
	test('kg stays kg and imperial converts at render', () => {
		expect(convertKgToDisplay(100, 'metric')).toBe(100);
		expect(convertKgToDisplay(100, 'imperial')).toBeCloseTo(220.4623, 3);
	});

	test('display formatting drops decimals for large figures and compacts thousands', () => {
		expect(formatDisplayWeight(2750, 'metric')).toBe('2,750');
		expect(formatDisplayWeight(62.5, 'metric')).toBe('62.5');
		expect(formatDisplayWeight(100, 'imperial')).toBe('220');
		expect(formatDisplayNumberCompact(2750)).toBe('2.8k');
		expect(formatDisplayNumberCompact(500)).toBe('500');
	});
});

describe('muscle distribution, set-type weeks and durations', () => {
	test('muscleDistribution counts countable sets per primary region, unknown as other', () => {
		const monday = workoutRecord({ date: '2026-12-07' });
		const tuesday = workoutRecord({ date: '2026-12-08' });
		const unfinished = workoutRecord({ date: '2026-12-08', finishedAt: null });
		const workouts = [monday, tuesday, unfinished];
		const sets = [
			setRecord(monday.id, { reps: 10, loadKg: 60 }),
			setRecord(monday.id, { reps: 8, loadKg: 60 }),
			setRecord(monday.id, { exerciseId: 'exercise-squat', reps: 5, loadKg: 100 }),
			setRecord(tuesday.id, { exerciseId: 'exercise-mystery', reps: 5, loadKg: 20 }),
			setRecord(tuesday.id, { reps: 12, loadKg: 100, completed: false }),
			setRecord(unfinished.id, { reps: 10, loadKg: 60 })
		];
		const regions = (exerciseId: string) =>
			exerciseId === 'exercise-bench-press'
				? (['chest'] as const)
				: exerciseId === 'exercise-squat'
					? (['quadriceps', 'glutes'] as const)
					: ([] as const);
		const slices = muscleDistribution(workouts, sets, regions);
		expect(slices.map((slice) => slice.region)).toEqual(['chest', 'glutes', 'other', 'quadriceps']);
		expect(slices[0]?.completedSetCount).toBe(2);
		expect(slices[0]?.share).toBeCloseTo(2 / 5);
		expect(slices.reduce((sum, slice) => sum + slice.share, 0)).toBeCloseTo(1);
		expect(muscleDistribution([], [], regions)).toEqual([]);
	});

	test('setTypeWeeklySeries groups completed sets by Monday week and type', () => {
		const priorWeek = workoutRecord({ date: '2026-12-02' });
		const monday = workoutRecord({ date: '2026-12-07' });
		const sets = [
			setRecord(priorWeek.id, { setType: 'failure', reps: 5, loadKg: 40 }),
			setRecord(monday.id, { setType: 'working', reps: 10, loadKg: 60 }),
			setRecord(monday.id, { setType: 'working', reps: 8, loadKg: 60 }),
			setRecord(monday.id, { setType: 'warmup', reps: 10, loadKg: 20 }),
			setRecord(monday.id, { setType: 'rest-pause', reps: 12, loadKg: 50 }),
			setRecord(monday.id, { setType: 'drop', reps: 10, loadKg: 60, completed: false })
		];
		const series = setTypeWeeklySeries([priorWeek, monday], sets, TODAY, 2);
		expect(series.map((bucket) => bucket.weekStart)).toEqual(['2026-11-30', '2026-12-07']);
		expect(series[0]).toMatchObject({ failure: 1, totalCompletedSetCount: 1 });
		expect(series[1]).toMatchObject({
			working: 2,
			warmup: 1,
			restPause: 1,
			drop: 0,
			totalCompletedSetCount: 4
		});
	});

	test('workoutDurations keeps countable workouts with a positive elapsed span only', () => {
		const hour = workoutRecord({
			date: '2026-12-07',
			createdAt: '2026-12-07T10:00:00.000Z',
			finishedAt: '2026-12-07T11:00:00.000Z'
		});
		const zeroSpan = workoutRecord({
			date: '2026-12-08',
			createdAt: '2026-12-08T10:00:00.000Z',
			finishedAt: '2026-12-08T10:00:00.000Z'
		});
		const unfinished = workoutRecord({ date: '2026-12-09', finishedAt: null });
		const noCompleted = workoutRecord({
			date: '2026-12-10',
			createdAt: '2026-12-10T10:00:00.000Z',
			finishedAt: '2026-12-10T11:30:00.000Z'
		});
		const workouts = [hour, zeroSpan, unfinished, noCompleted];
		const sets = [
			setRecord(hour.id, { reps: 10, loadKg: 60 }),
			setRecord(zeroSpan.id, { reps: 10, loadKg: 60 }),
			setRecord(unfinished.id, { reps: 10, loadKg: 60 }),
			setRecord(noCompleted.id, { reps: 10, loadKg: 60, completed: false })
		];
		const points = workoutDurations(workouts, sets);
		expect(points).toHaveLength(1);
		expect(points[0]).toMatchObject({
			workoutId: hour.id,
			date: '2026-12-07',
			durationSec: 3600,
			completedSetCount: 1
		});
		expect(points[0]?.durationMinutes).toBe(60);
	});
});

