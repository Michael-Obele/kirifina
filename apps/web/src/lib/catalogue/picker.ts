import type { ExerciseCatalogueEntry } from '@kirifina/shared';

/** Most exercises a picker renders at once. Anything past this is found
 * by filtering, never by scrolling a silent truncation. */
export const PICKER_RESULT_CAP = 60;

export interface CappedResults<T> {
	visible: T[];
	total: number;
	cap: number;
	capped: boolean;
}

/** Cap a result list for display while keeping the true total, so the
 * screen can say "Showing 60 of N" instead of truncating silently. */
export function capPickerResults<T>(
	results: readonly T[],
	cap: number = PICKER_RESULT_CAP
): CappedResults<T> {
	const bounded = Math.max(0, Math.floor(cap));
	return {
		visible: results.slice(0, bounded),
		total: results.length,
		cap: bounded,
		capped: results.length > bounded
	};
}

/** Minimal trained-exercise history: one entry per logged set. */
export interface TrainedSetLike {
	exerciseId: string;
	workoutDate: string;
	createdAt: string;
}

/** Exercise ids trained most recently first: newest workout date, then
 * newest set time, de-duplicated in that order. Input is not mutated. */
export function recentlyTrainedExerciseIds(
	history: readonly TrainedSetLike[],
	limit: number = 8
): string[] {
	if (limit <= 0) return [];
	const sorted = [...history].sort((a, b) => {
		if (a.workoutDate !== b.workoutDate) return a.workoutDate < b.workoutDate ? 1 : -1;
		return a.createdAt < b.createdAt ? 1 : -1;
	});
	const seen = new Set<string>();
	const ids: string[] = [];
	for (const set of sorted) {
		if (seen.has(set.exerciseId)) continue;
		seen.add(set.exerciseId);
		ids.push(set.exerciseId);
		if (ids.length >= limit) break;
	}
	return ids;
}

/** Recently trained catalogue entries, most recent first. Ids with no
 * catalogue entry (removed exercises) are skipped. */
export function recentlyTrainedExercises(
	history: readonly TrainedSetLike[],
	catalogueById: ReadonlyMap<string, ExerciseCatalogueEntry>,
	limit: number = 8
): ExerciseCatalogueEntry[] {
	return recentlyTrainedExerciseIds(history, limit)
		.map((id) => catalogueById.get(id))
		.filter((entry): entry is ExerciseCatalogueEntry => entry !== undefined);
}
