import * as v from 'valibot';

/** Canonical storage values only. Display units stay out of stored records;
 * Profile.unitsPreference is the sole display-units field in this package. */
export const UuidSchema = v.pipe(v.string(), v.uuid());
export type Uuid = v.InferOutput<typeof UuidSchema>;

function isRealCalendarDate(year: number, month: number, day: number): boolean {
  const parsed = new Date(0);
  parsed.setUTCFullYear(year, month - 1, day);
  parsed.setUTCHours(0, 0, 0, 0);
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

function isRealIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match === null) return false;
  return isRealCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

function isRealIsoDateTime(value: string): boolean {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:[Zz]|[+-]\d{2}:?\d{2})$/.exec(
      value,
    );
  if (match === null) return false;
  if (!isRealCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]))) return false;
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (hour > 23 || minute > 59 || second > 59) return false;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return false;
  // Round-trip the instant: an impossible component that a parser rolled
  // over (for example 2026-02-31 becoming 2026-03-03) must not validate.
  return new Date(parsed.toISOString()).getTime() === parsed.getTime();
}

// isoTimestamp requires a timezone designator (Z or offset), unlike
// valibot isoDateTime, so JS toISOString() output validates as stored.
// The round-trip checks reject regex-valid but impossible calendar
// values such as 2026-02-31 that parsers would otherwise shift or drop.
export const IsoDateTimeSchema = v.pipe(
  v.string(),
  v.isoTimestamp(),
  v.check(isRealIsoDateTime, 'Timestamp must be a real date and time.'),
);
export type IsoDateTime = v.InferOutput<typeof IsoDateTimeSchema>;

export const IsoDateSchema = v.pipe(
  v.string(),
  v.isoDate(),
  v.check(isRealIsoDate, 'Date must be a real calendar date.'),
);
export type IsoDate = v.InferOutput<typeof IsoDateSchema>;

export const NonEmptyStringSchema = v.pipe(v.string(), v.minLength(1));
export type NonEmptyString = v.InferOutput<typeof NonEmptyStringSchema>;

/** Fields every user sync record carries. Spread into each entity schema. */
export const RecordMetaFields = {
  id: UuidSchema,
  version: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(2147483647)),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  deletedAt: v.nullable(IsoDateTimeSchema),
};

export const RecordMetaSchema = v.strictObject(RecordMetaFields);
export type RecordMeta = v.InferOutput<typeof RecordMetaSchema>;
