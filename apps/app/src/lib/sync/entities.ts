import * as v from 'valibot';
import {
	BodyRecordSchema,
	CustomExerciseSchema,
	JournalEntrySchema,
	PhotoSchema,
	PlaceSchema,
	ProfileSchema,
	RoutineDaySchema,
	RoutineExerciseSchema,
	RoutineSchema,
	SyncRecordSchema,
	WorkoutSchema,
	WorkoutSetSchema,
	type SyncRecord
} from '@kirifina/shared';
import type { StoreName } from '../data/db';

/**
 * The one mapping between on-device stores, server entity kinds and the
 * shared Valibot schemas (M6-T2). The kind names match the server's
 * entity definitions (apps/server/src/entities.ts) and the backup
 * entity names, so push, pull, conflict display and backfill all read
 * this list instead of re-deriving it.
 *
 * A record's kind is decided by trying each shared schema, exactly as
 * the server classifies an incoming record: the schemas are strict
 * objects with disjoint required fields, so a valid record matches
 * exactly one. Pulled records are validated with PullResponseSchema by
 * the server client first, then classified here before they may touch
 * a local store.
 */
export type SyncEntityKind =
	| 'profile'
	| 'place'
	| 'routine'
	| 'routineDay'
	| 'routineExercise'
	| 'customExercise'
	| 'workout'
	| 'workoutSet'
	| 'bodyRecord'
	| 'photo'
	| 'journalEntry';

export interface SyncEntityDef {
	kind: SyncEntityKind;
	storeName: StoreName;
	schema: v.GenericSchema<unknown, SyncRecord>;
}

export const SYNC_ENTITIES = [
	{ kind: 'profile', storeName: 'profiles', schema: ProfileSchema },
	{ kind: 'place', storeName: 'places', schema: PlaceSchema },
	{ kind: 'routine', storeName: 'routines', schema: RoutineSchema },
	{ kind: 'routineDay', storeName: 'routineDays', schema: RoutineDaySchema },
	{ kind: 'routineExercise', storeName: 'routineExercises', schema: RoutineExerciseSchema },
	{ kind: 'customExercise', storeName: 'customExercises', schema: CustomExerciseSchema },
	{ kind: 'workout', storeName: 'workouts', schema: WorkoutSchema },
	{ kind: 'workoutSet', storeName: 'sets', schema: WorkoutSetSchema },
	{ kind: 'bodyRecord', storeName: 'bodyRecords', schema: BodyRecordSchema },
	{ kind: 'photo', storeName: 'photos', schema: PhotoSchema },
	{ kind: 'journalEntry', storeName: 'journalEntries', schema: JournalEntrySchema }
] as const satisfies readonly SyncEntityDef[];

/**
 * AI-draft provenance (the aiPlanDrafts store) is deliberately NOT a
 * sync entity: it is device-local minimal metadata (routine link,
 * date, provider category) and never leaves the device except inside
 * a user-requested device backup.
 */

export const ENTITY_BY_KIND: Readonly<Record<SyncEntityKind, SyncEntityDef>> =
	Object.fromEntries(SYNC_ENTITIES.map((def) => [def.kind, def])) as unknown as Record<
		SyncEntityKind,
		SyncEntityDef
	>;

export const ENTITY_BY_STORE: Readonly<Partial<Record<StoreName, SyncEntityDef>>> =
	Object.fromEntries(SYNC_ENTITIES.map((def) => [def.storeName, def]));

export function kindForStore(storeName: StoreName): SyncEntityKind | null {
	return ENTITY_BY_STORE[storeName]?.kind ?? null;
}

export function entityDefForStore(storeName: StoreName): SyncEntityDef | null {
	return ENTITY_BY_STORE[storeName] ?? null;
}

/** Validate and classify one candidate record. Returns the entity def
 * plus the schema-normalized record, or null when no shared schema
 * accepts it (never written to a local store). */
export function classifySyncRecord(
	candidate: unknown
): { def: SyncEntityDef; record: SyncRecord } | null {
	const asRecord = v.safeParse(SyncRecordSchema, candidate);
	if (!asRecord.success) return null;
	for (const def of SYNC_ENTITIES) {
		const parsed = v.safeParse(def.schema, asRecord.output);
		if (parsed.success) return { def, record: parsed.output };
	}
	return null;
}
