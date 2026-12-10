import {
	customExercises as customExercisesRepo,
	sets as setsRepo,
	workouts as workoutsRepo
} from '#lib/data/repository.ts';
import {
	applyImport,
	countImportConflicts,
	type ExistingImportIds,
	type ImportApplyReport,
	type ImportWriter
} from './apply';
import type { ImportRecordSet } from './types';

/**
 * The repository boundary for imports (M5-T1), mirroring backup-store:
 * this module is the only import code that touches the repositories,
 * and it goes through the same validated put() interface as every
 * other screen. Existing-id lookups use get(), which returns
 * tombstones too, so a deleted record's id still counts as a
 * collision the preview must name instead of overwriting quietly.
 */

export async function loadExistingImportIds(records: ImportRecordSet): Promise<ExistingImportIds> {
	const [customList, workoutHits, setHits, customHits] = await Promise.all([
		customExercisesRepo.list(),
		Promise.all(records.workouts.map((workout) => workoutsRepo.get(workout.id))),
		Promise.all(records.sets.map((setRecord) => setsRepo.get(setRecord.id))),
		Promise.all(records.customExercises.map((custom) => customExercisesRepo.get(custom.id)))
	]);
	const customIdBySlug = new Map<string, string>();
	for (const custom of customList.records) {
		if (custom.slug !== null && !customIdBySlug.has(custom.slug)) {
			customIdBySlug.set(custom.slug, custom.id);
		}
	}
	const workoutIds = new Set<string>();
	workoutHits.forEach((hit, index) => {
		if (hit !== null) workoutIds.add(records.workouts[index].id);
	});
	const setIds = new Set<string>();
	setHits.forEach((hit, index) => {
		if (hit !== null) setIds.add(records.sets[index].id);
	});
	const customIds = new Set<string>();
	customHits.forEach((hit, index) => {
		if (hit !== null) customIds.add(records.customExercises[index].id);
	});
	return { workoutIds, setIds, customIds, customIdBySlug };
}

export function createRepoImportWriter(): ImportWriter {
	return {
		async putCustomExercise(record) {
			await customExercisesRepo.put(record);
		},
		async putWorkout(record) {
			await workoutsRepo.put(record);
		},
		async putSet(record) {
			await setsRepo.put(record);
		}
	};
}

/** Conflict count for the dry-run preview of a parsed file. */
export async function previewImportConflicts(records: ImportRecordSet): Promise<number> {
	const existing = await loadExistingImportIds(records);
	return countImportConflicts(records, existing);
}

/** Commit a confirmed import: fresh collision check first, then the
 * validated writes. Callers pass only records the user confirmed in
 * the preview. */
export async function commitImport(records: ImportRecordSet): Promise<ImportApplyReport> {
	const existing = await loadExistingImportIds(records);
	return applyImport(records, existing, createRepoImportWriter());
}