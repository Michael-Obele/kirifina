import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import * as v from "valibot";
import {
  PlaceSchema,
  WorkoutSchema,
  type Place,
  type Workout,
} from "@kirifina/shared";
import { entityRepos, placesRepo, workoutsRepo } from "../src/db/records.ts";
import { createTestContext, ready, signUp } from "./helpers.ts";

const ctx = createTestContext();
afterAll(async () => {
  await ctx.close();
});
beforeEach(async () => {
  await ready(ctx);
});

function workout(id: string, overrides: Partial<Workout> = {}): Workout {
  return v.parse(WorkoutSchema, {
    id,
    version: 1,
    createdAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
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

function place(id: string): Place {
  return v.parse(PlaceSchema, {
    id,
    version: 1,
    createdAt: "2026-12-10T10:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
    deletedAt: null,
    name: "Garage gym",
    equipment: [],
  });
}

describe("owner scoping", () => {
  test("user A cannot read user B records through the helpers", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "a@example.com");
    const b = await signUp(app, "b@example.com");
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);

    const aWorkout = workout("22222222-2222-4222-8222-222222222222");
    const bWorkout = workout("33333333-3333-4333-8333-333333333333", { title: "B only" });
    await workoutsRepo.insert(ctx.db, a.userId, aWorkout);
    await workoutsRepo.insert(ctx.db, b.userId, bWorkout);

    const aSeesOwn = await workoutsRepo.get(ctx.db, a.userId, aWorkout.id);
    expect(aSeesOwn?.record.title).toBe("Morning");
    expect(aSeesOwn?.ownerId).toBe(a.userId);

    const bSeesA = await workoutsRepo.get(ctx.db, b.userId, aWorkout.id);
    expect(bSeesA).toBeUndefined();

    const aList = await workoutsRepo.list(ctx.db, a.userId);
    expect(aList.map((r) => r.record.id)).toEqual([aWorkout.id]);

    const generic = await entityRepos.workout.get(ctx.db, b.userId, bWorkout.id);
    expect(generic?.record.title).toBe("B only");
  });

  test("update and remove are owner-scoped too", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "a2@example.com");
    const b = await signUp(app, "b2@example.com");
    const w = workout("44444444-4444-4444-8444-444444444444");
    await workoutsRepo.insert(ctx.db, a.userId, w);

    const edited = workout(w.id, { version: 2, title: "Edited by B" });
    const bUpdate = await workoutsRepo.update(ctx.db, b.userId, edited);
    expect(bUpdate).toBeUndefined();
    expect((await workoutsRepo.get(ctx.db, a.userId, w.id))?.record.title).toBe("Morning");

    expect(await workoutsRepo.remove(ctx.db, b.userId, w.id)).toBe(false);
    expect(await workoutsRepo.get(ctx.db, a.userId, w.id)).toBeDefined();
    expect(await workoutsRepo.remove(ctx.db, a.userId, w.id)).toBe(true);
  });

  test("update stamps a fresh shared sequence above the insert sequence", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "seq-update@example.com");
    const w = workout("66666666-6666-4666-8666-666666666666");
    const inserted = await workoutsRepo.insert(ctx.db, a.userId, w);
    const updated = await workoutsRepo.update(
      ctx.db,
      a.userId,
      workout(w.id, { version: 2, title: "Edited" }),
    );
    expect(updated?.sequence).toBeGreaterThan(inserted.sequence);
    expect((await workoutsRepo.get(ctx.db, a.userId, w.id))?.sequence).toBe(updated?.sequence);
  });

  test("server sequence is shared and increasing across entities", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "seq@example.com");
    const w = await workoutsRepo.insert(
      ctx.db,
      a.userId,
      workout("55555555-5555-4555-8555-555555555555"),
    );
    const p = await placesRepo.insert(
      ctx.db,
      a.userId,
      place("66666666-6666-4666-8666-666666666666"),
    );
    expect(w.sequence).toBeGreaterThanOrEqual(1);
    expect(p.sequence).toBeGreaterThan(w.sequence);
  });
});
