import { describe, expect, test } from 'bun:test';
import type { Workout, WorkoutSet } from '@kirifina/shared';
import {
	availableRecapMonths,
	formatMonthlyRecap,
	isValidMonthKey,
	monthLabel,
	monthRange,
	monthlySeries,
	summarizeMonth
} from './recap.ts';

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
		date: '2026-12-10',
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

/**
 * The spike S1 fixture month (December 2026), also drawn in the canvas
 * measurement. Prior month: bench 10x50 on 2026-11-30.
 * December: 5 workouts, 7 completed sets, 3,250 kg volume,
 * training days Dec 2 and Dec 7-10, bench volume 2,250 kg.
 */
function decemberFixture() {
	const prior = workoutRecord({ date: '2026-11-30' });
	const dec02 = workoutRecord({ date: '2026-12-02' });
	const dec07 = workoutRecord({ date: '2026-12-07' });
	const dec08 = workoutRecord({ date: '2026-12-08' });
	const dec09 = workoutRecord({ date: '2026-12-09' });
	const dec10 = workoutRecord({ date: '2026-12-10' });
	const unfinished = workoutRecord({ date: '2026-12-10', finishedAt: null });
	const workouts = [prior, dec02, dec07, dec08, dec09, dec10, unfinished];
	const sets = [
		setRecord(prior.id, { reps: 10, loadKg: 50 }),
		setRecord(dec02.id, { reps: 10, loadKg: 50 }),
		setRecord(dec07.id, { reps: 10, loadKg: 60 }),
		setRecord(dec07.id, { reps: 8, loadKg: 60 }),
		// Incomplete: never counts, even at 12x100.
		setRecord(dec07.id, { reps: 12, loadKg: 100, completed: false }),
		setRecord(dec08.id, { exerciseId: 'exercise-squat', reps: 5, loadKg: 100 }),
		setRecord(dec08.id, { reps: 5, loadKg: 80 }),
		setRecord(dec09.id, { exerciseId: 'exercise-squat', reps: 5, loadKg: 100 }),
		setRecord(dec10.id, { reps: 3, loadKg: 90 }),
		// Unfinished workout: excluded even though completed.
		setRecord(unfinished.id, { reps: 10, loadKg: 200 })
	];
	return { workouts, sets };
}

const names: Record<string, string> = {
	'exercise-bench-press': 'Bench Press',
	'exercise-squat': 'Squat',
	'exercise-push-up': 'Push-Up'
};
const nameOf = (id: string): string => names[id] ?? id;

describe('month keys', () => {
	test('validates YYYY-MM strictly', () => {
		expect(isValidMonthKey('2026-12')).toBe(true);
		expect(isValidMonthKey('2026-01')).toBe(true);
		expect(isValidMonthKey('2026-13')).toBe(false);
		expect(isValidMonthKey('2026-00')).toBe(false);
		expect(isValidMonthKey('2026-1')).toBe(false);
		expect(isValidMonthKey('junk')).toBe(false);
	});

	test('ranges cover the whole calendar month', () => {
		expect(monthRange('2026-12')).toEqual({ start: '2026-12-01', end: '2026-12-31' });
		expect(monthRange('2026-02')).toEqual({ start: '2026-02-01', end: '2026-02-28' });
		expect(monthRange('2024-02')).toEqual({ start: '2024-02-01', end: '2024-02-29' });
		expect(monthRange('2026-13')).toBeNull();
		expect(monthLabel('2026-12')).toBe('December 2026');
	});
});

describe('available months for the picker', () => {
	test('countable months newest first, current month always included', () => {
		const { workouts, sets } = decemberFixture();
		expect(availableRecapMonths(workouts, sets, '2026-12-10')).toEqual(['2026-12', '2026-11']);
		expect(availableRecapMonths(workouts, sets, '2027-01-15')).toEqual([
			'2027-01',
			'2026-12',
			'2026-11'
		]);
		expect(availableRecapMonths([], [], '2027-01-15')).toEqual(['2027-01']);
	});
});

describe('December 2026 fixture recap', () => {
	test('headline numbers trace to completed sets in finished workouts only', () => {
		const { workouts, sets } = decemberFixture();
		const recap = summarizeMonth(workouts, sets, '2026-12');
		expect(recap.workoutCount).toBe(5);
		expect(recap.completedSetCount).toBe(7);
		expect(recap.volumeKg).toBe(3250);
		expect(recap.trainingDayCount).toBe(5);
		expect(recap.longestStreakDays).toBe(4);
	});

	test('best exercise is bench by volume, with its top set and best Epley', () => {
		const { workouts, sets } = decemberFixture();
		const recap = summarizeMonth(workouts, sets, '2026-12');
		expect(recap.bestExercise?.exerciseId).toBe('exercise-bench-press');
		expect(recap.bestExercise?.volumeKg).toBe(2250);
		expect(recap.bestExercise?.completedSetCount).toBe(5);
		expect(recap.bestExercise?.topLoadKg).toBe(90);
		expect(recap.bestExercise?.topReps).toBe(3);
		expect(recap.bestExercise?.topDate).toBe('2026-12-10');
		expect(recap.bestExercise?.bestEpleyKg).toBeCloseTo(99);
	});

	test('records broken compare month bests with pre-month bests', () => {
		const { workouts, sets } = decemberFixture();
		const recap = summarizeMonth(workouts, sets, '2026-12');
		// Squat had no prior month value, so its December bests are first
		// recorded, not broken records: only the two bench breaks count.
		expect(recap.recordBreakCount).toBe(2);
		expect(recap.recordsBroken.map((r) => r.exerciseId + ':' + r.kind)).toEqual([
			'exercise-bench-press:load',
			'exercise-bench-press:estimated-one-rep-max'
		]);
		const benchLoad = recap.recordsBroken[0];
		expect(benchLoad.previousKg).toBe(50);
		expect(benchLoad.newKg).toBe(90);
		expect(benchLoad.date).toBe('2026-12-10');
		const benchEpley = recap.recordsBroken[1];
		expect(benchEpley.previousKg).toBeCloseTo(66.6667, 3);
		expect(benchEpley.newKg).toBeCloseTo(99);
		expect(recap.firstRecordedCount).toBe(2);
		const squatLoad = recap.firstRecorded[0];
		expect(squatLoad.previousKg).toBeNull();
		expect(squatLoad.newKg).toBe(100);
		expect(squatLoad.date).toBe('2026-12-08');
	});

	test('the prior month alone breaks no records and has its own numbers', () => {
		const { workouts, sets } = decemberFixture();
		const recap = summarizeMonth(workouts, sets, '2026-11');
		expect(recap.workoutCount).toBe(1);
		expect(recap.completedSetCount).toBe(1);
		expect(recap.volumeKg).toBe(500);
		expect(recap.longestStreakDays).toBe(1);
		// First recorded bench sets are not broken records in a first month.
		expect(recap.recordBreakCount).toBe(0);
		expect(recap.firstRecordedCount).toBe(2);
		expect(recap.firstRecorded.every((r) => r.previousKg === null)).toBe(true);
	});

	test('matching the prior best exactly is not a break', () => {
		const prior = workoutRecord({ date: '2026-11-30' });
		const dec = workoutRecord({ date: '2026-12-05' });
		const sets = [
			setRecord(prior.id, { reps: 10, loadKg: 60 }),
			setRecord(dec.id, { reps: 10, loadKg: 60 })
		];
		const recap = summarizeMonth([prior, dec], sets, '2026-12');
		expect(recap.recordBreakCount).toBe(0);
	});
});

describe('empty and invalid months', () => {
	test('a month with no countable sets is all zeros with no best exercise', () => {
		const { workouts, sets } = decemberFixture();
		const recap = summarizeMonth(workouts, sets, '2026-10');
		expect(recap).toEqual({
			firstRecorded: [],
			firstRecordedCount: 0,
			month: '2026-10',
			workoutCount: 0,
			completedSetCount: 0,
			volumeKg: 0,
			trainingDayCount: 0,
			longestStreakDays: 0,
			bestExercise: null,
			recordsBroken: [],
			recordBreakCount: 0
		});
	});

	test('invalid month keys summarize as empty instead of throwing', () => {
		const { workouts, sets } = decemberFixture();
		expect(summarizeMonth(workouts, sets, '2026-13').workoutCount).toBe(0);
		expect(summarizeMonth(workouts, sets, 'junk').completedSetCount).toBe(0);
		expect(summarizeMonth([], [], '2026-12').volumeKg).toBe(0);
	});

	test('bodyweight-only month counts sets and days but breaks no load records', () => {
		const day1 = workoutRecord({ date: '2026-12-03' });
		const day2 = workoutRecord({ date: '2026-12-04' });
		const sets = [
			setRecord(day1.id, { exerciseId: 'exercise-push-up', reps: 15, loadKg: null }),
			setRecord(day2.id, { exerciseId: 'exercise-push-up', reps: 20, loadKg: null })
		];
		const recap = summarizeMonth([day1, day2], sets, '2026-12');
		expect(recap.workoutCount).toBe(2);
		expect(recap.completedSetCount).toBe(2);
		expect(recap.volumeKg).toBe(0);
		expect(recap.longestStreakDays).toBe(2);
		expect(recap.bestExercise?.exerciseId).toBe('exercise-push-up');
		expect(recap.bestExercise?.topLoadKg).toBeNull();
		expect(recap.recordBreakCount).toBe(0);
	});
});

describe('formatted recap and summary text', () => {
	test('metric output carries every headline number as text', () => {
		const { workouts, sets } = decemberFixture();
		const formatted = formatMonthlyRecap(summarizeMonth(workouts, sets, '2026-12'), {
			exerciseName: nameOf,
			units: 'metric'
		});
		expect(formatted.monthLabel).toBe('December 2026');
		expect(formatted.workoutCountText).toBe('5');
		expect(formatted.completedSetCountText).toBe('7');
		expect(formatted.volumeText).toBe('3,250 kg');
		expect(formatted.trainingDayCountText).toBe('5');
		expect(formatted.streakText).toBe('4 days');
		expect(formatted.bestExerciseName).toBe('Bench Press');
		expect(formatted.bestExerciseVolumeText).toBe('2,250 kg');
		expect(formatted.topSetText).toBe('90 kg x 3');
		expect(formatted.recordBreakCountText).toBe('2');
		expect(formatted.firstRecordedCountText).toBe('2');
		expect(formatted.recordLines).toEqual([
			'Bench Press heaviest load: 90 kg (was 50 kg)',
			'Bench Press estimated 1RM (Epley): 99 kg (was 66.7 kg)'
		]);
		expect(formatted.firstRecordedLines).toEqual([
			'Squat heaviest load: 100 kg (first recorded)',
			'Squat estimated 1RM (Epley): 117 kg (first recorded)'
		]);
		expect(formatted.summaryText).toContain('Workouts: 5');
		expect(formatted.summaryText).toContain('Volume: 3,250 kg');
		expect(formatted.summaryText).toContain('Records broken: 2');
		expect(formatted.summaryText).toContain('First recorded: 2');
	});

	test('imperial output converts at render; stored kg never changes', () => {
		const { workouts, sets } = decemberFixture();
		const formatted = formatMonthlyRecap(summarizeMonth(workouts, sets, '2026-12'), {
			exerciseName: nameOf,
			units: 'imperial'
		});
		// 3250 kg x 2.2046226218 = 7165.02 lb, shown without decimals.
		expect(formatted.volumeText).toBe('7,165 lb');
		expect(formatted.topSetText).toBe('198 lb x 3');
	});

	test('empty month formats to a coherent no-data summary', () => {
		const formatted = formatMonthlyRecap(summarizeMonth([], [], '2026-10'), {
			exerciseName: nameOf,
			units: 'metric'
		});
		expect(formatted.bestExerciseName).toBeNull();
		expect(formatted.topSetText).toBeNull();
		expect(formatted.recordLines).toEqual([]);
		expect(formatted.summaryText).toContain('Best exercise: none this month');
		expect(formatted.summaryText).toContain('Records broken: 0');
	});
});

describe('monthlySeries', () => {
	test('ends at the given month, oldest first, reusing the recap counts', () => {
		const { workouts, sets } = decemberFixture();
		const series = monthlySeries(workouts, sets, '2026-12', 3);
		expect(series.map((point) => point.month)).toEqual(['2026-10', '2026-11', '2026-12']);
		expect(series[0]).toEqual({ month: '2026-10', workoutCount: 0, completedSetCount: 0, volumeKg: 0 });
		expect(series[1]).toEqual({ month: '2026-11', workoutCount: 1, completedSetCount: 1, volumeKg: 500 });
		expect(series[2]).toEqual({ month: '2026-12', workoutCount: 5, completedSetCount: 7, volumeKg: 3250 });
		expect(series[2]).toMatchObject({
			workoutCount: summarizeMonth(workouts, sets, '2026-12').workoutCount,
			volumeKg: summarizeMonth(workouts, sets, '2026-12').volumeKg
		});
	});

	test('an invalid end month yields no series', () => {
		const { workouts, sets } = decemberFixture();
		expect(monthlySeries(workouts, sets, '2026-13')).toEqual([]);
		expect(monthlySeries(workouts, sets, 'soon')).toEqual([]);
	});
});

