import type {
	Routine,
	RoutineDay,
	RoutineExercise,
	Workout,
	WorkoutSet
} from '@kirifina/shared';
import { validateWorkoutSet } from '../session/session.ts';
import {
	displayWeightUnitLabel,
	formatDisplayWeight
} from '../body/units.ts';
import type { UnitsPreference } from '@kirifina/shared';

/**
 * Pure routine planning logic (rotation, progression, deload).
 *
 * Recorded rules (shown verbatim in the UI and pinned by routine.test.ts):
 * - Weeks count from the routine anchor date. The shared Routine schema has
 *   no anchor field, so the anchor is the local calendar date of the
 *   routine.createdAt instant: the creation day is week 1, and each
 *   following 7-day block is the next week.
 * - Rotation picks the next day in template order after the most recently
 *   started day, wrapping from the last day back to the first.
 * - Progression: a target is beaten when every completed working set of the
 *   most recent performance met or beat the target (reps or duration).
 *   Beaten with a load logged: next prefill adds 2.5 kg at the target reps.
 *   Beaten without a load: next prefill adds 1 rep above the best set.
 *   Not beaten: repeat the best load from the most recent performance at the
 *   target reps/duration. No performance yet: planned reps/duration, no load.
 * - Deload: every Nth week (week index divisible by N) plans one working set
 *   at 60% of the prefill load, keeping the target reps/duration.
 *
 * Day provenance: a session started from a routine persists the day id in
 * Workout.routineDayId (the shared schema field), so rotation survives day
 * renames and duplicate day names. The notes still carry a human-readable
 * "Routine day: <day name>" line (plus a deload line when applicable) for
 * the session and history screens, and that line is the fallback only for
 * legacy workouts stored before routineDayId existed (they parse to null).
 */

/** UI and planning caps (finding: huge targets freeze Start). Values
 * above these are rejected in the builder and throw in buildPlannedSets
 * before any planned set is generated, so legacy oversized templates fail
 * with a clear error instead of freezing or blowing up storage. */
export const MAX_TARGET_SETS = 30;
export const MAX_TARGET_REPS = 200;
export const MAX_TARGET_DURATION_SEC = 3600;
export const MAX_PLANNED_SETS = 300;

export const LOAD_INCREASE_KG = 2.5;
export const DURATION_INCREASE_SEC = 5;
export const DELOAD_SETS = 1;
export const DELOAD_LOAD_FACTOR = 0.6;

export const PROGRESSION_RULE_TEXT =
	'Progression rule: when you beat the target last time, the next session adds 2.5 kg (or 1 rep / 5 seconds with no load logged). Otherwise it repeats your last best load.';

/** The progression rule in the reader units; metric keeps the canonical text. */
export function progressionRuleText(units: UnitsPreference): string {
	if (units === 'metric') return PROGRESSION_RULE_TEXT;
	return (
		'Progression rule: when you beat the target last time, the next session adds ' +
		formatDisplayWeight(LOAD_INCREASE_KG, units) +
		' ' +
		displayWeightUnitLabel(units) +
		' (or 1 rep / 5 seconds with no load logged). Otherwise it repeats your last best load.'
	);
}
export const DELOAD_RULE_TEXT =
	'Deload rule: every Nth week plans one set at 60% of the planned load, keeping target reps.';

const DAY_MS = 24 * 60 * 60 * 1000;

function parseIsoDateUtcMs(value: string): number | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	if (!match) return null;
	const year = Number(match[1]);
	const month = Number(match[2]);
	const day = Number(match[3]);
	const ms = Date.UTC(year, month - 1, day);
	if (!Number.isFinite(ms)) return null;
	// Round-trip validation (same rule as parseDateString in
	// lib/progress): reject overflow dates like 2026-02-31, which
	// Date.UTC would otherwise roll into March.
	const check = new Date(ms);
	if (
		check.getUTCFullYear() !== year ||
		check.getUTCMonth() !== month - 1 ||
		check.getUTCDate() !== day
	) {
		return null;
	}
	return ms;
}

/** The calendar date part of an ISO timestamp or date, or '' when unreadable. */
export function isoDatePart(value: string): string {
	const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
	return match ? match[1] : '';
}

/**
 * Local calendar date (YYYY-MM-DD) of an instant, matching how the device
 * computes "today" (localDateString in lib/progress). A date-only string
 * is already a calendar date and is returned unchanged; an unreadable
 * timestamp falls back to its literal date part.
 */
export function localDatePartOfInstant(value: string): string {
	if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
	const instant = new Date(value);
	if (Number.isNaN(instant.getTime())) return isoDatePart(value);
	const month = String(instant.getMonth() + 1).padStart(2, '0');
	const day = String(instant.getDate()).padStart(2, '0');
	return instant.getFullYear() + '-' + month + '-' + day;
}

/** Routine anchor date: the local day the routine was created (see rules). */
export function anchorDateOf(routine: Pick<Routine, 'createdAt'>): string {
	return localDatePartOfInstant(routine.createdAt);
}

/**
 * 1-based week index of onDate counted from the anchor date. Dates before
 * the anchor, and unreadable dates, clamp to week 1.
 */
export function weekIndexFromAnchor(anchorDate: string, onDate: string): number {
	const anchorMs = parseIsoDateUtcMs(anchorDate);
	const onMs = parseIsoDateUtcMs(onDate);
	if (anchorMs === null || onMs === null) return 1;
	const diffDays = Math.floor((onMs - anchorMs) / DAY_MS);
	if (diffDays <= 0) return 1;
	return Math.floor(diffDays / 7) + 1;
}

/** Deload weeks are the Nth, 2Nth, ... week; null means no deload weeks. */
export function isDeloadWeek(weekIndex: number, deloadEveryWeeks: number | null): boolean {
	if (deloadEveryWeeks === null || deloadEveryWeeks < 1) return false;
	if (!Number.isInteger(weekIndex) || weekIndex < 1) return false;
	return weekIndex % deloadEveryWeeks === 0;
}

/** The current week when it is a deload week, otherwise the next one. */
export function nextDeloadWeekIndex(weekIndex: number, deloadEveryWeeks: number | null): number {
	if (deloadEveryWeeks === null || deloadEveryWeeks < 1) return weekIndex;
	const remainder = weekIndex % deloadEveryWeeks;
	return remainder === 0 ? weekIndex : weekIndex + (deloadEveryWeeks - remainder);
}

/** Day templates in running order (Routine.days order); missing or deleted
 * templates are skipped so a stale id never breaks the list. */
export function orderedRoutineDays(
	routine: Pick<Routine, 'days'>,
	days: readonly RoutineDay[]
): RoutineDay[] {
	const byId = new Map(days.map((day) => [day.id, day]));
	const ordered: RoutineDay[] = [];
	for (const dayId of routine.days) {
		const day = byId.get(dayId);
		if (day && day.deletedAt === null && !ordered.some((entry) => entry.id === day.id)) {
			ordered.push(day);
		}
	}
	return ordered;
}

/** A day's exercises in their stored order. */
export function exercisesForDay(
	dayId: string,
	exercises: readonly RoutineExercise[]
): RoutineExercise[] {
	return exercises
		.filter((exercise) => exercise.routineDayId === dayId && exercise.deletedAt === null)
		.sort((a, b) => a.order - b.order);
}

/**
 * Rotation: the next day after the most recently started one, wrapping
 * around. No (or unknown) last day starts at the first template.
 */
export function nextRotationDayId(
	orderedDayIds: readonly string[],
	lastStartedDayId: string | null
): string | null {
	if (orderedDayIds.length === 0) return null;
	if (lastStartedDayId === null) return orderedDayIds[0];
	const index = orderedDayIds.indexOf(lastStartedDayId);
	if (index === -1) return orderedDayIds[0];
	return orderedDayIds[(index + 1) % orderedDayIds.length];
}

/** Smallest 0.5 kg step at or above the value (loads stay tidy). */
export function roundUpToHalfKg(value: number): number {
	return Math.ceil(value * 2) / 2;
}

export interface PerformanceSet {
	exerciseId: string;
	/** Workout date (YYYY-MM-DD) the set was logged under. */
	workoutDate: string;
	createdAt: string;
	order: number;
	setType: WorkoutSet['setType'];
	reps: number | null;
	loadKg: number | null;
	durationSec: number | null;
	completed: boolean;
}

/**
 * Join stored sets with their workout date for progression reads. Only
 * finished, non-deleted workouts contribute: an abandoned (unfinished)
 * session must never drive progression or rotation history.
 */
export function performanceSetsFrom(
	workouts: readonly Workout[],
	allSets: readonly WorkoutSet[]
): PerformanceSet[] {
	const dateByWorkoutId = new Map(
		workouts
			.filter((workout) => workout.finishedAt !== null && workout.deletedAt === null)
			.map((workout) => [workout.id, workout.date])
	);
	const performance: PerformanceSet[] = [];
	for (const set of allSets) {
		const workoutDate = dateByWorkoutId.get(set.workoutId);
		if (workoutDate === undefined) continue;
		performance.push({
			exerciseId: set.exerciseId,
			workoutDate,
			createdAt: set.createdAt,
			order: set.order,
			setType: set.setType,
			reps: set.reps,
			loadKg: set.loadKg,
			durationSec: set.durationSec,
			completed: set.completed
		});
	}
	return performance;
}

/**
 * Completed sets from the most recent workout date that has a completed
 * working set for this exercise, in set order. A later warmup-only (or
 * otherwise working-set-free) session does not shadow earlier working
 * performance. Empty when never performed.
 */
export function mostRecentPerformance(
	history: readonly PerformanceSet[],
	exerciseId: string
): PerformanceSet[] {
	const completed = history.filter(
		(set) => set.exerciseId === exerciseId && set.completed
	);
	const working = completed.filter((set) => set.setType === 'working');
	if (working.length === 0) return [];
	let latestDate = working[0].workoutDate;
	for (const set of working) {
		if (set.workoutDate > latestDate) latestDate = set.workoutDate;
	}
	return completed
		.filter((set) => set.workoutDate === latestDate)
		.sort((a, b) => a.order - b.order);
}

export interface TargetAssessment {
	/** Every completed working set met or beat the target. */
	beaten: boolean;
	workingSetCount: number;
	topLoadKg: number | null;
	topReps: number | null;
	topDurationSec: number | null;
}

export function assessTarget(
	target: Pick<RoutineExercise, 'targetReps' | 'targetDurationSec'>,
	performance: readonly PerformanceSet[]
): TargetAssessment {
	const working = performance.filter((set) => set.setType === 'working');
	const loads = working
		.map((set) => set.loadKg)
		.filter((value): value is number => value !== null);
	const repsValues = working
		.map((set) => set.reps)
		.filter((value): value is number => value !== null);
	const durationValues = working
		.map((set) => set.durationSec)
		.filter((value): value is number => value !== null);
	let beaten = false;
	const targetReps = target.targetReps;
	const targetDurationSec = target.targetDurationSec;
	if (working.length > 0 && targetReps !== null) {
		beaten = working.every((set) => set.reps !== null && set.reps >= targetReps);
	} else if (working.length > 0 && targetDurationSec !== null) {
		beaten = working.every(
			(set) => set.durationSec !== null && set.durationSec >= targetDurationSec
		);
	}
	return {
		beaten,
		workingSetCount: working.length,
		topLoadKg: loads.length > 0 ? Math.max(...loads) : null,
		topReps: repsValues.length > 0 ? Math.max(...repsValues) : null,
		topDurationSec: durationValues.length > 0 ? Math.max(...durationValues) : null
	};
}

export interface PrefillPlan {
	sets: number;
	reps: number | null;
	loadKg: number | null;
	durationSec: number | null;
	beaten: boolean;
	note: string;
}

function formatKgShort(value: number): string {
	return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

/** A canonical kg figure for a plan note, in the reader units. */
export function formatPlanLoadKg(valueKg: number, units: UnitsPreference): string {
	if (units === 'metric') return formatKgShort(valueKg) + ' kg';
	return formatDisplayWeight(valueKg, units) + ' ' + displayWeightUnitLabel(units);
}

/**
 * Planned values for one routine exercise from its most recent performance,
 * under the recorded progression (and deload) rules.
 */
export function planExercise(
	exercise: RoutineExercise,
	history: readonly PerformanceSet[],
	deload: boolean,
	units: UnitsPreference = 'metric'
): PrefillPlan {
	const performance = mostRecentPerformance(history, exercise.exerciseId);
	const assessment = assessTarget(exercise, performance);
	let loadKg: number | null = null;
	let reps: number | null = exercise.targetReps;
	let durationSec: number | null = exercise.targetDurationSec;
	let note: string;

	if (performance.length === 0 || assessment.workingSetCount === 0) {
		note = 'No recent performance logged, so only the target is prefilled.';
	} else if (assessment.beaten && assessment.topLoadKg !== null) {
		loadKg = roundUpToHalfKg(assessment.topLoadKg + LOAD_INCREASE_KG);
		note =
			'Up ' +
			formatPlanLoadKg(LOAD_INCREASE_KG, units) +
			' to ' +
			formatPlanLoadKg(loadKg, units) +
			': you beat the target at ' +
			formatPlanLoadKg(assessment.topLoadKg, units) +
			' last time.';
	} else if (assessment.beaten && exercise.targetReps !== null && assessment.topReps !== null) {
		reps = Math.max(exercise.targetReps, assessment.topReps + 1);
		note =
			'Up 1 rep to ' +
			reps +
			': you beat the target bodyweight last time (no load logged).';
	} else if (
		assessment.beaten &&
		exercise.targetDurationSec !== null &&
		assessment.topDurationSec !== null
	) {
		durationSec = Math.min(
			MAX_TARGET_DURATION_SEC,
			Math.max(exercise.targetDurationSec, assessment.topDurationSec + DURATION_INCREASE_SEC)
		);
		note =
			'Up ' +
			DURATION_INCREASE_SEC +
			' seconds to ' +
			durationSec +
			': you beat the target duration last time (no load logged).';
	} else if (assessment.beaten) {
		loadKg = assessment.topLoadKg;
		note = 'Target beaten last time, so the planned load repeats.';
	} else {
		loadKg = assessment.topLoadKg;
		const best =
			exercise.targetReps !== null
				? assessment.topReps !== null
					? 'best ' + assessment.topReps + ' reps'
					: 'no reps logged'
				: assessment.topDurationSec !== null
					? 'best ' + assessment.topDurationSec + ' seconds'
					: 'no duration logged';
		note =
			assessment.topLoadKg !== null
				? 'Repeating ' +
					formatPlanLoadKg(assessment.topLoadKg, units) +
					': target not beaten last time (' +
					best +
					').'
				: 'Target not beaten last time (' + best + '); no load prefilled.';
	}

	if (deload) {
		const deloadLoad = loadKg !== null ? roundUpToHalfKg(loadKg * DELOAD_LOAD_FACTOR) : null;
		return {
			sets: DELOAD_SETS,
			reps,
			loadKg: deloadLoad,
			durationSec,
			beaten: assessment.beaten,
			note:
				'Deload week: 1 set at 60% of the planned load' +
				(deloadLoad !== null ? ' (' + formatPlanLoadKg(deloadLoad, units) + ')' : '') +
				'. ' +
				note
		};
	}

	return {
		sets: exercise.targetSets,
		reps,
		loadKg,
		durationSec,
		beaten: assessment.beaten,
		note
	};
}

export interface BuildPlannedSetsInput {
	workoutId: string;
	/** Day exercises in running order. */
	exercises: readonly RoutineExercise[];
	history: readonly PerformanceSet[];
	deload: boolean;
	nowIso: string;
	makeId: () => string;
}

/**
 * Planned session sets for a routine day: one group per template exercise in
 * order, progression (or deload) values prefilled, every row uncompleted.
 * Each row is boundary-checked with the shared set schema; an invalid plan
 * throws before anything is written.
 */
export function buildPlannedSets(input: BuildPlannedSetsInput): WorkoutSet[] {
	// Guard before generating anything: an oversized legacy template must
	// fail fast with a clear error, not freeze the device or fill storage.
	let totalPlanned = 0;
	for (const exercise of input.exercises) {
		const plan = planExercise(exercise, input.history, input.deload);
		if (!Number.isInteger(plan.sets) || plan.sets < 1 || plan.sets > MAX_TARGET_SETS) {
			throw new Error(
				'Target sets ' + plan.sets + ' is outside the allowed range 1-' + MAX_TARGET_SETS + '. Fix this exercise before starting.'
			);
		}
		if (plan.reps !== null && (!Number.isInteger(plan.reps) || plan.reps < 1 || plan.reps > MAX_TARGET_REPS)) {
			throw new Error(
				'Target reps ' + plan.reps + ' is outside the allowed range 1-' + MAX_TARGET_REPS + '. Fix this exercise before starting.'
			);
		}
		if (plan.durationSec !== null && (!Number.isInteger(plan.durationSec) || plan.durationSec < 1 || plan.durationSec > MAX_TARGET_DURATION_SEC)) {
			throw new Error(
				'Target duration ' + plan.durationSec + 's is outside the allowed range 1-' + MAX_TARGET_DURATION_SEC + 's. Fix this exercise before starting.'
			);
		}
		totalPlanned += plan.sets;
		if (totalPlanned > MAX_PLANNED_SETS) {
			throw new Error(
				'This day plans more than ' + MAX_PLANNED_SETS + ' sets, over the allowed maximum. Remove exercises before starting.'
			);
		}
	}
	const planned: WorkoutSet[] = [];
	let order = 0;
	for (const exercise of input.exercises) {
		const plan = planExercise(exercise, input.history, input.deload);
		for (let index = 0; index < plan.sets; index += 1) {
			const record: WorkoutSet = {
				id: input.makeId(),
				version: 1,
				createdAt: input.nowIso,
				updatedAt: input.nowIso,
				deletedAt: null,
				workoutId: input.workoutId,
				exerciseId: exercise.exerciseId,
				order,
				setType: 'working',
				reps: plan.reps,
				loadKg: plan.loadKg,
				durationSec: plan.durationSec,
				rpe: null,
				rir: null,
				restSec: null,
				completed: false
			};
			const checked = validateWorkoutSet(record);
			if (!checked.success) {
				throw new Error(
					'Planned set failed validation: ' + checked.issues.join('; ')
				);
			}
			planned.push(checked.data);
			order += 1;
		}
	}
	return planned;
}

export interface RoutineProvenance {
	dayName: string | null;
	deload: boolean;
}

const PROVENANCE_LINE_PREFIX = 'Routine day: ';
const DELOAD_MARKER = 'deload week';

/** Notes lines recorded when a session starts from a routine day. */
export function routineProvenanceNotes(dayName: string, deload: boolean, weekIndex: number): string {
	const lines = [PROVENANCE_LINE_PREFIX + dayName];
	if (deload) lines.push('Week ' + weekIndex + ' · Deload week (1 set at 60% load)');
	return lines.join('\n');
}

/** Read the routine-day provenance back out of a workout's notes. */
export function parseRoutineProvenance(notes: string): RoutineProvenance {
	const lines = notes.split('\n');
	let dayName: string | null = null;
	for (const line of lines) {
		if (line.startsWith(PROVENANCE_LINE_PREFIX)) {
			const name = line.slice(PROVENANCE_LINE_PREFIX.length).trim();
			dayName = name.length > 0 ? name : null;
			break;
		}
	}
	return {
		dayName,
		deload: lines.some((line) => line.toLowerCase().includes(DELOAD_MARKER))
	};
}

/**
 * The most recently started day name for one routine, from its workouts
 * (newest workout date, then newest creation). Null when none started yet
 * or provenance was not recorded. Legacy notes read-back only: rotation
 * uses mostRecentRoutineDayId, which prefers the persisted day id.
 */
export function mostRecentRoutineDayName(
	workoutsForRoutine: readonly Workout[]
): string | null {
	const sorted = [...workoutsForRoutine].sort((a, b) => {
		if (a.date !== b.date) return a.date < b.date ? 1 : -1;
		if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
		return 0;
	});
	for (const workout of sorted) {
		const dayName = parseRoutineProvenance(workout.notes).dayName;
		if (dayName !== null) return dayName;
	}
	return null;
}

/**
 * The most recently started day id for one routine (newest workout date,
 * then newest creation), for rotation. The persisted Workout.routineDayId
 * always wins, so renaming a day or using duplicate day names cannot
 * mis-target rotation. The notes day name is consulted only for legacy
 * workouts whose routineDayId is null, and only against the days the
 * caller supplies: an unresolvable legacy name stops the search (the
 * newest started day is unknown, so rotation starts at the first day)
 * rather than silently falling back to an older session. Null when no
 * routine session has started yet.
 */
export function mostRecentRoutineDayId(
	workoutsForRoutine: readonly Workout[],
	orderedDays: readonly Pick<RoutineDay, 'id' | 'name'>[] = []
): string | null {
	const sorted = [...workoutsForRoutine].sort((a, b) => {
		if (a.date !== b.date) return a.date < b.date ? 1 : -1;
		if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
		return 0;
	});
	for (const workout of sorted) {
		if (workout.routineDayId !== null) return workout.routineDayId;
		const dayName = parseRoutineProvenance(workout.notes).dayName;
		if (dayName !== null) {
			return orderedDays.find((day) => day.name === dayName)?.id ?? null;
		}
	}
	return null;
}
