import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgSequence,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type {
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
 * Shared sequence stamping every sync change (D9/D11): server sequence
 * decides pull order across all entities, so entity tables draw from
 * this one sequence instead of per-table serials.
 */
export const recordSequence = pgSequence("record_sequence");

/* Better Auth tables: field sets for the Drizzle adapter
 * (user/session/account/verification). Adapter maps by property name. */

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Sync entity tables: every entity in data-catalog.md plus the server
 * columns owner_id (FK to the account, cascade on account deletion) and
 * a shared server sequence. The validated client record is stored in
 * payload; meta columns mirror id/version/timestamps so ownership,
 * version guards and sequence ordering are queryable. Records reach
 * payload only after shared-schema validation (see db/records.ts).
 */
function ownedTable<P>(name: string) {
  return pgTable(
    name,
    {
      id: uuid("id").primaryKey(),
      ownerId: text("owner_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
      sequence: bigint("sequence", { mode: "number" })
        .notNull()
        .default(sql.raw("nextval('record_sequence')")),
      version: integer("version").notNull(),
      createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
      updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
      deletedAt: timestamp("deleted_at", { withTimezone: true }),
      payload: jsonb("payload").$type<P>().notNull(),
    },
    (table) => [index(name + "_owner_sequence_idx").on(table.ownerId, table.sequence)],
  );
}

export const workouts = ownedTable<Workout>("workouts");
export const workoutSets = ownedTable<WorkoutSet>("workout_sets");
export const routines = ownedTable<Routine>("routines");
export const routineDays = ownedTable<RoutineDay>("routine_days");
export const routineExercises = ownedTable<RoutineExercise>("routine_exercises");
export const customExercises = ownedTable<CustomExercise>("custom_exercises");
export const bodyRecords = ownedTable<BodyRecord>("body_records");
export const photos = ownedTable<Photo>("photos");
export const journalEntries = ownedTable<JournalEntry>("journal_entries");
export const places = ownedTable<Place>("places");
export const profiles = ownedTable<Profile>("profiles");
// No ai_plan_drafts table: AI-draft provenance is device-local
// metadata since the M7 review (it was removed from sync whole).

/**
 * Server-stored AI consent (D13): one row per account, checked by the
 * server before any provider call. Not a sync record; it never leaves
 * the server except as the consent-state answer for its own owner.
 * Consent is active only while grantedAt is set and revokedAt is null.
 */
export const aiConsents = pgTable("ai_consents", {
  ownerId: text("owner_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  grantedAt: timestamp("granted_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Per-account daily AI request counts (the cost guard): one row per
 * owner per UTC day, incremented atomically before a provider call so
 * concurrent requests cannot both slip under the cap. Owner-scoped by
 * construction; counts are never exposed across accounts.
 */
export const aiDailyUsage = pgTable(
  "ai_daily_usage",
  {
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    usageDate: date("usage_date", { mode: "string" }).notNull(),
    requestCount: integer("request_count").notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.ownerId, table.usageDate] }),
  ],
);

export const schema = {
  user,
  session,
  account,
  verification,
  workouts,
  workoutSets,
  routines,
  routineDays,
  routineExercises,
  customExercises,
  bodyRecords,
  photos,
  journalEntries,
  places,
  profiles,
  aiConsents,
  aiDailyUsage,
};
