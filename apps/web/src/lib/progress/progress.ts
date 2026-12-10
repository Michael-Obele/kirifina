import type { UnitsPreference, Workout, WorkoutSet } from '@kirifina/shared';

/**
 * Pure Progress derivations (M4-T1).
 *
 * Recorded rules, pinned by progress.test.ts and shown in the UI:
 * - Only finished workouts count (finishedAt set), and only completed
 *   sets inside them. A set that is not completed never counts toward
 *   volume, records, streaks, the heatmap, or estimated 1RM.
 * - A workout is countable when it is finished and has at least one
 *   completed set. Workouts-this-week, streak days and heatmap days all
 *   use countable workouts, so an empty finished workout changes nothing.
 * - Volume is reps x loadKg for completed sets with both logged
 *   (canonical kg), matching sessionVolumeKg in lib/session.
 * - Weeks run Monday to Sunday on the local calendar date stored on the
 *   workout (YYYY-MM-DD). All day arithmetic parses that string as a
 *   calendar date (UTC fields on a date-only value), so results never
 *   shift with the device timezone. "Today" is the device-local date
 *   string from localDateString(), never a UTC slice of a timestamp.
 * - Streak: consecutive local calendar days with a countable workout.
 *   The current streak ends today when today counts, otherwise yesterday
 *   when yesterday counts (today is still in progress), otherwise 0.
 * - Estimated 1RM: Epley load x (1 + reps/30); Brzycki
 *   load x 36 / (37 - reps), undefined at 37 or more reps. Both are labelled in
 *   the UI. The chart holds one point per training day: the set with the
 *   highest Epley estimate that day, with both formulas worked from that
 *   same set.
 * - Records pool: completed sets with reps and a load above zero, per
 *   exercise. Max load and best estimated 1RM are reported with the set
 *   and date they came from.
 * - Heatmap: the last 365 local days ending today. Level 0 = no completed
 *   sets, 1 = 1-3, 2 = 4-7, 3 = 8-12, 4 = 13 or more completed sets.
 * - Weekly goal: the profile weeklyGoal when set (1-7); otherwise the
 *   default of 3 from the routine builder, labelled as a default in the
 *   UI because the user never chose it.
 */

export const DEFAULT_WEEKLY_GOAL = 3;
export const LB_PER_KG = 2.2046226218;
export const HEATMAP_DAY_COUNT = 365;
/** Completed-set ceilings for heatmap levels 1, 2 and 3 (level 4 above). */
export const HEATMAP_LEVEL_CEILINGS = [3, 7, 12] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

interface DateParts {
	year: number;
	month: number;
	day: number;
}

function parseDateString(value: string): DateParts | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	if (!match) return null;
	const parts = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
	const ms = Date.UTC(parts.year, parts.month - 1, parts.day);
	const check = new Date(ms);
	if (
		check.getUTCFullYear() !== parts.year ||
		check.getUTCMonth() !== parts.month - 1 ||
		check.getUTCDate() !== parts.day
	) {
		return null;
	}
	return parts;
}

function formatDateString(parts: DateParts): string {
	const month = String(parts.month).padStart(2, '0');
	const day = String(parts.day).padStart(2, '0');
	return parts.year + '-' + month + '-' + day;
}

function utcMsOf(date: string): number | null {
	const parts = parseDateString(date);
	if (parts === null) return null;
	return Date.UTC(parts.year, parts.month - 1, parts.day);
}

export function isValidDateString(value: string): boolean {
	return parseDateString(value) !== null;
}

/** Device-local today as YYYY-MM-DD, from local calendar fields. */
export function localDateString(date: Date = new Date()): string {
	return formatDateString({
		year: date.getFullYear(),
		month: date.getMonth() + 1,
		day: date.getDate()
	});
}

export function addDays(date: string, n: number): string {
	const ms = utcMsOf(date);
	if (ms === null) return date;
	const shifted = new Date(ms + n * DAY_MS);
	return formatDateString({
		year: shifted.getUTCFullYear(),
		month: shifted.getUTCMonth() + 1,
		day: shifted.getUTCDate()
	});
}

export function diffDays(from: string, to: string): number {
	const a = utcMsOf(from);
	const b = utcMsOf(to);
	if (a === null || b === null) return 0;
	return Math.round((b - a) / DAY_MS);
}

export function mondayOfWeek(date: string): string {
	const ms = utcMsOf(date);
	if (ms === null) return date;
	const weekday = new Date(ms).getUTCDay();
	const sinceMonday = (weekday + 6) % 7;
	return addDays(date, -sinceMonday);
}

export function sundayOfWeek(date: string): string {
	return addDays(mondayOfWeek(date), 6);
}

export function currentWeekRange(today: string): { start: string; end: string } {
	return { start: mondayOfWeek(today), end: sundayOfWeek(today) };
}

export interface CountableSet {
	workout: Workout;
	set: WorkoutSet;
	date: string;
}

function indexFinishedWorkouts(workouts: readonly Workout[]): Map<string, Workout> {
	const byId = new Map<string, Workout>();
	for (const workout of workouts) {
		if (workout.deletedAt !== null) continue;
		if (workout.finishedAt === null) continue;
		if (!isValidDateString(workout.date)) continue;
		byId.set(workout.id, workout);
	}
	return byId;
}

export function countableSets(
	workouts: readonly Workout[],
	sets: readonly WorkoutSet[]
): CountableSet[] {
	const finished = indexFinishedWorkouts(workouts);
	const countable: CountableSet[] = [];
	for (const set of sets) {
		if (set.deletedAt !== null) continue;
		if (!set.completed) continue;
		const workout = finished.get(set.workoutId);
		if (workout === undefined) continue;
		countable.push({ workout, set, date: workout.date });
	}
	return countable;
}

export function countableTrainingDates(
	workouts: readonly Workout[],
	sets: readonly WorkoutSet[]
): string[] {
	const dates = new Set<string>();
	for (const entry of countableSets(workouts, sets)) dates.add(entry.date);
	return [...dates].sort();
}

function setVolumeKgOf(set: WorkoutSet): number {
	if (set.reps === null || set.loadKg === null) return 0;
	return set.reps * set.loadKg;
}

export function totalVolumeKg(
	workouts: readonly Workout[],
	sets: readonly WorkoutSet[]
): number {
	let total = 0;
	for (const entry of countableSets(workouts, sets)) total += setVolumeKgOf(entry.set);
	return total;
}

export interface WeeklyVolumeBucket {
	weekStart: string;
	weekEnd: string;
	volumeKg: number;
	workoutCount: number;
	completedSetCount: number;
}

export function weeklyVolumeSeries(
	workouts: readonly Workout[],
	sets: readonly WorkoutSet[],
	today: string,
	weekCount = 12
): WeeklyVolumeBucket[] {
	const count = Math.max(1, Math.floor(weekCount) || 1);
	const currentMonday = mondayOfWeek(today);
	const buckets: WeeklyVolumeBucket[] = [];
	for (let i = count - 1; i >= 0; i -= 1) {
		const weekStart = addDays(currentMonday, -7 * i);
		buckets.push({
			weekStart,
			weekEnd: addDays(weekStart, 6),
			volumeKg: 0,
			workoutCount: 0,
			completedSetCount: 0
		});
	}
	const indexByStart = new Map(buckets.map((bucket, index) => [bucket.weekStart, index]));
	const workoutsByIdInRange = new Map<string, Set<string>>();
	for (const entry of countableSets(workouts, sets)) {
		const weekStart = mondayOfWeek(entry.date);
		const index = indexByStart.get(weekStart);
		if (index === undefined) continue;
		const bucket = buckets[index];
		bucket.volumeKg += setVolumeKgOf(entry.set);
		bucket.completedSetCount += 1;
		const seen = workoutsByIdInRange.get(weekStart) ?? new Set<string>();
		seen.add(entry.workout.id);
		workoutsByIdInRange.set(weekStart, seen);
	}
	for (const bucket of buckets) {
		bucket.workoutCount = workoutsByIdInRange.get(bucket.weekStart)?.size ?? 0;
	}
	return buckets;
}

export function workoutsThisWeek(
	workouts: readonly Workout[],
	sets: readonly WorkoutSet[],
	today: string
): number {
	const { start, end } = currentWeekRange(today);
	const ids = new Set<string>();
	for (const entry of countableSets(workouts, sets)) {
		if (entry.date >= start && entry.date <= end) ids.add(entry.workout.id);
	}
	return ids.size;
}

export function currentStreak(dates: readonly string[], today: string): number {
	const trained = new Set(dates.filter((date) => isValidDateString(date)));
	if (!isValidDateString(today)) return 0;
	let cursor = today;
	if (!trained.has(cursor)) {
		cursor = addDays(cursor, -1);
		if (!trained.has(cursor)) return 0;
	}
	let streak = 0;
	while (trained.has(cursor)) {
		streak += 1;
		cursor = addDays(cursor, -1);
	}
	return streak;
}

export function longestStreak(dates: readonly string[]): number {
	const trained = [...new Set(dates.filter((date) => isValidDateString(date)))].sort();
	let best = 0;
	let run = 0;
	let previous: string | null = null;
	for (const date of trained) {
		run = previous !== null && diffDays(previous, date) === 1 ? run + 1 : 1;
		if (run > best) best = run;
		previous = date;
	}
	return best;
}

export interface WeeklyGoalProgress {
	workoutsThisWeek: number;
	goal: number;
	remaining: number;
	percent: number;
	complete: boolean;
}

export function resolveWeeklyGoal(goal: number | null | undefined): {
	goal: number;
	isDefault: boolean;
} {
	if (
		goal !== null &&
		goal !== undefined &&
		Number.isInteger(goal) &&
		goal >= 1 &&
		goal <= 7
	) {
		return { goal, isDefault: false };
	}
	return { goal: DEFAULT_WEEKLY_GOAL, isDefault: true };
}

export function weeklyGoalProgress(
	workouts: readonly Workout[],
	sets: readonly WorkoutSet[],
	today: string,
	goal: number
): WeeklyGoalProgress {
	const done = workoutsThisWeek(workouts, sets, today);
	const validGoal = Number.isInteger(goal) && goal >= 1 ? goal : DEFAULT_WEEKLY_GOAL;
	return {
		workoutsThisWeek: done,
		goal: validGoal,
		remaining: Math.max(0, validGoal - done),
		percent: Math.min(100, Math.round((done / validGoal) * 100)),
		complete: done >= validGoal
	};
}

export function estimatedOneRepMaxEpley(loadKg: number, reps: number): number | null {
	if (!Number.isFinite(loadKg) || !Number.isFinite(reps)) return null;
	if (loadKg <= 0 || reps < 1) return null;
	return loadKg * (1 + reps / 30);
}

export function estimatedOneRepMaxBrzycki(loadKg: number, reps: number): number | null {
	if (!Number.isFinite(loadKg) || !Number.isFinite(reps)) return null;
	if (loadKg <= 0 || reps < 1 || reps >= 37) return null;
	return (loadKg * 36) / (37 - reps);
}

export interface EstimatedOneRepMaxes {
	epley: number | null;
	brzycki: number | null;
}

export function estimateOneRepMaxes(loadKg: number, reps: number): EstimatedOneRepMaxes {
	return {
		epley: estimatedOneRepMaxEpley(loadKg, reps),
		brzycki: estimatedOneRepMaxBrzycki(loadKg, reps)
	};
}

function isLoadSet(entry: CountableSet): boolean {
	return (
		entry.set.reps !== null &&
		entry.set.loadKg !== null &&
		entry.set.loadKg > 0 &&
		entry.set.reps >= 1
	);
}

export interface OneRepMaxPoint {
	date: string;
	exerciseId: string;
	workoutId: string;
	setId: string;
	loadKg: number;
	reps: number;
	epleyKg: number;
	brzyckiKg: number | null;
}

function isBetterPoint(
	candidate: OneRepMaxPoint,
	current: OneRepMaxPoint | undefined
): boolean {
	if (current === undefined) return true;
	if (candidate.epleyKg !== current.epleyKg) return candidate.epleyKg > current.epleyKg;
	return candidate.loadKg > current.loadKg;
}

export function oneRepMaxSeries(
	workouts: readonly Workout[],
	sets: readonly WorkoutSet[],
	exerciseId: string
): OneRepMaxPoint[] {
	const bestByDate = new Map<string, OneRepMaxPoint>();
	for (const entry of countableSets(workouts, sets)) {
		if (entry.set.exerciseId !== exerciseId) continue;
		if (!isLoadSet(entry)) continue;
		const loadKg = entry.set.loadKg as number;
		const reps = entry.set.reps as number;
		const epley = estimatedOneRepMaxEpley(loadKg, reps);
		if (epley === null) continue;
		const point: OneRepMaxPoint = {
			date: entry.date,
			exerciseId,
			workoutId: entry.workout.id,
			setId: entry.set.id,
			loadKg,
			reps,
			epleyKg: epley,
			brzyckiKg: estimatedOneRepMaxBrzycki(loadKg, reps)
		};
		if (isBetterPoint(point, bestByDate.get(entry.date))) bestByDate.set(entry.date, point);
	}
	return [...bestByDate.values()].sort((a, b) =>
		a.date < b.date ? -1 : a.date > b.date ? 1 : 0
	);
}

export function exercisesWithOneRepMaxData(
	workouts: readonly Workout[],
	sets: readonly WorkoutSet[]
): string[] {
	const lastDateByExercise = new Map<string, string>();
	for (const entry of countableSets(workouts, sets)) {
		if (!isLoadSet(entry)) continue;
		const previous = lastDateByExercise.get(entry.set.exerciseId);
		if (previous === undefined || entry.date > previous) {
			lastDateByExercise.set(entry.set.exerciseId, entry.date);
		}
	}
	return [...lastDateByExercise.entries()]
		.sort((a, b) => {
			if (a[1] !== b[1]) return a[1] < b[1] ? 1 : -1;
			return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
		})
		.map(([exerciseId]) => exerciseId);
}

export interface RecordSetRef {
	date: string;
	workoutId: string;
	setId: string;
	loadKg: number;
	reps: number;
}

export interface ExerciseRecord {
	exerciseId: string;
	maxLoadKg: number;
	maxLoadSet: RecordSetRef;
	bestOneRepMax: OneRepMaxPoint | null;
	totalVolumeKg: number;
	completedSetCount: number;
	lastTrainedDate: string;
}

export function personalRecords(
	workouts: readonly Workout[],
	sets: readonly WorkoutSet[]
): ExerciseRecord[] {
	const entries = countableSets(workouts, sets);
	const byExercise = new Map<string, CountableSet[]>();
	for (const entry of entries) {
		const group = byExercise.get(entry.set.exerciseId) ?? [];
		group.push(entry);
		byExercise.set(entry.set.exerciseId, group);
	}
	const records: ExerciseRecord[] = [];
	for (const [exerciseId, group] of byExercise) {
		const loadSets = group.filter(isLoadSet);
		if (loadSets.length === 0) continue;
		let maxLoadSet: RecordSetRef | null = null;
		let totalVolumeKgValue = 0;
		let lastTrainedDate = '';
		for (const entry of group) {
			totalVolumeKgValue += setVolumeKgOf(entry.set);
			if (entry.date > lastTrainedDate) lastTrainedDate = entry.date;
		}
		for (const entry of loadSets) {
			const loadKg = entry.set.loadKg as number;
			if (maxLoadSet === null || loadKg > maxLoadSet.loadKg) {
				maxLoadSet = {
					date: entry.date,
					workoutId: entry.workout.id,
					setId: entry.set.id,
					loadKg,
					reps: entry.set.reps as number
				};
			}
		}
		if (maxLoadSet === null) continue;
		const series = oneRepMaxSeries(workouts, sets, exerciseId);
		let bestOneRepMax: OneRepMaxPoint | null = null;
		for (const point of series) {
			if (isBetterPoint(point, bestOneRepMax ?? undefined)) bestOneRepMax = point;
		}
		records.push({
			exerciseId,
			maxLoadKg: maxLoadSet.loadKg,
			maxLoadSet,
			bestOneRepMax,
			totalVolumeKg: totalVolumeKgValue,
			completedSetCount: group.length,
			lastTrainedDate
		});
	}
	return records.sort((a, b) => {
		const aBest = a.bestOneRepMax?.epleyKg ?? -1;
		const bBest = b.bestOneRepMax?.epleyKg ?? -1;
		if (aBest !== bBest) return bBest - aBest;
		if (a.maxLoadKg !== b.maxLoadKg) return b.maxLoadKg - a.maxLoadKg;
		return a.exerciseId < b.exerciseId ? -1 : a.exerciseId > b.exerciseId ? 1 : 0;
	});
}

export function heatmapLevel(completedSetCount: number): number {
	if (completedSetCount <= 0) return 0;
	if (completedSetCount <= HEATMAP_LEVEL_CEILINGS[0]) return 1;
	if (completedSetCount <= HEATMAP_LEVEL_CEILINGS[1]) return 2;
	if (completedSetCount <= HEATMAP_LEVEL_CEILINGS[2]) return 3;
	return 4;
}

export interface HeatmapDay {
	date: string;
	level: number;
	workoutCount: number;
	completedSetCount: number;
	volumeKg: number;
}

export function buildHeatmap(
	workouts: readonly Workout[],
	sets: readonly WorkoutSet[],
	today: string,
	dayCount: number = HEATMAP_DAY_COUNT
): HeatmapDay[] {
	if (!isValidDateString(today)) return [];
	const count = Math.max(1, Math.floor(dayCount) || HEATMAP_DAY_COUNT);
	const start = addDays(today, -(count - 1));
	const days: HeatmapDay[] = [];
	for (let i = 0; i < count; i += 1) {
		days.push({
			date: addDays(start, i),
			level: 0,
			workoutCount: 0,
			completedSetCount: 0,
			volumeKg: 0
		});
	}
	const indexByDate = new Map(days.map((day, index) => [day.date, index]));
	const workoutsByDate = new Map<string, Set<string>>();
	for (const entry of countableSets(workouts, sets)) {
		const index = indexByDate.get(entry.date);
		if (index === undefined) continue;
		const day = days[index];
		day.completedSetCount += 1;
		day.volumeKg += setVolumeKgOf(entry.set);
		const seen = workoutsByDate.get(entry.date) ?? new Set<string>();
		seen.add(entry.workout.id);
		workoutsByDate.set(entry.date, seen);
	}
	for (const day of days) {
		day.workoutCount = workoutsByDate.get(day.date)?.size ?? 0;
		day.level = heatmapLevel(day.completedSetCount);
	}
	return days;
}


export interface HeatmapMonthSummary {
	month: string;
	trainingDays: number;
	workoutCount: number;
	completedSetCount: number;
	volumeKg: number;
}

export function heatmapMonthSummaries(
	days: readonly HeatmapDay[]
): HeatmapMonthSummary[] {
	const byMonth = new Map<string, HeatmapMonthSummary>();
	for (const day of days) {
		const month = day.date.slice(0, 7);
		const summary = byMonth.get(month) ?? {
			month,
			trainingDays: 0,
			workoutCount: 0,
			completedSetCount: 0,
			volumeKg: 0
		};
		if (day.completedSetCount > 0) summary.trainingDays += 1;
		summary.workoutCount += day.workoutCount;
		summary.completedSetCount += day.completedSetCount;
		summary.volumeKg += day.volumeKg;
		byMonth.set(month, summary);
	}
	return [...byMonth.values()].sort((a, b) =>
		a.month < b.month ? -1 : a.month > b.month ? 1 : 0
	);
}

export interface ProgressSummary {
	totalVolumeKg: number;
	workoutsThisWeek: number;
	currentStreakDays: number;
	longestStreakDays: number;
	countableWorkoutCount: number;
	completedSetCount: number;
	trainingDayCount: number;
}

export function summarizeProgress(
	workouts: readonly Workout[],
	sets: readonly WorkoutSet[],
	today: string
): ProgressSummary {
	const countable = countableSets(workouts, sets);
	const dates = countableTrainingDates(workouts, sets);
	return {
		totalVolumeKg: countable.reduce((sum, entry) => sum + setVolumeKgOf(entry.set), 0),
		workoutsThisWeek: workoutsThisWeek(workouts, sets, today),
		currentStreakDays: currentStreak(dates, today),
		longestStreakDays: longestStreak(dates),
		countableWorkoutCount: new Set(countable.map((entry) => entry.workout.id)).size,
		completedSetCount: countable.length,
		trainingDayCount: dates.length
	};
}

export function convertKgToDisplay(kg: number, units: UnitsPreference): number {
	return units === 'imperial' ? kg * LB_PER_KG : kg;
}

export function displayUnitLabel(units: UnitsPreference): string {
	return units === 'imperial' ? 'lb' : 'kg';
}

/** Plain display number (already in display units): no decimals at 100+, one below. */
export function formatDisplayNumber(value: number): string {
	return new Intl.NumberFormat(undefined, {
		minimumFractionDigits: 0,
		maximumFractionDigits: value >= 100 ? 0 : 1
	}).format(value);
}

/** Compact axis number (already in display units): 2750 becomes 2.8k. */
export function formatDisplayNumberCompact(value: number): string {
	if (value >= 1000) {
		const scaled = value / 1000;
		return (Number.isInteger(scaled) ? String(scaled) : scaled.toFixed(1)) + 'k';
	}
	return formatDisplayNumber(value);
}

/** Canonical kg formatted for the reader unit setting, without the unit suffix. */
export function formatDisplayWeight(kg: number, units: UnitsPreference): string {
	return formatDisplayNumber(convertKgToDisplay(kg, units));
}
