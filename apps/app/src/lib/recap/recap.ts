import type { UnitsPreference, Workout, WorkoutSet } from '@kirifina/shared';
import {
	countableSets,
	estimatedOneRepMaxEpley,
	isValidDateString,
	localDateString,
	longestStreak,
	type CountableSet
} from '$lib/progress/progress';
import { displayUnitLabel, formatDisplayWeight } from '$lib/body/units';

/**
 * Pure monthly recap derivations (M4-T4, spike S1).
 *
 * Recorded rules, pinned by recap.test.ts and shown in the UI:
 * - Only countable sets count: completed sets inside finished workouts
 *   (the same rule as Progress, via countableSets). A month is the
 *   workout local calendar date (YYYY-MM-DD) sliced to YYYY-MM.
 * - Volume is reps x loadKg for completed sets with both logged
 *   (canonical kg), matching Progress and the live session.
 * - Streak is the longest run of consecutive training days inside the
 *   month (a training day has at least one countable set).
 * - Best exercise is the exercise with the most volume in the month;
 *   ties break by completed-set count, then top load, then exercise id.
 *   Its top set is the heaviest load (then most reps, then earliest date).
 * - Records broken: for each exercise with load sets in the month, its
 *   month-best heaviest load and best Epley estimated 1RM are compared
 *   with the best countable values before the month. A break is recorded
 *   only when a prior value exists and the month best is strictly
 *   greater. A first recorded value (no prior) is reported separately
 *   in firstRecorded, never counted as a broken record, so a first
 *   month cannot inflate the break count. Each exercise can break at
 *   most two records (load and estimated 1RM) in one month.
 * - Every number the share image shows is also real text on the recap
 *   screen and in the copyable summary (spike S1 criterion).
 */

export interface RecapRecordBreak {
	exerciseId: string;
	kind: 'load' | 'estimated-one-rep-max';
	/** Best countable value before the month in kg; null = first recorded. */
	previousKg: number | null;
	/** Month-best value in kg. */
	newKg: number;
	/** Date (YYYY-MM-DD) of the month set that achieved newKg. */
	date: string;
	loadKg: number;
	reps: number;
}

export interface RecapBestExercise {
	exerciseId: string;
	volumeKg: number;
	completedSetCount: number;
	/** Heaviest load in the month; null when no load was logged. */
	topLoadKg: number | null;
	topReps: number | null;
	topDate: string | null;
	/** Best Epley estimated 1RM in the month; null without load sets. */
	bestEpleyKg: number | null;
}

export interface MonthlyRecap {
	/** Month bests with no prior value: first recorded, not record breaks. */
	firstRecorded: RecapRecordBreak[];
	firstRecordedCount: number;
	/** YYYY-MM, echoed even when invalid (then every count is zero). */
	month: string;
	workoutCount: number;
	completedSetCount: number;
	volumeKg: number;
	trainingDayCount: number;
	longestStreakDays: number;
	bestExercise: RecapBestExercise | null;
	recordsBroken: RecapRecordBreak[];
	recordBreakCount: number;
}

const MONTH_KEY_PATTERN = /^(\d{4})-(\d{2})$/;

export function isValidMonthKey(value: string): boolean {
	const match = MONTH_KEY_PATTERN.exec(value);
	if (match === null) return false;
	const month = Number(match[2]);
	return month >= 1 && month <= 12;
}

export function monthKeyOfDate(date: string): string | null {
	return isValidDateString(date) ? date.slice(0, 7) : null;
}

export function monthLabel(month: string): string {
	if (!isValidMonthKey(month)) return month;
	const parsed = new Date(month + '-02T00:00:00');
	if (Number.isNaN(parsed.getTime())) return month;
	return new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(parsed);
}

/** First and last calendar day of a YYYY-MM month, or null when invalid. */
export function monthRange(month: string): { start: string; end: string } | null {
	if (!isValidMonthKey(month)) return null;
	const year = Number(month.slice(0, 4));
	const monthNumber = Number(month.slice(5, 7));
	const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
	const endDay = String(lastDay).padStart(2, '0');
	return { start: month + '-01', end: month + '-' + endDay };
}

/**
 * Months the picker offers, newest first: every month with a countable
 * workout, plus the current month (so an empty current month is pickable
 * and shows the empty state instead of hiding the recap).
 */
export function availableRecapMonths(
	workouts: readonly Workout[],
	sets: readonly WorkoutSet[],
	today: string = localDateString()
): string[] {
	const months = new Set<string>();
	for (const entry of countableSets(workouts, sets)) {
		const key = monthKeyOfDate(entry.date);
		if (key !== null) months.add(key);
	}
	if (isValidDateString(today)) months.add(today.slice(0, 7));
	return [...months].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
}

function emptyRecap(month: string): MonthlyRecap {
	return {
		firstRecorded: [],
		firstRecordedCount: 0,
		month,
		workoutCount: 0,
		completedSetCount: 0,
		volumeKg: 0,
		trainingDayCount: 0,
		longestStreakDays: 0,
		bestExercise: null,
		recordsBroken: [],
		recordBreakCount: 0
	};
}

function setVolumeKg(entry: CountableSet): number {
	const { reps, loadKg } = entry.set;
	if (reps === null || loadKg === null) return 0;
	return reps * loadKg;
}

function isLoadSet(entry: CountableSet): boolean {
	return (
		entry.set.reps !== null &&
		entry.set.loadKg !== null &&
		entry.set.loadKg > 0 &&
		entry.set.reps >= 1
	);
}

function epleyOf(entry: CountableSet): number | null {
	if (!isLoadSet(entry)) return null;
	return estimatedOneRepMaxEpley(entry.set.loadKg as number, entry.set.reps as number);
}

interface ExerciseMonthStats {
	exerciseId: string;
	volumeKg: number;
	completedSetCount: number;
	topEntry: CountableSet | null;
	bestEpleyKg: number | null;
	bestEpleyEntry: CountableSet | null;
}

function isBetterTopLoad(candidate: CountableSet, current: CountableSet | null): boolean {
	if (current === null) return true;
	const candidateLoad = candidate.set.loadKg as number;
	const currentLoad = current.set.loadKg as number;
	if (candidateLoad !== currentLoad) return candidateLoad > currentLoad;
	const candidateReps = candidate.set.reps as number;
	const currentReps = current.set.reps as number;
	if (candidateReps !== currentReps) return candidateReps > currentReps;
	return candidate.date < current.date;
}

function isBetterEpley(candidate: CountableSet, candidateValue: number, current: CountableSet | null, currentValue: number | null): boolean {
	if (current === null || currentValue === null) return true;
	if (candidateValue !== currentValue) return candidateValue > currentValue;
	const candidateLoad = candidate.set.loadKg as number;
	const currentLoad = current.set.loadKg as number;
	if (candidateLoad !== currentLoad) return candidateLoad > currentLoad;
	return candidate.date < current.date;
}

function monthExerciseStats(entries: readonly CountableSet[]): Map<string, ExerciseMonthStats> {
	const stats = new Map<string, ExerciseMonthStats>();
	for (const entry of entries) {
		const exerciseId = entry.set.exerciseId;
		const current =
			stats.get(exerciseId) ??
			({
				exerciseId,
				volumeKg: 0,
				completedSetCount: 0,
				topEntry: null,
				bestEpleyKg: null,
				bestEpleyEntry: null
			} satisfies ExerciseMonthStats);
		current.volumeKg += setVolumeKg(entry);
		current.completedSetCount += 1;
		if (isLoadSet(entry) && isBetterTopLoad(entry, current.topEntry)) {
			current.topEntry = entry;
		}
		const epley = epleyOf(entry);
		if (epley !== null && isBetterEpley(entry, epley, current.bestEpleyEntry, current.bestEpleyKg)) {
			current.bestEpleyKg = epley;
			current.bestEpleyEntry = entry;
		}
		stats.set(exerciseId, current);
	}
	return stats;
}

function compareBestExercise(a: ExerciseMonthStats, b: ExerciseMonthStats): number {
	if (a.volumeKg !== b.volumeKg) return b.volumeKg - a.volumeKg;
	if (a.completedSetCount !== b.completedSetCount) return b.completedSetCount - a.completedSetCount;
	const aTop = a.topEntry?.set.loadKg ?? -1;
	const bTop = b.topEntry?.set.loadKg ?? -1;
	if (aTop !== bTop) return bTop - aTop;
	return a.exerciseId < b.exerciseId ? -1 : a.exerciseId > b.exerciseId ? 1 : 0;
}

function priorBests(
	priorEntries: readonly CountableSet[]
): Map<string, { maxLoadKg: number | null; bestEpleyKg: number | null }> {
	const bests = new Map<string, { maxLoadKg: number | null; bestEpleyKg: number | null }>();
	for (const entry of priorEntries) {
		if (!isLoadSet(entry)) continue;
		const exerciseId = entry.set.exerciseId;
		const current = bests.get(exerciseId) ?? { maxLoadKg: null, bestEpleyKg: null };
		const load = entry.set.loadKg as number;
		if (current.maxLoadKg === null || load > current.maxLoadKg) current.maxLoadKg = load;
		const epley = epleyOf(entry);
		if (epley !== null && (current.bestEpleyKg === null || epley > current.bestEpleyKg)) {
			current.bestEpleyKg = epley;
		}
		bests.set(exerciseId, current);
	}
	return bests;
}

/** Summarize one calendar month from logged sets only (see module rules). */
export function summarizeMonth(
	workouts: readonly Workout[],
	sets: readonly WorkoutSet[],
	month: string
): MonthlyRecap {
	if (!isValidMonthKey(month)) return emptyRecap(month);
	const range = monthRange(month) as { start: string; end: string };
	const all = countableSets(workouts, sets);
	const inMonth = all.filter((entry) => entry.date >= range.start && entry.date <= range.end);
	if (inMonth.length === 0) return emptyRecap(month);

	const dates = [...new Set(inMonth.map((entry) => entry.date))].sort();
	const workoutIds = new Set(inMonth.map((entry) => entry.workout.id));
	const stats = monthExerciseStats(inMonth);
	const ranked = [...stats.values()].sort(compareBestExercise);
	const best = ranked[0];

	const priors = priorBests(all.filter((entry) => entry.date < range.start));
	const recordsBroken: RecapRecordBreak[] = [];
	const firstRecorded: RecapRecordBreak[] = [];
	for (const exerciseStats of [...stats.values()].sort((a, b) =>
		a.exerciseId < b.exerciseId ? -1 : a.exerciseId > b.exerciseId ? 1 : 0
	)) {
		const prior = priors.get(exerciseStats.exerciseId);
		const priorMaxLoad = prior?.maxLoadKg ?? null;
		const priorBestEpley = prior?.bestEpleyKg ?? null;
		if (exerciseStats.topEntry !== null) {
			const top = exerciseStats.topEntry;
			const loadKg = top.set.loadKg as number;
			if (priorMaxLoad === null) {
				firstRecorded.push({
					exerciseId: exerciseStats.exerciseId,
					kind: 'load',
					previousKg: null,
					newKg: loadKg,
					date: top.date,
					loadKg,
					reps: top.set.reps as number
				});
			} else if (loadKg > priorMaxLoad) {
				recordsBroken.push({
					exerciseId: exerciseStats.exerciseId,
					kind: 'load',
					previousKg: priorMaxLoad,
					newKg: loadKg,
					date: top.date,
					loadKg,
					reps: top.set.reps as number
				});
			}
		}
		if (exerciseStats.bestEpleyEntry !== null && exerciseStats.bestEpleyKg !== null) {
			const top = exerciseStats.bestEpleyEntry;
			if (priorBestEpley === null) {
				firstRecorded.push({
					exerciseId: exerciseStats.exerciseId,
					kind: 'estimated-one-rep-max',
					previousKg: null,
					newKg: exerciseStats.bestEpleyKg,
					date: top.date,
					loadKg: top.set.loadKg as number,
					reps: top.set.reps as number
				});
			} else if (exerciseStats.bestEpleyKg > priorBestEpley) {
				recordsBroken.push({
					exerciseId: exerciseStats.exerciseId,
					kind: 'estimated-one-rep-max',
					previousKg: priorBestEpley,
					newKg: exerciseStats.bestEpleyKg,
					date: top.date,
					loadKg: top.set.loadKg as number,
					reps: top.set.reps as number
				});
			}
		}
	}

	return {
		month,
		workoutCount: workoutIds.size,
		completedSetCount: inMonth.length,
		volumeKg: inMonth.reduce((sum, entry) => sum + setVolumeKg(entry), 0),
		trainingDayCount: dates.length,
		longestStreakDays: longestStreak(dates),
		firstRecorded,
		firstRecordedCount: firstRecorded.length,
		bestExercise: {
			exerciseId: best.exerciseId,
			volumeKg: best.volumeKg,
			completedSetCount: best.completedSetCount,
			topLoadKg: best.topEntry?.set.loadKg ?? null,
			topReps: best.topEntry?.set.reps ?? null,
			topDate: best.topEntry?.date ?? null,
			bestEpleyKg: best.bestEpleyKg
		},
		recordsBroken,
		recordBreakCount: recordsBroken.length
	};
}

export interface RecapFormatOptions {
	exerciseName: (exerciseId: string) => string;
	units: UnitsPreference;
}

/** Display-ready strings for every number on the recap screen, the
 * copyable summary text, and the share image. One formatter so the
 * three can never disagree (spike S1 criterion). */
export interface FormattedMonthlyRecap {
	monthLabel: string;
	workoutCountText: string;
	completedSetCountText: string;
	volumeText: string;
	trainingDayCountText: string;
	streakText: string;
	bestExerciseName: string | null;
	bestExerciseVolumeText: string | null;
	bestExerciseSetCountText: string | null;
	topSetText: string | null;
	recordBreakCountText: string;
	recordLines: string[];
	firstRecordedCountText: string;
	firstRecordedLines: string[];
	summaryText: string;
}

function countText(value: number): string {
	return new Intl.NumberFormat().format(value);
}

function dayText(value: number): string {
	return countText(value) + (value === 1 ? ' day' : ' days');
}

export function formatMonthlyRecap(recap: MonthlyRecap, options: RecapFormatOptions): FormattedMonthlyRecap {
	const { exerciseName, units } = options;
	const unit = displayUnitLabel(units);
	const weight = (kg: number): string => formatDisplayWeight(kg, units) + ' ' + unit;

	const best = recap.bestExercise;
	const bestExerciseName = best === null ? null : exerciseName(best.exerciseId);
	const bestExerciseVolumeText = best === null ? null : weight(best.volumeKg);
	const bestExerciseSetCountText =
		best === null
			? null
			: countText(best.completedSetCount) +
				(best.completedSetCount === 1 ? ' completed set' : ' completed sets');
	const topSetText =
		best === null || best.topLoadKg === null || best.topReps === null
			? null
			: weight(best.topLoadKg) + ' x ' + best.topReps;

	const recordLineFor = (record: RecapRecordBreak): string => {
		const name = exerciseName(record.exerciseId);
		const kindLabel =
			record.kind === 'load' ? 'heaviest load' : 'estimated 1RM (Epley)';
		const change =
			record.previousKg === null
				? weight(record.newKg) + ' (first recorded)'
				: weight(record.newKg) + ' (was ' + weight(record.previousKg) + ')';
		return name + ' ' + kindLabel + ': ' + change;
	};
	const recordLines = recap.recordsBroken.map(recordLineFor);
	const firstRecordedLines = recap.firstRecorded.map(recordLineFor);

	const summaryLines = [
		'Kirifina monthly recap — ' + monthLabel(recap.month),
		'Workouts: ' + countText(recap.workoutCount),
		'Completed sets: ' + countText(recap.completedSetCount),
		'Volume: ' + weight(recap.volumeKg),
		'Training days: ' + countText(recap.trainingDayCount),
		'Longest streak: ' + dayText(recap.longestStreakDays),
		bestExerciseName === null
			? 'Best exercise: none this month'
			: 'Best exercise: ' +
				bestExerciseName +
				' — ' +
				(bestExerciseVolumeText ?? weight(0)) +
				' volume' +
				(topSetText === null ? '' : ', top set ' + topSetText),
		'Records broken: ' + countText(recap.recordBreakCount),
		'First recorded: ' + countText(recap.firstRecordedCount)
	];
	for (const line of recordLines) summaryLines.push('- ' + line);
	for (const line of firstRecordedLines) summaryLines.push('- ' + line);

	return {
		monthLabel: monthLabel(recap.month),
		workoutCountText: countText(recap.workoutCount),
		completedSetCountText: countText(recap.completedSetCount),
		volumeText: weight(recap.volumeKg),
		trainingDayCountText: countText(recap.trainingDayCount),
		streakText: dayText(recap.longestStreakDays),
		bestExerciseName,
		bestExerciseVolumeText,
		bestExerciseSetCountText,
		topSetText,
		recordBreakCountText: countText(recap.recordBreakCount),
		recordLines,
		firstRecordedCountText: countText(recap.firstRecordedCount),
		firstRecordedLines,
		summaryText: summaryLines.join('\n')
	};
}

export interface MonthlySeriesPoint {
	month: string;
	workoutCount: number;
	completedSetCount: number;
	volumeKg: number;
}

/**
 * The last monthCount months ending at endMonth (inclusive), oldest
 * first, reusing summarizeMonth so the monthly chart can never disagree
 * with the recap numbers. Empty months stay in the series as zeroes.
 */
export function monthlySeries(
	workouts: readonly Workout[],
	sets: readonly WorkoutSet[],
	endMonth: string,
	monthCount = 12
): MonthlySeriesPoint[] {
	if (!isValidMonthKey(endMonth)) return [];
	const count = Math.max(1, Math.floor(monthCount) || 1);
	const endYear = Number(endMonth.slice(0, 4));
	const endNumber = Number(endMonth.slice(5, 7));
	const points: MonthlySeriesPoint[] = [];
	for (let offset = count - 1; offset >= 0; offset -= 1) {
		const monthIndex = endYear * 12 + (endNumber - 1) - offset;
		const year = Math.floor(monthIndex / 12);
		const monthNumber = (monthIndex % 12) + 1;
		const month = String(year).padStart(4, '0') + '-' + String(monthNumber).padStart(2, '0');
		const recap = summarizeMonth(workouts, sets, month);
		points.push({
			month,
			workoutCount: recap.workoutCount,
			completedSetCount: recap.completedSetCount,
			volumeKg: recap.volumeKg
		});
	}
	return points;
}

