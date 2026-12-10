import * as v from 'valibot';
import { IsoDateTimeSchema } from './common.ts';
import { EquipmentSchema, LevelSchema } from './catalogue.ts';

function intAtLeast(minValue: number) {
  return v.pipe(v.number(), v.integer(), v.minValue(minValue));
}

function intBetween(minValue: number, maxValue: number) {
  return v.pipe(
    v.number(),
    v.integer(),
    v.minValue(minValue),
    v.maxValue(maxValue),
  );
}

function boundedString(minLength: number, maxLength: number) {
  return v.pipe(v.string(), v.minLength(minLength), v.maxLength(maxLength));
}

/**
 * Draft caps mirroring the routine-builder limits (target sets/reps/
 * duration): a provider cannot return a megabyte or 10k-exercise
 * draft that passes the server and freezes the preview whole.
 */
export const AI_DRAFT_MAX_TARGET_SETS = 30;
export const AI_DRAFT_MAX_TARGET_REPS = 200;
export const AI_DRAFT_MAX_TARGET_DURATION_SEC = 3600;
export const AI_DRAFT_MAX_EXERCISES_PER_DAY = 50;
export const AI_DRAFT_MAX_TOTAL_EXERCISES = 100;
export const AI_DRAFT_MAX_CONSTRAINTS_CLAIMED = 20;
export const AI_DRAFT_MAX_NAME_LENGTH = 200;
export const AI_DRAFT_MAX_DAY_NAME_LENGTH = 100;
export const AI_DRAFT_MAX_RATIONALE_LENGTH = 500;
export const AI_DRAFT_MAX_LOAD_GUIDANCE_LENGTH = 500;
export const AI_DRAFT_MAX_CONSTRAINT_CLAIM_LENGTH = 200;

/** One AI-proposed exercise. exerciseId must name a catalogue entry; that
 * membership check runs against the catalogue beyond this shape check. */
export const AIDraftExerciseSchema = v.pipe(
  v.strictObject({
    exerciseId: boundedString(1, 200),
    targetSets: intBetween(1, AI_DRAFT_MAX_TARGET_SETS),
    targetReps: v.nullable(intBetween(1, AI_DRAFT_MAX_TARGET_REPS)),
    targetDurationSec: v.nullable(
      intBetween(1, AI_DRAFT_MAX_TARGET_DURATION_SEC),
    ),
    loadGuidance: v.optional(
      boundedString(0, AI_DRAFT_MAX_LOAD_GUIDANCE_LENGTH),
    ),
  }),
  v.check(
    (exercise) =>
      exercise.targetReps !== null || exercise.targetDurationSec !== null,
    'AI draft exercise needs targetReps or targetDurationSec',
  ),
);
export type AIDraftExercise = v.InferOutput<typeof AIDraftExerciseSchema>;

export const AIDraftDaySchema = v.strictObject({
  name: boundedString(1, AI_DRAFT_MAX_DAY_NAME_LENGTH),
  exercises: v.pipe(
    v.array(AIDraftExerciseSchema),
    v.minLength(1),
    v.maxLength(AI_DRAFT_MAX_EXERCISES_PER_DAY),
  ),
  rationale: boundedString(1, AI_DRAFT_MAX_RATIONALE_LENGTH),
});
export type AIDraftDay = v.InferOutput<typeof AIDraftDaySchema>;

/** Strict on purpose: any malformed AI output fails whole, never partially. */
export const AIDraftSchema = v.pipe(
  v.strictObject({
    name: boundedString(1, AI_DRAFT_MAX_NAME_LENGTH),
    days: v.pipe(v.array(AIDraftDaySchema), v.minLength(1), v.maxLength(7)),
    constraintsClaimed: v.pipe(
      v.array(boundedString(0, AI_DRAFT_MAX_CONSTRAINT_CLAIM_LENGTH)),
      v.maxLength(AI_DRAFT_MAX_CONSTRAINTS_CLAIMED),
    ),
  }),
  v.check(
    (draft) =>
      draft.days.reduce((total, day) => total + day.exercises.length, 0) <=
      AI_DRAFT_MAX_TOTAL_EXERCISES,
    'AI draft has too many exercises in total',
  ),
);
export type AIDraft = v.InferOutput<typeof AIDraftSchema>;

/**
 * A place name: bounded text with no control characters, so a newline
 * or other control byte in a place cannot inject extra prompt lines.
 */
const PlaceNameSchema = v.pipe(
  boundedString(1, 100),
  v.check(
    (place) => !/[\u0000-\u001F\u007F]/.test(place),
    'Place names must not contain control characters',
  ),
);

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
    places: v.pipe(v.array(PlaceNameSchema), v.maxLength(20)),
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
