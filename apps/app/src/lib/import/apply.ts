import * as v from 'valibot';
import {
	CustomExerciseSchema,
	WorkoutSchema,
	WorkoutSetSchema,
	type CustomExercise,
	type Workout,
	type WorkoutSet
} from '@kirifina/shared';
import type { ImportRecordSet, SkippedImportRow } from './types';

/**
 * Applying a parsed import (M5-T1). Pure orchestration over a caller
 * supplied writer, so tests drive it with an in-memory store:
 * - every record is re-validated with its shared Valibot schema
 *   before it is written; a record that fails is skipped with a
 *   reason, and a set whose workout was skipped or failed to write is
 *   skipped too — imports never partially merge into a record that
 *   did not land;
 * - an id that already exists on this device (re-importing the same
 *   file derives the same deterministic ids) is remapped to a fresh
 *   id and the sets follow their workout, so a colliding import
 *   becomes a new record tied to the source instead of overwriting;
 * - a custom exercise whose slug already exists is reused, not
 *   duplicated: sets reference customs by slug.
 * Write order is customs, workouts, then sets (parents first).
 */

export interface ImportWriter {
	putCustomExercise(record: CustomExercise): Promise<void>;
	putWorkout(record: Workout): Promise<void>;
	putSet(record: WorkoutSet): Promise<void>;
}

export interface ExistingImportIds {
	workoutIds: ReadonlySet<string>;
	setIds: ReadonlySet<string>;
	customIds: ReadonlySet<string>;
	/** slug -> existing custom exercise id (live records). */
	customIdBySlug: ReadonlyMap<string, string>;
}

export interface ImportFailure {
	entity: 'workouts' | 'sets' | 'customExercises';
	id: string;
	reason: string;
}

export interface ImportApplyReport {
	written: { workouts: number; sets: number; customExercises: number };
	reusedCustomExercises: number;
	/** Records whose id collided and were written under a fresh id. */
	remappedIds: number;
	skipped: SkippedImportRow[];
	failures: ImportFailure[];
}

function describeCause(cause: unknown): string {
	return cause instanceof Error ? cause.message : String(cause);
}

function firstIssue(issues: readonly v.BaseIssue<unknown>[]): string {
	const first = issues[0];
	return first === undefined ? 'invalid record' : first.message;
}

export async function applyImport(
	records: ImportRecordSet,
	existing: ExistingImportIds,
	writer: ImportWriter,
	options: { newId?: () => string } = {}
): Promise<ImportApplyReport> {
	const newId = options.newId ?? (() => crypto.randomUUID());
	const report: ImportApplyReport = {
		written: { workouts: 0, sets: 0, customExercises: 0 },
		reusedCustomExercises: 0,
		remappedIds: 0,
		skipped: [],
		failures: []
	};

	const usedCustomIds = new Set<string>(existing.customIds);
	const usedWorkoutIds = new Set<string>(existing.workoutIds);
	const usedSetIds = new Set<string>(existing.setIds);

	for (const custom of records.customExercises) {
		if (custom.slug !== null && existing.customIdBySlug.has(custom.slug)) {
			report.reusedCustomExercises += 1;
			continue;
		}
		const parsed = v.safeParse(CustomExerciseSchema, custom);
		if (!parsed.success) {
			report.skipped.push({
				row: 0,
				reason: 'Custom exercise "' + custom.name + '" failed its check: ' + firstIssue(parsed.issues)
			});
			continue;
		}
		let record = parsed.output;
		if (usedCustomIds.has(record.id)) {
			record = { ...record, id: newId() };
			report.remappedIds += 1;
		}
		try {
			await writer.putCustomExercise(record);
			usedCustomIds.add(record.id);
			report.written.customExercises += 1;
		} catch (cause) {
			report.failures.push({ entity: 'customExercises', id: record.id, reason: describeCause(cause) });
		}
	}

	const workoutIdMap = new Map<string, string>();
	const landedWorkoutIds = new Set<string>();
	for (const workout of records.workouts) {
		const parsed = v.safeParse(WorkoutSchema, workout);
		if (!parsed.success) {
			report.skipped.push({
				row: 0,
				reason: 'Workout "' + workout.title + '" (' + workout.date + ') failed its check: ' + firstIssue(parsed.issues)
			});
			continue;
		}
		let record = parsed.output;
		if (usedWorkoutIds.has(record.id)) {
			const fresh = newId();
			workoutIdMap.set(record.id, fresh);
			record = { ...record, id: fresh };
			report.remappedIds += 1;
		} else {
			workoutIdMap.set(record.id, record.id);
		}
		try {
			await writer.putWorkout(record);
			usedWorkoutIds.add(record.id);
			landedWorkoutIds.add(record.id);
			report.written.workouts += 1;
		} catch (cause) {
			report.failures.push({ entity: 'workouts', id: record.id, reason: describeCause(cause) });
		}
	}

	for (const setRecord of records.sets) {
		const mappedWorkoutId = workoutIdMap.get(setRecord.workoutId);
		if (mappedWorkoutId === undefined || !landedWorkoutIds.has(mappedWorkoutId)) {
			report.skipped.push({
				row: 0,
				reason: 'Set for its workout was not imported (the workout was skipped or could not be written).'
			});
			continue;
		}
		const candidate = { ...setRecord, workoutId: mappedWorkoutId };
		const parsed = v.safeParse(WorkoutSetSchema, candidate);
		if (!parsed.success) {
			report.skipped.push({
				row: 0,
				reason: 'Set failed its check: ' + firstIssue(parsed.issues)
			});
			continue;
		}
		let record = parsed.output;
		if (usedSetIds.has(record.id)) {
			record = { ...record, id: newId() };
			report.remappedIds += 1;
		}
		try {
			await writer.putSet(record);
			usedSetIds.add(record.id);
			report.written.sets += 1;
		} catch (cause) {
			report.failures.push({ entity: 'sets', id: record.id, reason: describeCause(cause) });
		}
	}

	return report;
}

/** How many parsed ids already exist on this device (the preview's
 * conflict count). Custom exercises count only when neither their id
 * nor their slug is already here. */
export function countImportConflicts(records: ImportRecordSet, existing: ExistingImportIds): number {
	let conflicts = 0;
	for (const workout of records.workouts) {
		if (existing.workoutIds.has(workout.id)) conflicts += 1;
	}
	for (const setRecord of records.sets) {
		if (existing.setIds.has(setRecord.id)) conflicts += 1;
	}
	for (const custom of records.customExercises) {
		const slugKnown = custom.slug !== null && existing.customIdBySlug.has(custom.slug);
		if (!slugKnown && existing.customIds.has(custom.id)) conflicts += 1;
	}
	return conflicts;
}