import * as v from 'valibot';
import {
	WorkoutSetSchema,
	type SetType,
	type Workout,
	type WorkoutSet
} from '@kirifina/shared';

/** Plain-words labels for every set type (plan/data-catalog.md). */
export const SET_TYPE_LABELS: Record<SetType, string> = {
	working: 'Working',
	warmup: 'Warm-up',
	drop: 'Drop',
	failure: 'Failure',
	'rest-pause': 'Rest-pause',
	cluster: 'Cluster'
};

export function setTypeLabel(setType: SetType): string {
	return SET_TYPE_LABELS[setType];
}

export type EffortMode = 'rpe' | 'rir';

/** Seed for a set's effort mode, from any stored rating. A set with neither
 * rating seeds to RPE. This is only a seed: the chosen mode is UI state per
 * set (see resolveEffortMode), because a fresh set with both fields null
 * must be able to stay in RIR after the user toggles to it. */
export function effortModeForSet(set: Pick<WorkoutSet, 'rpe' | 'rir'>): EffortMode {
	if (set.rpe !== null) return 'rpe';
	if (set.rir !== null) return 'rir';
	return 'rpe';
}

/** The effort mode to show for a set: the mode the user chose for this set
 * in UI state when there is one, otherwise the seed from its stored rating.
 * Toggling a fresh (both-null) set to RIR therefore sticks, and entering an
 * RIR value writes only the rir field. */
export function resolveEffortMode(
	set: Pick<WorkoutSet, 'rpe' | 'rir'>,
	chosenMode: EffortMode | null | undefined
): EffortMode {
	return chosenMode ?? effortModeForSet(set);
}

/** Corrupt stored rows that belong to one workout. A row whose raw value
 * carries no readable workoutId cannot be proved unrelated to this workout,
 * so it counts too: hiding it behind a finish would lose it. Structural
 * type only, so this stays free of the repository module. */
export function corruptRowsForWorkout<T extends { raw: unknown }>(
	rows: readonly T[],
	workoutId: string
): T[] {
	return rows.filter((row) => {
		const raw = row.raw;
		if (typeof raw !== 'object' || raw === null) return true;
		const owner = (raw as { workoutId?: unknown }).workoutId;
		return owner === workoutId || typeof owner !== 'string';
	});
}

/** Set a set effort rating in one mode only: the other field is cleared
 * so RPE and RIR never both persist on one row. */
export function applyEffort(
	set: WorkoutSet,
	mode: EffortMode,
	value: number | null
): WorkoutSet {
	return mode === 'rpe'
		? { ...set, rpe: value, rir: null }
		: { ...set, rpe: null, rir: value };
}

export type SetValidation =
	| { success: true; data: WorkoutSet }
	| { success: false; issues: string[] };

/** Boundary check with the shared schema before any write. */
export function validateWorkoutSet(record: unknown): SetValidation {
	const parsed = v.safeParse(WorkoutSetSchema, record);
	if (!parsed.success) {
		return { success: false, issues: parsed.issues.map((issue) => issue.message) };
	}
	return { success: true, data: parsed.output };
}

export type ParsedField =
	| { ok: true; value: number | null }
	| { ok: false; message: string };

/** Parse a numeric text field. Empty means null (a planned row cleared back
 * to blank). Whole-number fields reject fractions like "1.5". */
export function parseNullableIntegerInput(
	raw: string,
	label: string,
	options: { min?: number; max?: number } = {}
): ParsedField {
	const text = raw.trim();
	if (text.length === 0) return { ok: true, value: null };
	if (!/^-?\d+$/.test(text)) {
		return { ok: false, message: label + ' must be a whole number.' };
	}
	const value = Number(text);
	const min = options.min ?? 0;
	if (value < min) return { ok: false, message: label + ' must be at least ' + min + '.' };
	if (options.max !== undefined && value > options.max) {
		return { ok: false, message: label + ' must be at most ' + options.max + '.' };
	}
	return { ok: true, value };
}

export function parseNullableNumberInput(
	raw: string,
	label: string,
	options: { min?: number; max?: number } = {}
): ParsedField {
	const text = raw.trim();
	if (text.length === 0) return { ok: true, value: null };
	const value = Number(text);
	if (!Number.isFinite(value)) {
		return { ok: false, message: label + ' must be a number.' };
	}
	const min = options.min ?? 0;
	if (value < min) return { ok: false, message: label + ' must be at least ' + min + '.' };
	if (options.max !== undefined && value > options.max) {
		return { ok: false, message: label + ' must be at most ' + options.max + '.' };
	}
	return { ok: true, value };
}

/** Version + timestamp bump for an edited record (sync conflict rule). */
export function bumpSetVersion(set: WorkoutSet, nowIso: string): WorkoutSet {
	return { ...set, version: set.version + 1, updatedAt: nowIso };
}

export function bumpWorkoutVersion(workout: Workout, nowIso: string): Workout {
	return { ...workout, version: workout.version + 1, updatedAt: nowIso };
}

/** Training volume in kg: completed sets with both reps and load logged.
 * Planned placeholder rows (null reps/load) never count. */
export function sessionVolumeKg(sets: readonly WorkoutSet[]): number {
	let total = 0;
	for (const set of sets) {
		if (!set.completed) continue;
		if (set.reps === null || set.loadKg === null) continue;
		total += set.reps * set.loadKg;
	}
	return total;
}

export function completedSetCount(sets: readonly WorkoutSet[]): number {
	return sets.filter((set) => set.completed).length;
}

export function exerciseCountForSets(sets: readonly WorkoutSet[]): number {
	return new Set(sets.map((set) => set.exerciseId)).size;
}

/** Can the workout be finished cleanly? At least one completed set. */
export function canFinishWorkout(sets: readonly WorkoutSet[]): boolean {
	return completedSetCount(sets) > 0;
}

export interface ExerciseSetGroup {
	exerciseId: string;
	sets: WorkoutSet[];
}

/** Sets grouped by exercise, groups in first-appearance order, sets in
 * row order. Input order is not mutated. */
export function groupSetsByExercise(sets: readonly WorkoutSet[]): ExerciseSetGroup[] {
	const sorted = [...sets].sort((a, b) => a.order - b.order);
	const groups: ExerciseSetGroup[] = [];
	const byExercise = new Map<string, ExerciseSetGroup>();
	for (const set of sorted) {
		let group = byExercise.get(set.exerciseId);
		if (!group) {
			group = { exerciseId: set.exerciseId, sets: [] };
			byExercise.set(set.exerciseId, group);
			groups.push(group);
		}
		group.sets.push(set);
	}
	return groups;
}

/** First set in a group that is not yet completed, if any. */
export function firstPendingSet(sets: readonly WorkoutSet[]): WorkoutSet | undefined {
	return sets.find((set) => !set.completed);
}

/** Done/total counts for one exercise group. */
export function exerciseProgress(sets: readonly WorkoutSet[]): { done: number; total: number } {
	return { done: completedSetCount(sets), total: sets.length };
}

/** An exercise is complete when it has sets and every one is done. */
export function isExerciseComplete(sets: readonly WorkoutSet[]): boolean {
	return sets.length > 0 && sets.every((set) => set.completed);
}

/** Index of the next exercise after currentIndex that still has a pending
 * set, wrapping around the session order. -1 when every other exercise is
 * complete (or there is only the current exercise). The current exercise
 * itself is never returned. */
export function nextPendingExerciseIndex(
	groups: readonly ExerciseSetGroup[],
	currentIndex: number
): number {
	if (groups.length <= 1) return -1;
	const start = Math.min(Math.max(currentIndex, 0), groups.length - 1);
	for (let offset = 1; offset < groups.length; offset += 1) {
		const index = (start + offset) % groups.length;
		if (!isExerciseComplete(groups[index].sets)) return index;
	}
	return -1;
}

/** Exercise names that lead with a timed hold rather than reps/load. The
 * catalogue has no tracking field, so this reads the last word of the name:
 * holds, carries, planks, sits, hangs and stretches are timed. Anything else
 * (raises, taps, jacks, bridges) counts reps. */
const TIMED_NAME_SUFFIXES = new Set(['hold', 'plank', 'sit', 'carry', 'hang', 'stretch']);

export function prefersDurationTracking(
	exerciseName: string | null | undefined
): boolean {
	if (!exerciseName) return false;
	const words = exerciseName.toLowerCase().match(/[a-z]+/g);
	const last = words?.[words.length - 1];
	return last !== undefined && TIMED_NAME_SUFFIXES.has(last);
}

/** A planned placeholder row: nothing logged yet and not completed. */
export function isBlankPlannedSet(
	set: Pick<WorkoutSet, 'reps' | 'loadKg' | 'durationSec' | 'completed'>
): boolean {
	return (
		set.reps === null && set.loadKg === null && set.durationSec === null && !set.completed
	);
}

export interface PrefillValues {
	reps: number | null;
	loadKg: number | null;
	durationSec: number | null;
}

/** The values a last completed performance offers to pre-fill a planned
 * first set, or null when it logged none of reps/load/duration. */
export function prefillValuesFrom(
	source: Pick<WorkoutSet, 'reps' | 'loadKg' | 'durationSec'>
): PrefillValues | null {
	if (source.reps === null && source.loadKg === null && source.durationSec === null) return null;
	return { reps: source.reps, loadKg: source.loadKg, durationSec: source.durationSec };
}

export interface SessionRecord {
	exerciseId: string;
	reps: number;
	loadKg: number;
}

/** Heaviest completed load per exercise in this session that beats the
 * heaviest completed load from earlier workouts. An exercise with no prior
 * completed load set has nothing to beat, so it is not counted a record. */
export function sessionRecords(
	currentSets: readonly WorkoutSet[],
	priorSets: readonly WorkoutSet[]
): SessionRecord[] {
	const bestLoad = (sets: readonly WorkoutSet[]): Map<string, SessionRecord> => {
		const best = new Map<string, SessionRecord>();
		for (const set of sets) {
			if (!set.completed || set.loadKg === null || set.reps === null) continue;
			const existing = best.get(set.exerciseId);
			if (!existing || set.loadKg > existing.loadKg) {
				best.set(set.exerciseId, {
					exerciseId: set.exerciseId,
					reps: set.reps,
					loadKg: set.loadKg
				});
			}
		}
		return best;
	}
	const priorBest = bestLoad(priorSets);
	const records: SessionRecord[] = [];
	for (const record of bestLoad(currentSets).values()) {
		const prior = priorBest.get(record.exerciseId);
		if (prior && record.loadKg > prior.loadKg) records.push(record);
	}
	return records;
}

export function nextOrder(sets: readonly WorkoutSet[]): number {
	if (sets.length === 0) return 0;
	return Math.max(...sets.map((set) => set.order)) + 1;
}

/** The set whose values "duplicate previous" copies: the row above this one
 * in the same exercise, or this row itself when it is first. */
export function duplicateSourceFor(
	groupSets: readonly WorkoutSet[],
	currentSetId: string
): WorkoutSet | null {
	const index = groupSets.findIndex((set) => set.id === currentSetId);
	if (index === -1) return null;
	return index === 0 ? groupSets[0] : groupSets[index - 1];
}

/** A fresh planned row copied from a source set (duplicate / add-set base).
 * Values carry over but the copy starts uncompleted, ready to log. */
export function plannedSetFrom(
	source: WorkoutSet,
	ids: { id: string; nowIso: string; order: number }
): WorkoutSet {
	return {
		...source,
		id: ids.id,
		version: 1,
		createdAt: ids.nowIso,
		updatedAt: ids.nowIso,
		deletedAt: null,
		order: ids.order,
		completed: false
	};
}

/** Insert a set right after afterId and renumber every row from 0 so the
 * stored order is always a clean sequence. Returns the renumbered rows. */
export function insertSetAfter(
	sets: readonly WorkoutSet[],
	afterId: string,
	newSet: WorkoutSet
): WorkoutSet[] {
	const sorted = [...sets].sort((a, b) => a.order - b.order);
	const index = sorted.findIndex((set) => set.id === afterId);
	const at = index === -1 ? sorted.length : index + 1;
	sorted.splice(at, 0, newSet);
	return sorted.map((set, position) => ({ ...set, order: position }));
}

/** Whole seconds between two ISO timestamps, clamped at 0. */
export function elapsedSecBetween(startIso: string, endIso: string): number {
	const start = Date.parse(startIso);
	const end = Date.parse(endIso);
	if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
	return Math.max(0, Math.floor((end - start) / 1000));
}

/** "0:45", "12:05", or "1:02:05" for elapsed and duration displays. */
export function formatDurationSec(totalSec: number): string {
	const safe = Math.max(0, Math.round(totalSec));
	const hours = Math.floor(safe / 3600);
	const minutes = Math.floor((safe % 3600) / 60);
	const seconds = safe % 60;
	const mm = String(minutes).padStart(2, '0');
	const ss = String(seconds).padStart(2, '0');
	return hours > 0 ? hours + ':' + mm + ':' + ss : minutes + ':' + ss;
}

/** Compact kg figure for volume displays (no forced decimals). */
export function formatKg(value: number): string {
	const rounded = Math.round(value * 100) / 100;
	return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0$/, '');
}

export interface WorkoutSummary {
	workout: Workout;
	exerciseCount: number;
	setCount: number;
	completedSetCount: number;
	volumeKg: number;
	durationSec: number | null;
}

/** One history row numbers. Duration needs both timestamps; an unfinished
 * workout reports null instead of a made-up length. */
export function summarizeWorkout(workout: Workout, workoutSets: readonly WorkoutSet[]): WorkoutSummary {
	return {
		workout,
		exerciseCount: exerciseCountForSets(workoutSets),
		setCount: workoutSets.length,
		completedSetCount: completedSetCount(workoutSets),
		volumeKg: sessionVolumeKg(workoutSets),
		durationSec: workout.finishedAt === null ? null : elapsedSecBetween(workout.createdAt, workout.finishedAt)
	};
}

/** Newest first: workout date, then creation time as the tiebreak. */
export function sortWorkoutsNewestFirst(workouts: readonly Workout[]): Workout[] {
	return [...workouts].sort((a, b) => {
		if (a.date !== b.date) return a.date < b.date ? 1 : -1;
		if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
		return 0;
	});
}