import * as v from "valibot";
import type { Table } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import {
  AIPlanDraftRecordSchema,
  BodyRecordSchema,
  CustomExerciseSchema,
  JournalEntrySchema,
  PhotoSchema,
  PlaceSchema,
  ProfileSchema,
  RoutineDaySchema,
  RoutineExerciseSchema,
  RoutineSchema,
  WorkoutSchema,
  WorkoutSetSchema,
  type AIPlanDraftRecord,
  type BodyRecord,
  type CustomExercise,
  type JournalEntry,
  type Photo,
  type Place,
  type Profile,
  type Routine,
  type RoutineDay,
  type RoutineExercise,
  type SyncRecord,
  type Workout,
  type WorkoutSet,
} from "@kirifina/shared";
import type { EntityKind } from "./db/records.ts";
import {
  aiPlanDrafts,
  bodyRecords,
  customExercises,
  journalEntries,
  photos,
  places,
  profiles,
  routineDays,
  routineExercises,
  routines,
  workoutSets,
  workouts,
} from "./db/schema.ts";

/**
 * One definition per sync entity: its table, shared schema, and the
 * name/file it carries in the device backup ZIP (apps/web
 * src/lib/backup/entities.ts). Sync, export and account deletion all
 * read this list so the three can never drift apart; the order is
 * the device backup order.
 */
interface OwnedColumns<P> {
  id: PgColumn;
  ownerId: PgColumn;
  sequence: PgColumn;
  version: PgColumn;
  createdAt: PgColumn;
  updatedAt: PgColumn;
  deletedAt: PgColumn;
  payload: PgColumn<any>;
}

export interface EntityDef<P = SyncRecord> {
  kind: EntityKind;
  backupName: string;
  file: string;
  tableName: string;
  table: Table & OwnedColumns<P>;
  schema: v.GenericSchema<P, P>;
}

export const ENTITY_DEFS: EntityDef[] = [
  { kind: "profile", backupName: "profiles", file: "profiles.json", tableName: "profiles", table: profiles as never, schema: ProfileSchema as never },
  { kind: "place", backupName: "places", file: "places.json", tableName: "places", table: places as never, schema: PlaceSchema as never },
  { kind: "routine", backupName: "routines", file: "routines.json", tableName: "routines", table: routines as never, schema: RoutineSchema as never },
  { kind: "routineDay", backupName: "routineDays", file: "routine-days.json", tableName: "routine_days", table: routineDays as never, schema: RoutineDaySchema as never },
  { kind: "routineExercise", backupName: "routineExercises", file: "routine-exercises.json", tableName: "routine_exercises", table: routineExercises as never, schema: RoutineExerciseSchema as never },
  { kind: "customExercise", backupName: "customExercises", file: "custom-exercises.json", tableName: "custom_exercises", table: customExercises as never, schema: CustomExerciseSchema as never },
  { kind: "workout", backupName: "workouts", file: "workouts.json", tableName: "workouts", table: workouts as never, schema: WorkoutSchema as never },
  { kind: "workoutSet", backupName: "sets", file: "sets.json", tableName: "workout_sets", table: workoutSets as never, schema: WorkoutSetSchema as never },
  { kind: "bodyRecord", backupName: "bodyRecords", file: "body-records.json", tableName: "body_records", table: bodyRecords as never, schema: BodyRecordSchema as never },
  { kind: "photo", backupName: "photos", file: "photos.json", tableName: "photos", table: photos as never, schema: PhotoSchema as never },
  { kind: "journalEntry", backupName: "journalEntries", file: "journal-entries.json", tableName: "journal_entries", table: journalEntries as never, schema: JournalEntrySchema as never },
  { kind: "aiPlanDraft", backupName: "aiPlanDrafts", file: "ai-plan-drafts.json", tableName: "ai_plan_drafts", table: aiPlanDrafts as never, schema: AIPlanDraftRecordSchema as never },
];

export const ENTITY_DEF_BY_KIND: Record<EntityKind, EntityDef> = Object.fromEntries(
  ENTITY_DEFS.map((def) => [def.kind, def]),
) as Record<EntityKind, EntityDef>;

/**
 * Classify one validated sync record into its entity by trying each
 * shared schema. The schemas are strict objects with disjoint
 * required fields, so a valid record matches exactly one. Returns
 * the def (or undefined, which the caller treats as a conflict)
 * plus the record re-parsed with that entity schema, so stored
 * payloads carry the schema's normalized output (for example a
 * workout's routineDayId null fallback).
 */
export function classifyRecord(
  record: SyncRecord,
): { def: EntityDef; record: SyncRecord } | undefined {
  for (const def of ENTITY_DEFS) {
    const parsed = v.safeParse(def.schema, record);
    if (parsed.success) {
      return { def, record: parsed.output as SyncRecord };
    }
  }
  return undefined;
}

export type RecordByKind = {
  profile: Profile;
  place: Place;
  routine: Routine;
  routineDay: RoutineDay;
  routineExercise: RoutineExercise;
  customExercise: CustomExercise;
  workout: Workout;
  workoutSet: WorkoutSet;
  bodyRecord: BodyRecord;
  photo: Photo;
  journalEntry: JournalEntry;
  aiPlanDraft: AIPlanDraftRecord;
};
