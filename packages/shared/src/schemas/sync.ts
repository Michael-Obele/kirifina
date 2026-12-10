import * as v from 'valibot';
import { NonEmptyStringSchema, UuidSchema } from './common.ts';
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
  WorkoutSchema,
  WorkoutSetSchema,
} from './records.ts';

/** Any client record that can travel in a sync batch. Client records never
 * carry ownerId or sequence; those live only on ServerRecordSchema.
 * AIPlanDraftRecord is deliberately absent: AI-draft provenance is
 * device-local metadata and never syncs. */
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
]);
export type SyncRecord = v.InferOutput<typeof SyncRecordSchema>;

/** ownerId is the account id from the auth provider (Better Auth
 * text ids), so it is a non-empty string, not a UUID: client
 * records carry UUIDs, account ids do not necessarily. */
export const ServerRecordSchema = v.strictObject({
  ownerId: NonEmptyStringSchema,
  sequence: v.pipe(v.number(), v.integer(), v.minValue(1)),
  record: SyncRecordSchema,
});
export type ServerRecord = v.InferOutput<typeof ServerRecordSchema>;

/** Maximum records in one push batch (one server transaction): a
 * batch larger than this is rejected whole at the boundary, so the
 * server never runs an unbounded transaction. Clients drain their
 * outbox in smaller batches. */
export const PUSH_BATCH_MAX_RECORDS = 500;

/** One drained outbox batch, in the order the changes were made. */
export const PushRequestSchema = v.strictObject({
  records: v.pipe(
    v.array(SyncRecordSchema),
    v.minLength(1),
    v.maxLength(PUSH_BATCH_MAX_RECORDS),
  ),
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

/** One accepted write with the server-stamped version and sequence the
 * client must adopt, so it can advance its pull cursor and rebase
 * later writes on the stored version. */
export const PushAcceptedSchema = v.strictObject({
  id: UuidSchema,
  version: v.pipe(v.number(), v.integer(), v.minValue(1)),
  sequence: v.pipe(v.number(), v.integer(), v.minValue(1)),
});
export type PushAccepted = v.InferOutput<typeof PushAcceptedSchema>;

/** One write the server rejected without a server record to show: the
 * id is foreign-owned, already used by a different entity kind, or not
 * classifiable as any sync entity. No serverRecord is ever attached,
 * so another account's payload cannot leak through a rejection. The
 * client drops the outbox entry for a rejected id instead of retrying
 * it forever. */
export const PushRejectedReasonSchema = v.union([
  v.literal('foreign_owned'),
  v.literal('entity_kind_conflict'),
  v.literal('unclassifiable')
]);
export type PushRejectedReason = v.InferOutput<typeof PushRejectedReasonSchema>;

export const PushRejectedSchema = v.strictObject({
  id: UuidSchema,
  reason: PushRejectedReasonSchema
});
export type PushRejected = v.InferOutput<typeof PushRejectedSchema>;

export const PushResponseSchema = v.pipe(
  v.strictObject({
    acceptedIds: v.array(UuidSchema),
    accepted: v.array(PushAcceptedSchema),
    conflicts: v.array(PushConflictSchema),
    rejected: v.array(PushRejectedSchema),
  }),
  v.check(
    (response) =>
      response.acceptedIds.length === response.accepted.length &&
      response.acceptedIds.every(
        (id, index) => response.accepted[index]?.id === id,
      ),
    'PushResponse.acceptedIds must match the accepted entries in order',
  ),
);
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
