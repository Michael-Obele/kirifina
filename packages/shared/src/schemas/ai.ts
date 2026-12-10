import * as v from 'valibot';
import { NonEmptyStringSchema } from './common.ts';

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
