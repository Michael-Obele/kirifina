import * as v from 'valibot';

/** Canonical storage values only. Display units stay out of stored records;
 * Profile.unitsPreference is the sole display-units field in this package. */
export const UuidSchema = v.pipe(v.string(), v.uuid());
export type Uuid = v.InferOutput<typeof UuidSchema>;

// isoTimestamp requires a timezone designator (Z or offset), unlike
// valibot isoDateTime, so JS toISOString() output validates as stored.
export const IsoDateTimeSchema = v.pipe(v.string(), v.isoTimestamp());
export type IsoDateTime = v.InferOutput<typeof IsoDateTimeSchema>;

export const IsoDateSchema = v.pipe(v.string(), v.isoDate());
export type IsoDate = v.InferOutput<typeof IsoDateSchema>;

export const NonEmptyStringSchema = v.pipe(v.string(), v.minLength(1));
export type NonEmptyString = v.InferOutput<typeof NonEmptyStringSchema>;

/** Fields every user sync record carries. Spread into each entity schema. */
export const RecordMetaFields = {
  id: UuidSchema,
  version: v.pipe(v.number(), v.integer(), v.minValue(1)),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  deletedAt: v.nullable(IsoDateTimeSchema),
};

export const RecordMetaSchema = v.strictObject(RecordMetaFields);
export type RecordMeta = v.InferOutput<typeof RecordMetaSchema>;
