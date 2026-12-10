import { and, asc, eq, sql } from "drizzle-orm";
import type { Table } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import type { RecordMeta } from "@kirifina/shared";
import type { Db } from "./client.ts";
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
} from "./schema.ts";
import type {
  AIPlanDraftRecord,
  BodyRecord,
  CustomExercise,
  JournalEntry,
  Photo,
  Place,
  Profile,
  Routine,
  RoutineDay,
  RoutineExercise,
  Workout,
  WorkoutSet,
} from "@kirifina/shared";

/**
 * Owner-scoping helpers for every sync-entity query (D11): each read and
 * write filters by the authenticated owner id from the session. A client
 * supplied owner is never accepted here; callers pass the session owner.
 * payload holds the validated record (callers validate with the shared
 * Valibot schema before insert); ownership is enforced here regardless.
 */

// All entity tables share this column shape by construction (see
// ownedTable in schema.ts); payload typing is handled at the repo boundary.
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

export interface OwnedRow<P> {
  ownerId: string;
  sequence: number;
  version: number;
  record: P;
}

type OwnedTable<P> = Table & OwnedColumns<P>;

export interface OwnedRepo<P extends RecordMeta> {
  get(db: Db, ownerId: string, id: string): Promise<OwnedRow<P> | undefined>;
  list(db: Db, ownerId: string): Promise<OwnedRow<P>[]>;
  insert(db: Db, ownerId: string, record: P): Promise<OwnedRow<P>>;
  update(db: Db, ownerId: string, record: P): Promise<OwnedRow<P> | undefined>;
  remove(db: Db, ownerId: string, id: string): Promise<boolean>;
}

interface Row<P> {
  ownerId: string;
  sequence: number;
  version: number;
  payload: P;
}

function toRow<P>(row: Row<P>): OwnedRow<P> {
  return {
    ownerId: row.ownerId,
    sequence: row.sequence,
    version: row.version,
    record: row.payload,
  };
}

function repo<P extends RecordMeta>(table: OwnedTable<P>): OwnedRepo<P> {
  const meta = (record: P) => ({
    version: record.version,
    createdAt: new Date(record.createdAt),
    updatedAt: new Date(record.updatedAt),
    deletedAt: record.deletedAt === null ? null : new Date(record.deletedAt),
    payload: record,
  });
  const cols = {
    ownerId: table.ownerId,
    sequence: table.sequence,
    version: table.version,
    payload: table.payload,
  };
  return {
    async get(db, ownerId, id) {
      const rows = await db
        .select(cols)
        .from(table)
        .where(and(eq(table.id, id), eq(table.ownerId, ownerId)))
        .limit(1);
      const row = rows[0] as unknown as Row<P> | undefined;
      return row === undefined ? undefined : toRow(row);
    },
    async list(db, ownerId) {
      const rows = await db
        .select(cols)
        .from(table)
        .where(eq(table.ownerId, ownerId))
        .orderBy(asc(table.sequence));
      return (rows as unknown as Row<P>[]).map(toRow);
    },
    async insert(db, ownerId, record) {
      const rows = await db
        .insert(table)
        .values({ id: record.id, ownerId, ...meta(record) })
        .returning(cols);
      const row = rows[0] as unknown as Row<P> | undefined;
      if (row === undefined) throw new Error("insert returned no row");
      return toRow(row);
    },
    async update(db, ownerId, record) {
      const rows = await db
        .update(table)
        .set({ ...meta(record), sequence: sql.raw("nextval('record_sequence')") } as never)
        .where(and(eq(table.id, record.id), eq(table.ownerId, ownerId)))
        .returning(cols);
      const row = rows[0] as unknown as Row<P> | undefined;
      return row === undefined ? undefined : toRow(row);
    },
    async remove(db, ownerId, id) {
      const rows = await db
        .delete(table)
        .where(and(eq(table.id, id), eq(table.ownerId, ownerId)))
        .returning({ id: table.id });
      return rows.length > 0;
    },
  };
}

export const workoutsRepo = repo<Workout>(workouts as never);
export const workoutSetsRepo = repo<WorkoutSet>(workoutSets as never);
export const routinesRepo = repo<Routine>(routines as never);
export const routineDaysRepo = repo<RoutineDay>(routineDays as never);
export const routineExercisesRepo = repo<RoutineExercise>(routineExercises as never);
export const customExercisesRepo = repo<CustomExercise>(customExercises as never);
export const bodyRecordsRepo = repo<BodyRecord>(bodyRecords as never);
export const photosRepo = repo<Photo>(photos as never);
export const journalEntriesRepo = repo<JournalEntry>(journalEntries as never);
export const placesRepo = repo<Place>(places as never);
export const profilesRepo = repo<Profile>(profiles as never);
export const aiPlanDraftsRepo = repo<AIPlanDraftRecord>(aiPlanDrafts as never);

export type EntityKind =
  | "workout"
  | "workoutSet"
  | "routine"
  | "routineDay"
  | "routineExercise"
  | "customExercise"
  | "bodyRecord"
  | "photo"
  | "journalEntry"
  | "place"
  | "profile"
  | "aiPlanDraft";

export const entityRepos = {
  workout: workoutsRepo,
  workoutSet: workoutSetsRepo,
  routine: routinesRepo,
  routineDay: routineDaysRepo,
  routineExercise: routineExercisesRepo,
  customExercise: customExercisesRepo,
  bodyRecord: bodyRecordsRepo,
  photo: photosRepo,
  journalEntry: journalEntriesRepo,
  place: placesRepo,
  profile: profilesRepo,
  aiPlanDraft: aiPlanDraftsRepo,
} as const;
