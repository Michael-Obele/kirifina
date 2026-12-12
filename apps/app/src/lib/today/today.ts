import type {
	BodyRegion,
	Routine,
	RoutineDay,
	RoutineExercise,
	Workout,
	WorkoutSet
} from '@kirifina/shared';
import {
	addDays,
	countableSets,
	countableTrainingDates,
	currentStreak,
	currentWeekRange,
	diffDays,
	isValidDateString,
	longestStreak,
	mondayOfWeek,
	resolveWeeklyGoal,
	weeklyGoalProgress,
	weeklyVolumeSeries,
	type CountableSet
} from '../progress/progress.ts';
import {
	anchorDateOf,
	exercisesForDay,
	isDeloadWeek,
	mostRecentRoutineDayId,
	nextRotationDayId,
	orderedRoutineDays,
	weekIndexFromAnchor
} from '../routine/routine.ts';

/**
 * Pure Today derivations. Everything on the Today screen is worked out
 * here from records already saved on the device; nothing is fetched and
 * no number is invented. Rules (pinned by today.test.ts):
 *
 * - Only finished workouts with at least one completed set count toward
 *   volume, streaks, the week goal, last workout, records and the
 *   weekday strip (the same countable rule as Progress). Unfinished
 *   workouts never count there; the newest unfinished one becomes the
 *   resume hero instead.
 * - Weeks run Monday to Sunday (lib/progress). Volume is canonical kg
 *   (reps x loadKg); the screen converts to the reader's units.
 * - Week goal is the profile weeklyGoal (1-7) or the Progress default
 *   of 3, labelled as a default when the profile never chose one
 *   (resolveWeeklyGoal: a stored 0 also reads as unset, matching
 *   Progress).
 * - Next routine day: Kirifina routines carry no weekday schedule, so
 *   "next" is the day after the most recently started routine day in
 *   template order (wrapping; first day when none started), using the
 *   same rotation helpers as the Routines screens. Deload follows the
 *   routine anchor-week cadence. Among routines, the one whose last
 *   started session is oldest (never started first) wins, then the
 *   oldest routine, then its name, so the pick is deterministic.
 * - Records broken in the last 7 days (today and the 6 days before):
 *   an exercise's best load (and separately its best Epley estimated
 *   1RM) for a day beats the best of every strictly earlier day. The
 *   first ever day for an exercise establishes a record; it does not
 *   break one.
 * - Suggested focus (push/pull/legs) rotates away from the dominant
 *   muscle family of the most recent countable workout, prefers the
 *   family usually trained on this weekday, and never repeats
 *   yesterday's family when another candidate exists.
 * - Hero precedence (one clear next action): resume an unfinished
 *   workout, first run, done today, next routine day, rest day (week
 *   goal already met and no routine day queued), suggested focus.
 */

export type FocusFamily = 'push' | 'pull' | 'legs';

export const FOCUS_FAMILIES: readonly FocusFamily[] = ['push', 'pull', 'legs'];

export const FOCUS_REGIONS: Record<FocusFamily, readonly BodyRegion[]> = {
	push: ['chest', 'shoulders', 'triceps'],
	pull: ['back', 'biceps', 'forearms'],
	legs: ['quadriceps', 'hamstrings', 'glutes', 'calves']
};

export const FOCUS_LABELS: Record<FocusFamily, string> = {
	push: 'Push',
	pull: 'Pull',
	legs: 'Legs'
};

const WEEKDAY_NAMES = [
	'Monday',
	'Tuesday',
	'Wednesday',
	'Thursday',
	'Friday',
	'Saturday',
	'Sunday'
] as const;

/** Monday=0 ... Sunday=6 for a YYYY-MM-DD calendar date, or -1 when invalid. */
export function weekdayIndexOf(date: string): number {
	if (!isValidDateString(date)) return -1;
	const parts = date.split('-').map(Number);
	const weekday = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay();
	return (weekday + 6) % 7;
}

function familyOfRegion(region: BodyRegion): FocusFamily | null {
	for (const family of FOCUS_FAMILIES) {
		if (FOCUS_REGIONS[family].includes(region)) return family;
	}
	return null;
}

/** Dominant push/pull/legs family for a set of countable sets (one count
 * per set per family present in its primary muscles; ties break in
 * push, pull, legs order). Null when no set maps to a family. */
export function dominantFamily(
	entries: readonly CountableSet[],
	musclesByExerciseId: ReadonlyMap<string, readonly BodyRegion[]>
): FocusFamily | null {
	const counts = new Map<FocusFamily, number>();
	for (const entry of entries) {
		const families = new Set<FocusFamily>();
		for (const region of musclesByExerciseId.get(entry.set.exerciseId) ?? []) {
			const family = familyOfRegion(region);
			if (family !== null) families.add(family);
		}
		for (const family of families) counts.set(family, (counts.get(family) ?? 0) + 1);
	}
	let best: FocusFamily | null = null;
	let bestCount = 0;
	for (const family of FOCUS_FAMILIES) {
		const count = counts.get(family) ?? 0;
		if (count > bestCount) {
			best = family;
			bestCount = count;
		}
	}
	return best;
}

export interface SuggestedFocus {
	family: FocusFamily;
	label: string;
	regions: readonly BodyRegion[];
	rationaleKind: 'weekday' | 'rotation' | 'first-session';
	/** Empty on a first session; otherwise names the history behind the pick. */
	rationale: string;
	lastFamily: FocusFamily | null;
	weekdayFamily: FocusFamily | null;
	/** Catalogue/custom exercises matching the focus regions, when counted. */
	matchingExerciseCount: number | null;
}

export interface TodayInput {
	workouts: readonly Workout[];
	sets: readonly WorkoutSet[];
	routines: readonly Routine[];
	routineDays: readonly RoutineDay[];
	routineExercises: readonly RoutineExercise[];
	/** Profile weeklyGoal/displayName, or null before a profile exists. */
	profile: { weeklyGoal: number; displayName: string } | null;
	today: string;
	musclesByExerciseId: ReadonlyMap<string, readonly BodyRegion[]>;
	exerciseCountForRegions?: (regions: readonly BodyRegion[]) => number;
}

export interface WeekGoalInfo {
	done: number;
	goal: number;
	isDefaultGoal: boolean;
	remaining: number;
	percent: number;
	complete: boolean;
}

export interface NextRoutineDay {
	routineId: string;
	routineName: string;
	routineHref: string;
	dayId: string;
	dayName: string;
	lightDay: boolean;
	isRotation: boolean;
	deload: boolean;
	weekIndex: number;
	exerciseCount: number;
	/** 1-based position of the day in the routine's running order. */
	position: number;
	dayCount: number;
	lastDoneDate: string | null;
}

export interface BrokenRecord {
	exerciseId: string;
	date: string;
	kind: 'max-load' | 'estimated-1rm';
	/** New record value in canonical kg (the load, or the Epley estimate). */
	valueKg: number;
	/** Previous best in canonical kg, beaten after strictly earlier days. */
	previousBestKg: number;
	reps: number;
	loadKg: number;
}

export interface WeekdayEntry {
	date: string;
	/** Monday=0 ... Sunday=6. */
	weekdayIndex: number;
	trained: boolean;
	isToday: boolean;
	isFuture: boolean;
	completedSetCount: number;
	workoutCount: number;
}

export interface WorkoutSummary {
	workout: Workout;
	date: string;
	completedSetCount: number;
	exerciseCount: number;
	volumeKg: number;
	durationSec: number | null;
}

export type TodayHero =
	| {
			kind: 'resume';
			workout: Workout;
			date: string;
			completedSetCount: number;
			exerciseCount: number;
	  }
	| { kind: 'first-run' }
	| { kind: 'done-today'; nextRoutineDay: NextRoutineDay | null }
	| { kind: 'routine'; nextRoutineDay: NextRoutineDay }
	| { kind: 'rest-day' }
	| { kind: 'suggested-focus'; focus: SuggestedFocus };

export interface TodayDashboard {
	today: string;
	weekStart: string;
	weekEnd: string;
	isFirstRun: boolean;
	trainedToday: boolean;
	workoutsToday: number;
	hasProfile: boolean;
	countableWorkoutCount: number;
	completedSetCount: number;
	streak: { current: number; longest: number };
	weekGoal: WeekGoalInfo;
	thisWeek: { volumeKg: number; sessionCount: number; completedSetCount: number };
	lastWorkout: WorkoutSummary | null;
	nextRoutineDay: NextRoutineDay | null;
	recordsBroken7d: BrokenRecord[];
	weekdayStrip: WeekdayEntry[];
	suggestedFocus: SuggestedFocus;
	hero: TodayHero;
}

function isLoadSet(entry: CountableSet): boolean {
	return (
		entry.set.reps !== null &&
		entry.set.loadKg !== null &&
		entry.set.loadKg > 0 &&
		entry.set.reps >= 1
	);
}

function volumeOf(set: WorkoutSet): number {
	return set.reps === null || set.loadKg === null ? 0 : set.reps * set.loadKg;
}

/** Records broken in the 7 local days ending today (see rules above). */
export function recordsBrokenInLast7Days(
	workouts: readonly Workout[],
	sets: readonly WorkoutSet[],
	today: string
): BrokenRecord[] {
	if (!isValidDateString(today)) return [];
	const windowStart = addDays(today, -6);
	const byExercise = new Map<string, CountableSet[]>();
	for (const entry of countableSets(workouts, sets)) {
		if (!isLoadSet(entry)) continue;
		const group = byExercise.get(entry.set.exerciseId) ?? [];
		group.push(entry);
		byExercise.set(entry.set.exerciseId, group);
	}
	const broken: BrokenRecord[] = [];
	for (const [exerciseId, group] of byExercise) {
		const byDate = new Map<string, CountableSet[]>();
		for (const entry of group) {
			const dayGroup = byDate.get(entry.date) ?? [];
			dayGroup.push(entry);
			byDate.set(entry.date, dayGroup);
		}
		let priorMaxLoadKg: number | null = null;
		let priorBestEpleyKg: number | null = null;
		for (const date of [...byDate.keys()].sort()) {
			const daySets = byDate.get(date) as CountableSet[];
			let bestLoadSet: CountableSet | null = null;
			let bestEpleySet: CountableSet | null = null;
			let bestEpleyKg = -1;
			for (const entry of daySets) {
				const loadKg = entry.set.loadKg as number;
				const reps = entry.set.reps as number;
				if (
					bestLoadSet === null ||
					loadKg > (bestLoadSet.set.loadKg as number) ||
					(loadKg === bestLoadSet.set.loadKg &&
						reps > (bestLoadSet.set.reps as number))
				) {
					bestLoadSet = entry;
				}
				const epleyKg = loadKg * (1 + reps / 30);
				if (epleyKg > bestEpleyKg) {
					bestEpleyKg = epleyKg;
					bestEpleySet = entry;
				}
			}
			const inWindow = date >= windowStart && date <= today;
			if (inWindow && bestLoadSet !== null && priorMaxLoadKg !== null) {
				const loadKg = bestLoadSet.set.loadKg as number;
				if (loadKg > priorMaxLoadKg) {
					broken.push({
						exerciseId,
						date,
						kind: 'max-load',
						valueKg: loadKg,
						previousBestKg: priorMaxLoadKg,
						reps: bestLoadSet.set.reps as number,
						loadKg
					});
				}
			}
			if (inWindow && bestEpleySet !== null && priorBestEpleyKg !== null) {
				if (bestEpleyKg > priorBestEpleyKg) {
					broken.push({
						exerciseId,
						date,
						kind: 'estimated-1rm',
						valueKg: bestEpleyKg,
						previousBestKg: priorBestEpleyKg,
						reps: bestEpleySet.set.reps as number,
						loadKg: bestEpleySet.set.loadKg as number
					});
				}
			}
			if (bestLoadSet !== null) {
				const loadKg = bestLoadSet.set.loadKg as number;
				priorMaxLoadKg = priorMaxLoadKg === null ? loadKg : Math.max(priorMaxLoadKg, loadKg);
			}
			if (bestEpleySet !== null) {
				priorBestEpleyKg =
					priorBestEpleyKg === null ? bestEpleyKg : Math.max(priorBestEpleyKg, bestEpleyKg);
			}
		}
	}
	return broken.sort((a, b) => {
		if (a.date !== b.date) return a.date < b.date ? 1 : -1;
		if (a.exerciseId !== b.exerciseId) return a.exerciseId < b.exerciseId ? -1 : 1;
		return a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0;
	});
}

/** The next routine day across all routines (see rules above). */
export function nextRoutineDay(
	input: Pick<TodayInput, 'workouts' | 'routines' | 'routineDays' | 'routineExercises' | 'today'>
): NextRoutineDay | null {
	const candidates: { info: NextRoutineDay; lastStartedDate: string | null; createdAt: string }[] = [];
	for (const routine of input.routines) {
		if (routine.deletedAt !== null) continue;
		const ownDays = input.routineDays.filter((day) => day.routineId === routine.id);
		const ordered = orderedRoutineDays(routine, ownDays);
		if (ordered.length === 0) continue;
		const ownWorkouts = input.workouts.filter(
			(workout) => workout.routineId === routine.id && workout.deletedAt === null
		);
		const lastDayId = mostRecentRoutineDayId(ownWorkouts, ordered);
		const dayId = nextRotationDayId(
			ordered.map((day) => day.id),
			lastDayId
		);
		if (dayId === null) continue;
		const day = ordered.find((entry) => entry.id === dayId);
		if (day === undefined) continue;
		const weekIndex = weekIndexFromAnchor(anchorDateOf(routine), input.today);
		const finishedDates = ownWorkouts
			.filter((workout) => workout.finishedAt !== null && isValidDateString(workout.date))
			.map((workout) => workout.date)
			.sort();
		const startedDates = ownWorkouts
			.filter((workout) => isValidDateString(workout.date))
			.map((workout) => workout.date)
			.sort();
		candidates.push({
			info: {
				routineId: routine.id,
				routineName: routine.name,
				routineHref: '/train/routines/' + routine.id,
				dayId: day.id,
				dayName: day.name,
				lightDay: day.lightDay,
				isRotation: routine.isRotation,
				deload: isDeloadWeek(weekIndex, routine.deloadEveryWeeks),
				weekIndex,
				exerciseCount: exercisesForDay(day.id, input.routineExercises).length,
				position: ordered.findIndex((entry) => entry.id === day.id) + 1,
				dayCount: ordered.length,
				lastDoneDate: finishedDates[finishedDates.length - 1] ?? null
			},
			lastStartedDate: startedDates[startedDates.length - 1] ?? null,
			createdAt: routine.createdAt
		});
	}
	candidates.sort((a, b) => {
		const aDate = a.lastStartedDate ?? '';
		const bDate = b.lastStartedDate ?? '';
		if (aDate !== bDate) return aDate < bDate ? -1 : 1;
		if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
		return a.info.routineName < b.info.routineName
			? -1
			: a.info.routineName > b.info.routineName
				? 1
				: 0;
	});
	return candidates[0]?.info ?? null;
}

/** Monday-to-Sunday strip for the current week (see rules above). */
export function buildWeekdayStrip(
	workouts: readonly Workout[],
	sets: readonly WorkoutSet[],
	today: string
): WeekdayEntry[] {
	const start = mondayOfWeek(today);
	const byDate = new Map<string, { sets: number; workouts: Set<string> }>();
	for (const entry of countableSets(workouts, sets)) {
		const current = byDate.get(entry.date) ?? { sets: 0, workouts: new Set<string>() };
		current.sets += 1;
		current.workouts.add(entry.workout.id);
		byDate.set(entry.date, current);
	}
	return Array.from({ length: 7 }, (_, index) => {
		const date = addDays(start, index);
		const hit = byDate.get(date);
		return {
			date,
			weekdayIndex: index,
			trained: hit !== undefined,
			isToday: date === today,
			isFuture: date > today,
			completedSetCount: hit?.sets ?? 0,
			workoutCount: hit?.workouts.size ?? 0
		};
	});
}

function countableWorkoutSummaries(
	workouts: readonly Workout[],
	sets: readonly WorkoutSet[]
): WorkoutSummary[] {
	const byWorkout = new Map<string, WorkoutSummary>();
	for (const entry of countableSets(workouts, sets)) {
		const current = byWorkout.get(entry.workout.id);
		if (current === undefined) {
			byWorkout.set(entry.workout.id, {
				workout: entry.workout,
				date: entry.date,
				completedSetCount: 1,
				exerciseCount: 1,
				volumeKg: volumeOf(entry.set),
				durationSec: null
			});
		} else {
			current.completedSetCount += 1;
			current.volumeKg += volumeOf(entry.set);
		}
	}
	// Distinct exercise counts need a second pass per workout.
	const exercisesByWorkout = new Map<string, Set<string>>();
	for (const entry of countableSets(workouts, sets)) {
		const seen = exercisesByWorkout.get(entry.workout.id) ?? new Set<string>();
		seen.add(entry.set.exerciseId);
		exercisesByWorkout.set(entry.workout.id, seen);
	}
	const summaries = [...byWorkout.values()];
	for (const summary of summaries) {
		summary.exerciseCount = exercisesByWorkout.get(summary.workout.id)?.size ?? 1;
		const startMs = Date.parse(summary.workout.createdAt);
		const endMs = summary.workout.finishedAt === null ? NaN : Date.parse(summary.workout.finishedAt);
		const durationSec =
			Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
				? Math.floor((endMs - startMs) / 1000)
				: null;
		summary.durationSec = durationSec !== null && durationSec > 0 ? durationSec : null;
	}
	return summaries.sort((a, b) => {
		if (a.date !== b.date) return a.date < b.date ? 1 : -1;
		if (a.workout.createdAt !== b.workout.createdAt) {
			return a.workout.createdAt < b.workout.createdAt ? 1 : -1;
		}
		return a.workout.id < b.workout.id ? 1 : a.workout.id > b.workout.id ? -1 : 0;
	});
}

/** Build the whole Today dashboard model from saved records. */
export function buildTodayDashboard(input: TodayInput): TodayDashboard {
	const today = input.today;
	const { start: weekStart, end: weekEnd } = currentWeekRange(today);
	const entries = countableSets(input.workouts, input.sets);
	const summaries = countableWorkoutSummaries(input.workouts, input.sets);
	const trainingDates = countableTrainingDates(input.workouts, input.sets);
	const goalInfo = resolveWeeklyGoal(input.profile?.weeklyGoal);
	const goal = weeklyGoalProgress(input.workouts, input.sets, today, goalInfo.goal);
	const weekBucket = weeklyVolumeSeries(input.workouts, input.sets, today, 1)[0];
	const lastWorkout = summaries[0] ?? null;
	const nextDay = nextRoutineDay(input);

	const unfinishedWorkouts = input.workouts
		.filter(
			(workout) =>
				workout.deletedAt === null && workout.finishedAt === null && isValidDateString(workout.date)
		)
		.sort((a, b) => {
			if (a.date !== b.date) return a.date < b.date ? 1 : -1;
			if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
			return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
		});
	const unfinishedSource = unfinishedWorkouts[0] ?? null;
	const unfinishedSets =
		unfinishedSource === null
			? []
			: input.sets.filter(
					(set) => set.workoutId === unfinishedSource.id && set.deletedAt === null
			);
	const unfinished =
		unfinishedSource === null
			? null
			: {
					workout: unfinishedSource,
					date: unfinishedSource.date,
					completedSetCount: unfinishedSets.filter((set) => set.completed).length,
					exerciseCount: new Set(unfinishedSets.map((set) => set.exerciseId)).size
				};

	const trainedToday = trainingDates.includes(today);
	const workoutsToday = summaries.filter((summary) => summary.date === today).length;
	const hasProfile = input.profile !== null;
	const isFirstRun =
		summaries.length === 0 && unfinished === null && nextDay === null && !hasProfile;

	// Suggested focus.
	const lastFamily =
		lastWorkout === null
			? null
			: dominantFamily(
					entries.filter((entry) => entry.workout.id === lastWorkout.workout.id),
					input.musclesByExerciseId
			);
	const yesterday = addDays(today, -1);
	const yesterdayFamily = dominantFamily(
		entries.filter((entry) => entry.date === yesterday),
		input.musclesByExerciseId
	);
	const todayWeekday = weekdayIndexOf(today);
	const weekdayFamily =
		todayWeekday < 0
			? null
			: dominantFamily(
					entries.filter(
						(entry) => entry.date < today && weekdayIndexOf(entry.date) === todayWeekday
					),
					input.musclesByExerciseId
		);
	let focusFamily: FocusFamily = 'push';
	let rationaleKind: SuggestedFocus['rationaleKind'] = 'first-session';
	let rationale = '';
	if (entries.length > 0) {
		if (
			weekdayFamily !== null &&
			weekdayFamily !== lastFamily &&
			weekdayFamily !== yesterdayFamily
		) {
			focusFamily = weekdayFamily;
			rationaleKind = 'weekday';
			rationale =
				'You usually train ' +
				FOCUS_LABELS[weekdayFamily].toLowerCase() +
				' on ' +
				WEEKDAY_NAMES[todayWeekday] +
				's.';
		} else {
			const startIndex =
				lastFamily === null ? 0 : (FOCUS_FAMILIES.indexOf(lastFamily) + 1) % FOCUS_FAMILIES.length;
			const rotation = FOCUS_FAMILIES.map(
				(_, offset) => FOCUS_FAMILIES[(startIndex + offset) % FOCUS_FAMILIES.length]
			);
			focusFamily = rotation.find((family) => family !== yesterdayFamily) ?? rotation[0];
			rationaleKind = 'rotation';
			rationale =
				lastFamily === null
					? 'Rotating push, pull and legs so nothing is trained back to back.'
					: 'Your last session was ' +
						FOCUS_LABELS[lastFamily].toLowerCase() +
						', so ' +
						FOCUS_LABELS[focusFamily].toLowerCase() +
						' rotates in next.';
		}
	}
	const suggestedFocus: SuggestedFocus = {
		family: focusFamily,
		label: FOCUS_LABELS[focusFamily],
		regions: FOCUS_REGIONS[focusFamily],
		rationaleKind,
		rationale,
		lastFamily,
		weekdayFamily,
		matchingExerciseCount:
			input.exerciseCountForRegions === undefined
				? null
				: input.exerciseCountForRegions(FOCUS_REGIONS[focusFamily])
};

	let hero: TodayHero;
	if (unfinished !== null) {
		hero = { kind: 'resume', ...unfinished };
	} else if (isFirstRun) {
		hero = { kind: 'first-run' };
	} else if (trainedToday) {
		hero = { kind: 'done-today', nextRoutineDay: nextDay };
	} else if (nextDay !== null) {
		hero = { kind: 'routine', nextRoutineDay: nextDay };
	} else if (goal.complete && summaries.length > 0) {
		hero = { kind: 'rest-day' };
	} else {
		hero = { kind: 'suggested-focus', focus: suggestedFocus };
	}

	return {
		today,
		weekStart,
		weekEnd,
		isFirstRun,
		trainedToday,
		workoutsToday,
		hasProfile,
		countableWorkoutCount: summaries.length,
		completedSetCount: entries.length,
		streak: {
			current: currentStreak(trainingDates, today),
			longest: longestStreak(trainingDates)
		},
		weekGoal: {
			done: goal.workoutsThisWeek,
			goal: goal.goal,
			isDefaultGoal: goalInfo.isDefault,
			remaining: goal.remaining,
			percent: goal.percent,
			complete: goal.complete
		},
		thisWeek: {
			volumeKg: weekBucket?.volumeKg ?? 0,
			sessionCount: weekBucket?.workoutCount ?? 0,
			completedSetCount: weekBucket?.completedSetCount ?? 0
		},
		lastWorkout,
		nextRoutineDay: nextDay,
		recordsBroken7d: recordsBrokenInLast7Days(input.workouts, input.sets, today),
		weekdayStrip: buildWeekdayStrip(input.workouts, input.sets, today),
		suggestedFocus,
		hero
	};
}

/** Days between two YYYY-MM-DD dates (re-exported convenience for screens). */
export function daysBetween(from: string, to: string): number {
	return diffDays(from, to);
}
