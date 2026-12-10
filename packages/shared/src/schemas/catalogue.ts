import * as v from 'valibot';
import { NonEmptyStringSchema } from './common.ts';

export const BodyRegions = [
  'chest',
  'back',
  'shoulders',
  'biceps',
  'triceps',
  'forearms',
  'core',
  'glutes',
  'quadriceps',
  'hamstrings',
  'calves',
  'full-body',
] as const;
export const BodyRegionSchema = v.picklist(BodyRegions);
export type BodyRegion = v.InferOutput<typeof BodyRegionSchema>;

export const Equipments = [
  'bodyweight',
  'dumbbell',
  'barbell',
  'kettlebell',
  'band',
  'cable',
  'machine',
  'smith-machine',
  'bench',
  'other',
] as const;
export const EquipmentSchema = v.picklist(Equipments);
export type Equipment = v.InferOutput<typeof EquipmentSchema>;

export const Levels = ['beginner', 'intermediate', 'advanced'] as const;
export const LevelSchema = v.picklist(Levels);
export type Level = v.InferOutput<typeof LevelSchema>;

/** Instructions and tips are original Inyo text; empty arrays stay valid
 * until the pipeline authors them. */
export const ExerciseCatalogueEntrySchema = v.strictObject({
  id: NonEmptyStringSchema,
  slug: NonEmptyStringSchema,
  name: NonEmptyStringSchema,
  aliases: v.array(v.string()),
  primaryMuscles: v.pipe(v.array(BodyRegionSchema), v.minLength(1)),
  secondaryMuscles: v.array(BodyRegionSchema),
  equipment: EquipmentSchema,
  /** Optional until Inyo authors per-exercise levels; the upstream data has none. */
  level: v.optional(LevelSchema),
  artId: NonEmptyStringSchema,
  frames: v.pipe(v.number(), v.integer(), v.minValue(2), v.maxValue(3)),
  instructions: v.array(v.string()),
  tips: v.array(v.string()),
});
export type ExerciseCatalogueEntry = v.InferOutput<
  typeof ExerciseCatalogueEntrySchema
>;

export const ArtManifestRowSchema = v.strictObject({
  artId: NonEmptyStringSchema,
  upstreamPath: NonEmptyStringSchema,
  sourceUrl: v.pipe(v.string(), v.url()),
  licence: NonEmptyStringSchema,
  licenceUrl: v.pipe(v.string(), v.url()),
  attribution: NonEmptyStringSchema,
  frameCount: v.pipe(v.number(), v.integer(), v.minValue(1)),
  bytes: v.pipe(v.number(), v.integer(), v.minValue(0)),
  /** CC BY-SA change indication recorded per shipped file. */
  change: NonEmptyStringSchema,
});
export type ArtManifestRow = v.InferOutput<typeof ArtManifestRowSchema>;
