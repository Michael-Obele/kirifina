import * as v from 'valibot';
import { UuidSchema } from './common.ts';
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
} from './records.ts';

/** Any client record that can travel in a sync batch. Client records never
 * carry ownerId or sequence; those live only on ServerRecordSchema. */
export const SyncRecordSchema = v.union([
  WorkoutSchema,
  WorkoutSetSchema,
  RoutineSchema,
  RoutineDaySchema,
  RoutineExerciseSchema,
  CustomExerciseSchema,
  BodyRecordSchema,
  PhotoSchema,
  JournalEntrySchema,
  PlaceSchema,
  ProfileSchema,
  AIPlanDraftRecordSchema,
]);
export type SyncRecord = v.InferOutput<typeof SyncRecordSchema>;

export const ServerRecordSchema = v.strictObject({
  ownerId: UuidSchema,
  sequence: v.pipe(v.number(), v.integer(), v.minValue(1)),
  record: SyncRecordSchema,
});
export type ServerRecord = v.InferOutput<typeof ServerRecordSchema>;

/** One drained outbox batch, in the order the changes were made. */
export const PushRequestSchema = v.strictObject({
  records: v.pipe(v.array(SyncRecordSchema), v.minLength(1)),
});
export type PushRequest = v.InferOutput<typeof PushRequestSchema>;

export const PushConflictSchema = v.pipe(
  v.strictObject({
    id: UuidSchema,
    serverVersion: v.pipe(v.number(), v.integer(), v.minValue(1)),
    serverRecord: ServerRecordSchema,
  }),
  v.check(
    (conflict) =>
      conflict.serverVersion === conflict.serverRecord.record.version,
    'PushConflict.serverVersion must match the server record version',
  ),
);
export type PushConflict = v.InferOutput<typeof PushConflictSchema>;

export const PushResponseSchema = v.strictObject({
  acceptedIds: v.array(UuidSchema),
  conflicts: v.array(PushConflictSchema),
});
export type PushResponse = v.InferOutput<typeof PushResponseSchema>;

/** Changes in strictly increasing server sequence order. nextSequence is
 * the last seen sequence after this page (the last change, or the
 * request's since value when the page is empty). */
export const PullResponseSchema = v.pipe(
  v.strictObject({
    changes: v.array(ServerRecordSchema),
    nextSequence: v.pipe(v.number(), v.integer(), v.minValue(0)),
  }),
  v.check((page) => {
    for (let index = 1; index < page.changes.length; index += 1) {
      const previous = page.changes[index - 1];
      const current = page.changes[index];
      if (!previous || !current || current.sequence <= previous.sequence) {
        return false;
      }
    }
    const last = page.changes[page.changes.length - 1];
    return last === undefined || page.nextSequence >= last.sequence;
  }, 'PullResponse changes must be in sequence order with nextSequence at or after the last change'),
);
export type PullResponse = v.InferOutput<typeof PullResponseSchema>;
