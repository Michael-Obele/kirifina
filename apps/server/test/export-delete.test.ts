import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import * as v from "valibot";
import { sql } from "drizzle-orm";
import { PlaceSchema, ProfileSchema, WorkoutSchema, type Workout } from "@kirifina/shared";
import { createTestContext, ready, signIn, signUp, authedFetch } from "./helpers.ts";
import { countOwnerRecords, sha256Hex } from "../src/backup-export.ts";
import { crc32 } from "../src/zip.ts";

const ctx = createTestContext();
afterAll(async () => {
  await ctx.close();
});
beforeEach(async () => {
  await ready(ctx);
});

const T1 = "2026-12-10T10:00:00.000Z";
const T2 = "2026-12-10T11:00:00.000Z";

function id(n: number): string {
  return "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
}

function workout(recordId: string, overrides: Partial<Workout> = {}): Workout {
  return v.parse(WorkoutSchema, {
    id: recordId,
    version: 1,
    createdAt: T1,
    updatedAt: T1,
    deletedAt: null,
    date: "2026-12-10",
    title: "Morning",
    routineId: null,
    routineDayId: null,
    placeId: null,
    notes: "",
    finishedAt: null,
    ...overrides,
  });
}

type App = ReturnType<ReturnType<typeof createTestContext>["appForMode"]>;

/** Parse a stored-entry ZIP written by src/zip.ts (method 0 only). */
function unzipStored(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files = new Map<string, Uint8Array>();
  let at = 0;
  while (at + 30 <= bytes.length && view.getUint32(at, true) === 0x04034b50) {
    const method = view.getUint16(at + 8, true);
    const crc = view.getUint32(at + 14, true);
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const extraLength = view.getUint16(at + 28, true);
    expect(method).toBe(0);
    const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLength));
    const data = bytes.subarray(at + 30 + nameLength + extraLength, at + 30 + nameLength + extraLength + size);
    expect(crc32(data)).toBe(crc);
    files.set(name, new Uint8Array(data));
    at += 30 + nameLength + extraLength + size;
  }
  expect(view.getUint32(at, true)).toBe(0x02014b50);
  return files;
}

const ENTITY_FILES = [
  "profiles.json",
  "places.json",
  "routines.json",
  "routine-days.json",
  "routine-exercises.json",
  "custom-exercises.json",
  "workouts.json",
  "sets.json",
  "body-records.json",
  "photos.json",
  "journal-entries.json",
  "ai-plan-drafts.json",
];

async function exportZip(app: App, cookie: string): Promise<Response> {
  return authedFetch(app, "GET", "/api/me/export", cookie);
}

describe("GET /api/me/export", () => {
  test("shape matches the device backup manifest and holds only the owner's live records", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "export-a@example.com");
    const b = await signUp(app, "export-b@example.com");
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);

    const profile = v.parse(ProfileSchema, {
      id: id(61),
      version: 1,
      createdAt: T1,
      updatedAt: T1,
      deletedAt: null,
      displayName: "A",
      unitsPreference: "metric",
      themePreference: "system",
      weeklyGoal: 3,
      constraintsText: "",
    });
    const aWorkout = workout(id(62), { title: "A workout" });
    const bWorkout = workout(id(63), { title: "B workout" });
    const deletedPlace = v.parse(PlaceSchema, {
      id: id(64),
      version: 2,
      createdAt: T1,
      updatedAt: T2,
      deletedAt: T2,
      name: "Gone",
      equipment: [],
    });

    for (const [cookie, records] of [
      [a.cookie, [profile, aWorkout, deletedPlace]],
      [b.cookie, [bWorkout]],
    ] as const) {
      const res = await authedFetch(app, "POST", "/api/sync/push", cookie, { records });
      expect(res.status).toBe(200);
    }

    const unauth = await exportZip(app, "");
    expect(unauth.status).toBe(401);

    const res = await exportZip(app, a.cookie);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/zip");
    expect(res.headers.get("content-disposition")).toContain("kirifina-backup-");

    const files = unzipStored(new Uint8Array(await res.arrayBuffer()));
    expect([...files.keys()]).toEqual([...ENTITY_FILES, "manifest.json"]);

    const manifest = JSON.parse(new TextDecoder().decode(files.get("manifest.json"))) as {
      format: string;
      schemaVersion: number;
      exportedAt: string;
      includesMedia: boolean;
      entities: Record<string, number>;
      files: Record<string, { sha256: string; bytes: number }>;
      media: unknown[];
    };
    expect(manifest.format).toBe("kirifina-backup");
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.includesMedia).toBe(false);
    expect(manifest.media).toEqual([]);
    expect(manifest.entities).toEqual({
      profiles: 1,
      places: 0,
      routines: 0,
      routineDays: 0,
      routineExercises: 0,
      customExercises: 0,
      workouts: 1,
      sets: 0,
      bodyRecords: 0,
      photos: 0,
      journalEntries: 0,
      aiPlanDrafts: 0,
    });

    for (const file of ENTITY_FILES) {
      const bytes = files.get(file);
      expect(bytes).toBeDefined();
      expect(manifest.files[file]?.bytes).toBe(bytes?.length);
      expect(manifest.files[file]?.sha256).toBe(sha256Hex(bytes as Uint8Array));
    }
    expect(Object.keys(manifest.files).sort()).toEqual([...ENTITY_FILES].sort());

    const workouts = JSON.parse(new TextDecoder().decode(files.get("workouts.json"))) as unknown[];
    expect(workouts).toEqual([aWorkout]);
    const profiles = JSON.parse(new TextDecoder().decode(files.get("profiles.json"))) as unknown[];
    expect(profiles).toEqual([profile]);
    // The tombstoned place is excluded, exactly as on device.
    const places = JSON.parse(new TextDecoder().decode(files.get("places.json"))) as unknown[];
    expect(places).toEqual([]);

    // B's export holds B's record and none of A's.
    const bFiles = unzipStored(new Uint8Array(await (await exportZip(app, b.cookie)).arrayBuffer()));
    const bWorkouts = JSON.parse(new TextDecoder().decode(bFiles.get("workouts.json"))) as unknown[];
    expect(bWorkouts).toEqual([bWorkout]);
  });
});

describe("DELETE /api/me", () => {
  test("deletes the account and cascades every record; other accounts are untouched", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "delete-a@example.com");
    const b = await signUp(app, "delete-b@example.com");
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);

    await authedFetch(app, "POST", "/api/sync/push", a.cookie, {
      records: [workout(id(70))],
    });
    await authedFetch(app, "POST", "/api/sync/push", b.cookie, {
      records: [workout(id(71), { title: "B stays" })],
    });

    // Password-reset verification rows for A (value = account id, and
    // a legacy-shaped row with the email as value) must not survive.
    await ctx.db.execute(
      sql`insert into verification (id, identifier, value, expires_at, created_at, updated_at) values ('reset-row-1', 'reset-password:tok-a', ${a.userId}, now() + interval '1 hour', now(), now()), ('reset-row-2', 'reset-password:tok-b', ${"delete-a@example.com"}, now() + interval '1 hour', now(), now())`,
    );

    const unauth = await authedFetch(app, "DELETE", "/api/me", "");
    expect(unauth.status).toBe(401);

    // A query param naming B is ignored: deletion is session-scoped.
    const del = await authedFetch(app, "DELETE", "/api/me?userId=" + b.userId, a.cookie);
    expect(del.status).toBe(200);
    expect(await del.json()).toEqual({ deleted: true });

    const meAfter = await authedFetch(app, "GET", "/api/me", a.cookie);
    expect(meAfter.status).toBe(401);
    const signInAfter = await signIn(app, "delete-a@example.com");
    expect(signInAfter.status).not.toBe(200);

    expect(await countOwnerRecords(ctx.db, a.userId)).toBe(0);
    const userRows = await ctx.db.execute(
      sql`select count(*)::int as count from "user" where id = ${a.userId}`,
    );
    expect(Number((userRows[0] as { count: number }).count)).toBe(0);
    const sessionRows = await ctx.db.execute(
      sql`select count(*)::int as count from session where user_id = ${a.userId}`,
    );
    expect(Number((sessionRows[0] as { count: number }).count)).toBe(0);

    const resetRows = await ctx.db.execute(
      sql`select count(*)::int as count from verification where identifier like 'reset-password:%'`,
    );
    expect(Number((resetRows[0] as { count: number }).count)).toBe(0);

    // B is fully intact: session, records, export.
    const bMe = await authedFetch(app, "GET", "/api/me", b.cookie);
    expect(bMe.status).toBe(200);
    expect(await countOwnerRecords(ctx.db, b.userId)).toBe(1);
    const bExport = await exportZip(app, b.cookie);
    expect(bExport.status).toBe(200);
    const bFiles = unzipStored(new Uint8Array(await bExport.arrayBuffer()));
    const bWorkouts = JSON.parse(
      new TextDecoder().decode(bFiles.get("workouts.json")),
    ) as Array<{ title: string }>;
    expect(bWorkouts.map((w) => w.title)).toEqual(["B stays"]);

    // Deleting B as well leaves no entity rows for anyone.
    const delB = await authedFetch(app, "DELETE", "/api/me", b.cookie);
    expect(delB.status).toBe(200);
    expect(await countOwnerRecords(ctx.db, b.userId)).toBe(0);
  });
});