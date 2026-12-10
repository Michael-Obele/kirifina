import * as v from 'valibot';
import { IsoDateTimeSchema, NonEmptyStringSchema } from './common.ts';
import { EquipmentSchema, LevelSchema } from './catalogue.ts';

function intAtLeast(minValue: number) {
  return v.pipe(v.number(), v.integer(), v.minValue(minValue));
}

/** One AI-proposed exercise. exerciseId must name a catalogue entry; that
 * membership check runs against the catalogue beyond this shape check. */
export const AIDraftExerciseSchema = v.pipe(
  v.strictObject({
    exerciseId: NonEmptyStringSchema,
    targetSets: intAtLeast(1),
    targetReps: v.nullable(intAtLeast(1)),
    targetDurationSec: v.nullable(intAtLeast(1)),
    loadGuidance: v.optional(v.string()),
  }),
  v.check(
    (exercise) =>
      exercise.targetReps !== null || exercise.targetDurationSec !== null,
    'AI draft exercise needs targetReps or targetDurationSec',
  ),
);
export type AIDraftExercise = v.InferOutput<typeof AIDraftExerciseSchema>;

export const AIDraftDaySchema = v.strictObject({
  name: NonEmptyStringSchema,
  exercises: v.pipe(v.array(AIDraftExerciseSchema), v.minLength(1)),
  rationale: NonEmptyStringSchema,
});
export type AIDraftDay = v.InferOutput<typeof AIDraftDaySchema>;

/** Strict on purpose: any malformed AI output fails whole, never partially. */
export const AIDraftSchema = v.strictObject({
  name: NonEmptyStringSchema,
  days: v.pipe(v.array(AIDraftDaySchema), v.minLength(1), v.maxLength(7)),
  constraintsClaimed: v.array(v.string()),
});
export type AIDraft = v.InferOutput<typeof AIDraftSchema>;

function boundedString(minLength: number, maxLength: number) {
  return v.pipe(v.string(), v.minLength(minLength), v.maxLength(maxLength));
}

/**
 * Constraints the client sends to POST /api/ai/draft-plan (D13).
 * Exercises travel as catalogue ids only; the schema has no field for
 * free-text exercise names, and unknown fields are rejected whole.
 * recentTrainingSummary is the summary the user inspected, and
 * approvedSummary must be byte-identical to it, so the server only
 * ever sends the provider the exact text the user approved.
 * userApiKey is a self-hosted per-request key (Q5 both-by-mode): it is
 * used for that one provider call and is never stored or synced.
 */
export const AIDraftPlanRequestSchema = v.pipe(
  v.strictObject({
    goal: boundedString(1, 500),
    daysPerWeek: v.pipe(
      v.number(),
      v.integer(),
      v.minValue(1),
      v.maxValue(7),
    ),
    equipment: v.pipe(v.array(EquipmentSchema), v.maxLength(10)),
    places: v.pipe(v.array(boundedString(1, 100)), v.maxLength(20)),
    experience: LevelSchema,
    constraintsText: boundedString(0, 2000),
    exerciseIds: v.pipe(
      v.array(boundedString(1, 200)),
      v.minLength(1),
      v.maxLength(500),
    ),
    recentTrainingSummary: boundedString(1, 4000),
    approvedSummary: boundedString(1, 4000),
    userApiKey: v.optional(boundedString(1, 512)),
  }),
  v.check(
    (request) => request.approvedSummary === request.recentTrainingSummary,
    'approvedSummary must match the inspected recentTrainingSummary',
  ),
  v.check(
    (request) =>
      new Set(request.exerciseIds).size === request.exerciseIds.length,
    'exerciseIds must not contain duplicates',
  ),
);
export type AIDraftPlanRequest = v.InferOutput<
  typeof AIDraftPlanRequestSchema
>;

/** Successful draft-plan response: the validated draft and nothing else. */
export const AIDraftPlanResponseSchema = v.strictObject({
  draft: AIDraftSchema,
});
export type AIDraftPlanResponse = v.InferOutput<
  typeof AIDraftPlanResponseSchema
>;

/** Grant or revoke server-stored AI consent for the signed-in account. */
export const AIDraftConsentUpdateSchema = v.strictObject({
  consented: v.boolean(),
});
export type AIDraftConsentUpdate = v.InferOutput<
  typeof AIDraftConsentUpdateSchema
>;

/** Stored consent state. revokedAt is the last revocation until a
 * re-grant clears it; both timestamps are null before first use. */
export const AIDraftConsentStateSchema = v.strictObject({
  consented: v.boolean(),
  grantedAt: v.nullable(IsoDateTimeSchema),
  revokedAt: v.nullable(IsoDateTimeSchema),
});
export type AIDraftConsentState = v.InferOutput<
  typeof AIDraftConsentStateSchema
>;
