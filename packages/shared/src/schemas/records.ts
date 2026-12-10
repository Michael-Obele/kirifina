import * as v from 'valibot';
import {
  IsoDateSchema,
  IsoDateTimeSchema,
  NonEmptyStringSchema,
  RecordMetaFields,
  UuidSchema,
} from './common.ts';
import {
  BodyRegionSchema,
  EquipmentSchema,
  LevelSchema,
} from './catalogue.ts';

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

function numberAtLeast(minValue: number) {
  return v.pipe(v.number(), v.minValue(minValue));
}

export const WorkoutSchema = v.strictObject({
  ...RecordMetaFields,
  date: IsoDateSchema,
  title: v.string(),
  routineId: v.nullable(UuidSchema),
  // Day provenance for routine-started sessions. Optional on input (with a
  // null fallback) so rows stored before this field existed still parse;
  // new writes always set it explicitly (a day uuid, or null when the
  // workout did not start from a routine day).
  routineDayId: v.optional(v.nullable(UuidSchema), null),
  placeId: v.nullable(UuidSchema),
  notes: v.string(),
  finishedAt: v.nullable(IsoDateTimeSchema),
});
export type Workout = v.InferOutput<typeof WorkoutSchema>;

export const SetTypes = [
  'working',
  'warmup',
  'drop',
  'failure',
  'rest-pause',
  'cluster',
] as const;
export const SetTypeSchema = v.picklist(SetTypes);
export type SetType = v.InferOutput<typeof SetTypeSchema>;

/** loadKg is canonical kilograms. rpe (1-10) and rir are nullable so a set
 * can be logged in one tap without effort ratings. */
export const WorkoutSetSchema = v.strictObject({
  ...RecordMetaFields,
  workoutId: UuidSchema,
  exerciseId: NonEmptyStringSchema,
  order: intAtLeast(0),
  setType: SetTypeSchema,
  reps: v.nullable(intAtLeast(0)),
  loadKg: v.nullable(numberAtLeast(0)),
  durationSec: v.nullable(intAtLeast(0)),
  rpe: v.nullable(v.pipe(v.number(), v.minValue(1), v.maxValue(10))),
  rir: v.nullable(numberAtLeast(0)),
  restSec: v.nullable(intAtLeast(0)),
  completed: v.boolean(),
});
export type WorkoutSet = v.InferOutput<typeof WorkoutSetSchema>;
export const SetSchema = WorkoutSetSchema;
export type SetRecord = WorkoutSet;

export const RoutineExerciseSchema = v.pipe(
  v.strictObject({
    ...RecordMetaFields,
    routineDayId: UuidSchema,
    exerciseId: NonEmptyStringSchema,
    order: intAtLeast(0),
    targetSets: intAtLeast(1),
    targetReps: v.nullable(intAtLeast(1)),
    targetDurationSec: v.nullable(intAtLeast(1)),
    loadGuidance: v.optional(v.string()),
    notes: v.string(),
  }),
  v.check(
    (exercise) =>
      exercise.targetReps !== null || exercise.targetDurationSec !== null,
    'Routine exercise needs targetReps or targetDurationSec',
  ),
);
export type RoutineExercise = v.InferOutput<typeof RoutineExerciseSchema>;

/** Exercises join a day through RoutineExercise.routineDayId and its order. */
export const RoutineDaySchema = v.strictObject({
  ...RecordMetaFields,
  routineId: UuidSchema,
  name: NonEmptyStringSchema,
  lightDay: v.boolean(),
});
export type RoutineDay = v.InferOutput<typeof RoutineDaySchema>;

/** days holds RoutineDay ids in running order. */
export const RoutineSchema = v.strictObject({
  ...RecordMetaFields,
  name: NonEmptyStringSchema,
  days: v.array(UuidSchema),
  isRotation: v.boolean(),
  weeklyTarget: intBetween(0, 7),
  deloadEveryWeeks: v.nullable(intAtLeast(1)),
});
export type Routine = v.InferOutput<typeof RoutineSchema>;

/** Catalogue fields plus on-device media refs (metadata only; the binary
 * stays on the device unless attachment sync is enabled in settings). */
export const CustomExerciseSchema = v.strictObject({
  ...RecordMetaFields,
  slug: v.nullable(NonEmptyStringSchema),
  name: NonEmptyStringSchema,
  aliases: v.array(v.string()),
  primaryMuscles: v.pipe(v.array(BodyRegionSchema), v.minLength(1)),
  secondaryMuscles: v.array(BodyRegionSchema),
  equipment: EquipmentSchema,
  level: LevelSchema,
  artId: v.nullable(NonEmptyStringSchema),
  frames: v.nullable(intBetween(2, 3)),
  instructions: v.array(v.string()),
  tips: v.array(v.string()),
  mediaRefs: v.array(NonEmptyStringSchema),
});
export type CustomExercise = v.InferOutput<typeof CustomExerciseSchema>;

/** Weight plus the ten canonical measurements. Storage units are kg for
 * weight and cm for every measurement; display units convert at render. */
export const BodyRecordKinds = [
  'weight',
  'neck',
  'chest',
  'waist',
  'hips',
  'biceps',
  'forearms',
  'thigh',
  'calf',
  'shoulders',
  'wrist',
] as const;
export const BodyRecordKindSchema = v.picklist(BodyRecordKinds);
export type BodyRecordKind = v.InferOutput<typeof BodyRecordKindSchema>;

export const BodyRecordUnits = ['kg', 'cm'] as const;
export const BodyRecordUnitSchema = v.picklist(BodyRecordUnits);
export type BodyRecordUnit = v.InferOutput<typeof BodyRecordUnitSchema>;

export const BodyRecordSchema = v.pipe(
  v.strictObject({
    ...RecordMetaFields,
    date: IsoDateSchema,
    kind: BodyRecordKindSchema,
    value: v.pipe(v.number(), v.gtValue(0)),
    unit: BodyRecordUnitSchema,
  }),
  v.check(
    (record) =>
      record.kind === 'weight'
        ? record.unit === 'kg'
        : record.unit === 'cm',
    'BodyRecord unit must be canonical: kg for weight, cm otherwise',
  ),
);
export type BodyRecord = v.InferOutput<typeof BodyRecordSchema>;

/** Exactly one context: a workout or a body record. Binary sync is off by
 * default, so only the local file ref travels in the record. */
export const PhotoSchema = v.pipe(
  v.strictObject({
    ...RecordMetaFields,
    workoutId: v.nullable(UuidSchema),
    bodyRecordId: v.nullable(UuidSchema),
    localRef: NonEmptyStringSchema,
    capturedAt: IsoDateTimeSchema,
  }),
  v.check(
    (photo) => (photo.workoutId !== null) !== (photo.bodyRecordId !== null),
    'Photo needs exactly one of workoutId or bodyRecordId',
  ),
);
export type Photo = v.InferOutput<typeof PhotoSchema>;

export const JournalEntrySchema = v.strictObject({
  ...RecordMetaFields,
  date: IsoDateSchema,
  text: v.string(),
  photoId: v.nullable(UuidSchema),
  videoRef: v.nullable(NonEmptyStringSchema),
});
export type JournalEntry = v.InferOutput<typeof JournalEntrySchema>;

export const PlaceSchema = v.strictObject({
  ...RecordMetaFields,
  name: NonEmptyStringSchema,
  equipment: v.array(EquipmentSchema),
});
export type Place = v.InferOutput<typeof PlaceSchema>;

export const UnitsPreferences = ['metric', 'imperial'] as const;
export const UnitsPreferenceSchema = v.picklist(UnitsPreferences);
export type UnitsPreference = v.InferOutput<typeof UnitsPreferenceSchema>;

export const ThemePreferences = ['light', 'dark', 'system'] as const;
export const ThemePreferenceSchema = v.picklist(ThemePreferences);
export type ThemePreference = v.InferOutput<typeof ThemePreferenceSchema>;

export const ProfileSchema = v.strictObject({
  ...RecordMetaFields,
  displayName: NonEmptyStringSchema,
  unitsPreference: UnitsPreferenceSchema,
  themePreference: ThemePreferenceSchema,
  weeklyGoal: intBetween(0, 7),
  constraintsText: v.string(),
});
export type Profile = v.InferOutput<typeof ProfileSchema>;

/**
 * Device-local metadata for an AI draft: the routine it produced
 * (createdAt is its date) and the provider category only — never the
 * full draft, never a goal-derived prompt summary, and never a model
 * name. This record is not a sync record (see SyncRecordSchema): it
 * stays on the device except inside a user-requested device backup.
 */
export const AIPlanDraftRecordSchema = v.strictObject({
  ...RecordMetaFields,
  providerCategory: NonEmptyStringSchema,
  routineId: v.nullable(UuidSchema),
});
export type AIPlanDraftRecord = v.InferOutput<
  typeof AIPlanDraftRecordSchema
>;
export const AIPlanDraftSchema = AIPlanDraftRecordSchema;
export type AIPlanDraft = AIPlanDraftRecord;
