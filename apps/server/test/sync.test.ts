import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import * as v from "valibot";
import {
  PlaceSchema,
  PullResponseSchema,
  PushResponseSchema,
  RoutineExerciseSchema,
  WorkoutSchema,
  type Place,
  type PullResponse,
  type PushResponse,
  type RoutineExercise,
  type SyncRecord,
  type Workout,
} from "@kirifina/shared";
import { createTestContext, ready, signIn, signUp, authedFetch } from "./helpers.ts";

const ctx = createTestContext();
afterAll(async () => {
  await ctx.close();
});
beforeEach(async () => {
  await ready(ctx);
});

const T1 = "2026-12-10T10:00:00.000Z";
const T2 = "2026-12-10T11:00:00.000Z";
const T3 = "2026-12-10T12:00:00.000Z";
const T4 = "2026-12-10T13:00:00.000Z";
const T5 = "2026-12-10T14:00:00.000Z";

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

function place(recordId: string, overrides: Partial<Place> = {}): Place {
  return v.parse(PlaceSchema, {
    id: recordId,
    version: 1,
    createdAt: T1,
    updatedAt: T1,
    deletedAt: null,
    name: "Garage gym",
    equipment: [],
    ...overrides,
  });
}

function routineExercise(recordId: string, overrides: Record<string, unknown> = {}): SyncRecord {
  return v.parse(RoutineExerciseSchema, {
    id: recordId,
    version: 1,
    createdAt: T1,
    updatedAt: T1,
    deletedAt: null,
    routineDayId: id(900),
    exerciseId: "push-up",
    order: 0,
    targetSets: 3,
    targetReps: 10,
    targetDurationSec: null,
    loadGuidance: "light",
    notes: "",
    ...overrides,
  }) as SyncRecord;
}

type App = ReturnType<ReturnType<typeof createTestContext>["appForMode"]>;

async function push(app: App, cookie: string, records: SyncRecord[]): Promise<PushResponse> {
  const res = await authedFetch(app, "POST", "/api/sync/push", cookie, { records });
  expect(res.status).toBe(200);
  const body = (await res.json()) as PushResponse;
  expect(v.parse(PushResponseSchema, body)).toBeDefined();
  return body;
}

async function pull(app: App, cookie: string, since?: number): Promise<PullResponse> {
  const path = since === undefined ? "/api/sync/pull" : "/api/sync/pull?since=" + String(since);
  const res = await authedFetch(app, "GET", path, cookie);
  expect(res.status).toBe(200);
  const body = (await res.json()) as PullResponse;
  expect(v.parse(PullResponseSchema, body)).toBeDefined();
  return body;
}

describe("push and pull", () => {
  test("push accepts with version and sequence; pull returns it in sequence order", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "a@example.com");
    const w = workout(id(1));

    const pushed = await push(app, a.cookie, [w]);
    expect(pushed.acceptedIds).toEqual([w.id]);
    expect(pushed.accepted).toHaveLength(1);
    expect(pushed.accepted[0]?.version).toBe(1);
    expect(pushed.accepted[0]?.sequence).toBeGreaterThanOrEqual(1);
    expect(pushed.conflicts).toEqual([]);

    const page = await pull(app, a.cookie, 0);
    expect(page.changes).toHaveLength(1);
    expect(page.changes[0]?.ownerId).toBe(a.userId);
    expect(page.changes[0]?.record).toEqual(w);
    expect(page.nextSequence).toBe(pushed.accepted[0]?.sequence ?? -1);

    const noParam = await pull(app, a.cookie);
    expect(noParam.changes).toHaveLength(1);

    const empty = await pull(app, a.cookie, page.nextSequence);
    expect(empty.changes).toEqual([]);
    expect(empty.nextSequence).toBe(page.nextSequence);
  });

  test("replaying the same push returns the same verdicts and never duplicates", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "a@example.com");
    const w = workout(id(2), { title: "Replay me" });

    const first = await push(app, a.cookie, [w]);
    const second = await push(app, a.cookie, [w]);
    expect(second).toEqual(first);

    // The same record twice inside one batch is also one write.
    const dup = await push(app, a.cookie, [workout(id(3)), workout(id(3))]);
    expect(dup.acceptedIds).toEqual([id(3), id(3)]);
    expect(dup.accepted[0]?.sequence).toBe(dup.accepted[1]?.sequence);

    const page = await pull(app, a.cookie, 0);
    expect(page.changes.map((c) => c.record.id)).toEqual([id(2), id(3)]);
  });

  test("validation and auth: unknown fields, empty batch, bad since, no session", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "a@example.com");
    expect(a.status).toBe(200);

    const sneaky = await authedFetch(app, "POST", "/api/sync/push", a.cookie, {
      records: [{ ...workout(id(4)), ownerId: a.userId }],
    });
    expect(sneaky.status).toBe(400);
    expect(((await sneaky.json()) as { error: { code: string } }).error.code).toBe(
      "validation_failed",
    );

    const empty = await authedFetch(app, "POST", "/api/sync/push", a.cookie, { records: [] });
    expect(empty.status).toBe(400);

    const noSessionPush = await authedFetch(app, "POST", "/api/sync/push", "", {
      records: [workout(id(5))],
    });
    expect(noSessionPush.status).toBe(401);

    const noSessionPull = await authedFetch(app, "GET", "/api/sync/pull?since=0", "");
    expect(noSessionPull.status).toBe(401);

    for (const bad of ["abc", "-1", "1.5", ""]) {
      const res = await authedFetch(app, "GET", "/api/sync/pull?since=" + bad, a.cookie);
      expect(res.status).toBe(400);
    }

    const wrongMethod = await authedFetch(app, "GET", "/api/sync/push", a.cookie);
    expect(wrongMethod.status).toBe(405);

    // None of the rejected pushes stored anything.
    expect((await pull(app, a.cookie, 0)).changes).toEqual([]);
  });
});

describe("conflicts: version guard (immediate-successor rule)", () => {
  test("a stale write is rejected and the server version is returned", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "a@example.com");
    const w = workout(id(10));
    await push(app, a.cookie, [w]);
    const v2 = workout(id(10), { version: 2, updatedAt: T2, title: "Server title" });
    await push(app, a.cookie, [v2]);

    // Older version, even with a later claimed timestamp, loses.
    const stale = workout(id(10), { version: 1, updatedAt: T5, title: "Stale title" });
    const res = await push(app, a.cookie, [stale]);
    expect(res.acceptedIds).toEqual([]);
    expect(res.conflicts).toHaveLength(1);
    expect(res.conflicts[0]?.id).toBe(id(10));
    expect(res.conflicts[0]?.serverVersion).toBe(2);
    expect(res.conflicts[0]?.serverRecord.record).toEqual(v2);

    // Equal version but divergent payload is a conflict too.
    const divergent = workout(id(10), { version: 2, updatedAt: T3, title: "Divergent" });
    const res2 = await push(app, a.cookie, [divergent]);
    expect(res2.acceptedIds).toEqual([]);
    expect(res2.conflicts[0]?.serverRecord.record).toEqual(v2);

    const page = await pull(app, a.cookie, 0);
    expect(page.changes[page.changes.length - 1]?.record).toEqual(v2);
  });

  test("an immediate successor is accepted regardless of client clock; writes store whole (no field merge)", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "a@example.com");

    const ex = routineExercise(id(11));
    await push(app, a.cookie, [ex]);
    const v2 = routineExercise(id(11), {
      version: 2,
      updatedAt: T2,
      targetReps: 12,
    });
    const pushedV2 = await push(app, a.cookie, [v2]);
    expect(pushedV2.acceptedIds).toEqual([id(11)]);

    // v3 is the immediate successor of the stored v2, so version (not
    // the claimed updatedAt, which is older) decides: accepted whole.
    const staleV3 = routineExercise(id(11), {
      version: 3,
      updatedAt: T1,
      targetReps: 99,
      targetDurationSec: 60,
    });
    const acceptedStale = await push(app, a.cookie, [staleV3]);
    expect(acceptedStale.acceptedIds).toEqual([id(11)]);
    expect(acceptedStale.conflicts).toEqual([]);

    // A successor that omits the optional loadGuidance stores the
    // record whole: the field stays omitted (no field-level merge
    // resurrecting the server value).
    const { loadGuidance: _omit, ...withoutGuidance } = v.parse(
      RoutineExerciseSchema,
      routineExercise(id(11), { version: 4, updatedAt: T3, targetReps: 15 }),
    );
    void _omit;
    const v4 = await push(app, a.cookie, [withoutGuidance as unknown as SyncRecord]);
    expect(v4.acceptedIds).toEqual([id(11)]);
    expect(v4.accepted[0]?.version).toBe(4);

    const page = await pull(app, a.cookie, 0);
    const stored = page.changes[page.changes.length - 1]?.record as RoutineExercise;
    expect(stored.targetReps).toBe(15);
    expect(stored.loadGuidance).toBeUndefined();
    expect(stored.createdAt).toBe(T1);
  });

  test("a divergent advancing write that skips versions is rejected, never merged", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "a@example.com");
    await push(app, a.cookie, [workout(id(13))]);
    const serverV2 = workout(id(13), { version: 2, updatedAt: T2, title: "Server title" });
    await push(app, a.cookie, [serverV2]);

    // A late device still based on v1 edits notes three times offline
    // (v5, carrying the old title) and pushes after the server is at
    // v2: divergent advancing write, rejected with the server record.
    const late = workout(id(13), {
      version: 5,
      updatedAt: T5,
      title: "Morning",
      notes: "Late notes",
    });
    const res = await push(app, a.cookie, [late]);
    expect(res.acceptedIds).toEqual([]);
    expect(res.conflicts).toHaveLength(1);
    expect(res.conflicts[0]?.serverVersion).toBe(2);
    expect(res.conflicts[0]?.serverRecord.record).toEqual(serverV2);

    const page = await pull(app, a.cookie, 0);
    expect(page.changes[page.changes.length - 1]?.record).toEqual(serverV2);

    // Resolving as the immediate successor of the server version
    // (the client's keep-local choice) is accepted fast-forward.
    const resolved = workout(id(13), {
      version: 3,
      updatedAt: T5,
      title: "Morning",
      notes: "Late notes",
    });
    const repush = await push(app, a.cookie, [resolved]);
    expect(repush.accepted).toEqual([
      expect.objectContaining({ id: id(13), version: 3 }),
    ]);
  });

  test("two devices converge after interleaved offline edits", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "dev-a@example.com");
    const b = await signIn(app, "dev-a@example.com");
    expect(b.status).toBe(200);

    const w = workout(id(12));
    await push(app, a.cookie, [w]);

    const bView = await pull(app, b.cookie, 0);
    expect(bView.changes).toHaveLength(1);

    // Device A edits the title and pushes v2.
    const aEdit = workout(id(12), { version: 2, updatedAt: T2, title: "A title" });
    await push(app, a.cookie, [aEdit]);

    // Device B, still on v1 offline, edits notes at v2: conflict.
    const bEdit = workout(id(12), { version: 2, updatedAt: T3, notes: "B notes" });
    const bPush = await push(app, b.cookie, [bEdit]);
    expect(bPush.acceptedIds).toEqual([]);
    expect(bPush.conflicts[0]?.serverRecord.record).toEqual(aEdit);

    // B rebases: its change onto the server record as v3.
    const rebased = workout(id(12), {
      version: 3,
      updatedAt: T4,
      title: "A title",
      notes: "B notes",
    });
    const bRepush = await push(app, b.cookie, [rebased]);
    expect(bRepush.accepted).toEqual([
      expect.objectContaining({ id: id(12), version: 3 }),
    ]);

    // Both devices pull the same final record.
    const aFinal = await pull(app, a.cookie, 0);
    const bFinal = await pull(app, b.cookie, 0);
    expect(aFinal).toEqual(bFinal);
    const final = aFinal.changes[aFinal.changes.length - 1]?.record as Workout;
    expect(final.title).toBe("A title");
    expect(final.notes).toBe("B notes");
    expect(final.version).toBe(3);
  });
});

describe("append-only replay batches and createdAt ownership", () => {
  test("consecutive versions of one record replay in one batch as immediate successors", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "a@example.com");
    const v1 = workout(id(60), { title: "One" });
    const v2 = workout(id(60), { version: 2, updatedAt: T2, title: "Two" });
    const v3 = workout(id(60), { version: 3, updatedAt: T3, title: "Three" });
    const sent = await push(app, a.cookie, [v1, v2, v3]);
    expect(sent.acceptedIds).toEqual([id(60), id(60), id(60)]);
    expect(sent.accepted.map((entry) => entry.version)).toEqual([1, 2, 3]);
    expect(sent.conflicts).toEqual([]);
    const page = await pull(app, a.cookie, 0);
    expect(page.changes).toHaveLength(1);
    expect(page.changes[0]?.record).toEqual(v3);
  });

  test("a successor's divergent createdAt is forced to the stored server createdAt", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "a@example.com");
    await push(app, a.cookie, [workout(id(61), { title: "Original" })]);
    const divergent = workout(id(61), {
      version: 2,
      createdAt: "1999-01-01T00:00:00.000Z",
      updatedAt: T2,
      title: "Edited",
    });
    const sent = await push(app, a.cookie, [divergent]);
    expect(sent.acceptedIds).toEqual([id(61)]);
    const stored = { ...divergent, createdAt: T1 };
    const page = await pull(app, a.cookie, 0);
    expect(page.changes[page.changes.length - 1]?.record).toEqual(stored);
    // Replaying the same divergent successor is idempotent, not a conflict.
    const replay = await push(app, a.cookie, [divergent]);
    expect(replay.acceptedIds).toEqual([id(61)]);
    expect(replay.conflicts).toEqual([]);
    expect((await pull(app, a.cookie, 0)).changes.map((c) => c.record)).toEqual([stored]);
  });
});

describe("push batch cap and lock timeout", () => {
  test("a batch over the per-transaction cap is rejected whole at the boundary", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "a@example.com");
    const records = Array.from({ length: 501 }, (_, i) => workout(id(6000 + i)));
    const res = await authedFetch(app, "POST", "/api/sync/push", a.cookie, { records });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      "validation_failed",
    );
    expect((await pull(app, a.cookie, 0)).changes).toEqual([]);
  });

  test("a push waiting past lock_timeout fails retryable (503) instead of holding its connection", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "a@example.com");
    let release: () => void = () => undefined;
    let lockedResolve: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const locked = new Promise<void>((resolve) => {
      lockedResolve = resolve;
    });
    const held = ctx.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(727374, 1)`);
      lockedResolve();
      await gate;
    });
    await locked;
    try {
      const res = await authedFetch(app, "POST", "/api/sync/push", a.cookie, {
        records: [workout(id(70))],
      });
      expect(res.status).toBe(503);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("sync_busy");
    } finally {
      release();
      await held;
    }
    // After the holder commits, the same push succeeds.
    const ok = await push(app, a.cookie, [workout(id(70))]);
    expect(ok.acceptedIds).toEqual([id(70)]);
  }, 20000);
});

describe("tombstones", () => {
  test("a successor tombstone beats an older edit; a successor edit resurrects", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "a@example.com");
    await push(app, a.cookie, [workout(id(20))]);
    await push(
      app,
      a.cookie,
      [workout(id(20), { version: 2, updatedAt: T2, title: "Edited" })],
    );

    // Delete based on v2: v3 tombstone at T3 wins.
    const tombstone = workout(id(20), {
      version: 3,
      updatedAt: T3,
      deletedAt: T3,
      title: "Edited",
    });
    const del = await push(app, a.cookie, [tombstone]);
    expect(del.acceptedIds).toEqual([id(20)]);

    // The older v2 edit arriving late loses to the tombstone.
    const lateEdit = await push(app, a.cookie, [
      workout(id(20), { version: 2, updatedAt: T2, title: "Edited" }),
    ]);
    expect(lateEdit.acceptedIds).toEqual([]);
    expect(lateEdit.conflicts[0]?.serverRecord.record.deletedAt).toBe(T3);

    // A successor tombstone wins by version even though its claimed
    // clock is older than the v2 edit's (clocks never decide).
    await push(app, a.cookie, [workout(id(21))]);
    await push(
      app,
      a.cookie,
      [workout(id(21), { version: 2, updatedAt: T5, title: "Kept" })],
    );
    const oldTombstone = await push(app, a.cookie, [
      workout(id(21), { version: 3, updatedAt: T3, deletedAt: T3 }),
    ]);
    expect(oldTombstone.acceptedIds).toEqual([id(21)]);
    expect(oldTombstone.conflicts).toEqual([]);

    // A newer edit over the tombstone resurrects it, cleared.
    const resurrect = workout(id(20), {
      version: 4,
      updatedAt: T4,
      deletedAt: null,
      title: "Back again",
    });
    const back = await push(app, a.cookie, [resurrect]);
    expect(back.acceptedIds).toEqual([id(20)]);

    const page = await pull(app, a.cookie, 0);
    const final20 = page.changes.filter((c) => c.record.id === id(20));
    expect(final20).toHaveLength(1);
    expect(final20[0]?.record).toEqual(resurrect);
    const final21 = page.changes.filter((c) => c.record.id === id(21));
    expect((final21[0]?.record as Workout).deletedAt).toBe(T3);
  });
});

describe("sequence ordering and clock skew", () => {
  test("sequences strictly increase across entities in push order", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "a@example.com");
    await push(app, a.cookie, [workout(id(30)), place(id(31))]);
    await push(app, a.cookie, [workout(id(32))]);
    await push(app, a.cookie, [
      workout(id(30), { version: 2, updatedAt: T2, title: "Again" }),
    ]);

    // Pull returns each record once, at its latest sequence: the
    // re-pushed workout 30 now sorts after 31 and 32.
    const page = await pull(app, a.cookie, 0);
    expect(page.changes.map((c) => c.record.id)).toEqual([id(31), id(32), id(30)]);
    const seqs = page.changes.map((c) => c.sequence);
    for (let i = 1; i < seqs.length; i += 1) {
      expect(seqs[i] ?? 0).toBeGreaterThan(seqs[i - 1] ?? 0);
    }
    expect(page.nextSequence).toBe(seqs[seqs.length - 1] ?? -1);

    const suffix = await pull(app, a.cookie, seqs[0] ?? 0);
    expect(suffix.changes.map((c) => c.sequence)).toEqual(seqs.slice(1));
  });

  test("client timestamps never reorder pull history; version guard beats a future clock", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "a@example.com");

    const past = workout(id(40), {
      createdAt: "2020-01-01T00:00:00.000Z",
      updatedAt: "2020-01-01T00:00:00.000Z",
      title: "Past clock",
    });
    const future = workout(id(41), {
      createdAt: "2999-01-01T00:00:00.000Z",
      updatedAt: "2999-01-01T00:00:00.000Z",
      title: "Future clock",
    });
    const normal = workout(id(42), { title: "Normal clock" });
    await push(app, a.cookie, [past]);
    await push(app, a.cookie, [future]);
    await push(app, a.cookie, [normal]);

    // Pull order is acceptance (sequence) order, not updatedAt order.
    const page = await pull(app, a.cookie, 0);
    expect(page.changes.map((c) => c.record.id)).toEqual([id(40), id(41), id(42)]);

    // A far-future timestamp on a stale version cannot rewrite the
    // stored record or move it in the sequence.
    const serverV2 = workout(id(42), { version: 2, updatedAt: T2, title: "Server v2" });
    await push(app, a.cookie, [serverV2]);
    const before = await pull(app, a.cookie, 0);
    const skewed = workout(id(42), {
      version: 1,
      updatedAt: "2999-01-01T00:00:00.000Z",
      title: "Skewed overwrite",
    });
    const res = await push(app, a.cookie, [skewed]);
    expect(res.acceptedIds).toEqual([]);
    expect(res.conflicts[0]?.serverRecord.record).toEqual(serverV2);

    const after = await pull(app, a.cookie, 0);
    expect(after.changes.map((c) => c.sequence)).toEqual(
      before.changes.map((c) => c.sequence),
    );
    expect(after.nextSequence).toBe(before.nextSequence);
  });
});

describe("pull pagination", () => {
  test("pull returns at most one page and the next page continues after it", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "page@example.com");
    const records = Array.from({ length: 501 }, (_, i) => workout(id(1000 + i)));
    // The per-transaction cap is 500 records; drain in chunks.
    for (let offset = 0; offset < records.length; offset += 100) {
      await push(app, a.cookie, records.slice(offset, offset + 100));
    }

    const page1 = await pull(app, a.cookie, 0);
    expect(page1.changes).toHaveLength(500);
    expect(page1.nextSequence).toBe(page1.changes[499]?.sequence ?? -1);

    const page2 = await pull(app, a.cookie, page1.nextSequence);
    expect(page2.changes).toHaveLength(1);
    expect(page2.changes[0]?.record.id).toBe(id(1500));
    expect(page2.nextSequence).toBeGreaterThan(page1.nextSequence);

    const page3 = await pull(app, a.cookie, page2.nextSequence);
    expect(page3.changes).toEqual([]);
  }, 30000);
});

describe("multi-account isolation on push and pull", () => {
  test("B cannot overwrite, read, or claim A's records", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "owner-a@example.com");
    const b = await signUp(app, "owner-b@example.com");
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);

    const aRecord = workout(id(50), { title: "A only" });
    await push(app, a.cookie, [aRecord]);

    // B pushes the same id with a hijack version: silently not
    // accepted, and no server record is disclosed to B.
    const hijack = workout(id(50), {
      version: 99,
      updatedAt: T5,
      title: "Hijacked",
    });
    const hijackRes = await push(app, b.cookie, [hijack]);
    expect(hijackRes.acceptedIds).toEqual([]);
    expect(hijackRes.conflicts).toEqual([]);
    // Rejected verdict carries the id + reason only, no serverRecord.
    expect(hijackRes.rejected).toEqual([{ id: id(50), reason: "foreign_owned" }]);

    // B's own records work and stay B's.
    const bRecord = workout(id(51), { title: "B only" });
    await push(app, b.cookie, [bRecord]);

    const aPull = await pull(app, a.cookie, 0);
    expect(aPull.changes.map((c) => c.record.id)).toEqual([id(50)]);
    expect((aPull.changes[0]?.record as Workout).title).toBe("A only");

    const bPull = await pull(app, b.cookie, 0);
    expect(bPull.changes.map((c) => c.record.id)).toEqual([id(51)]);
  });

  test("an id already used by a different entity kind is rejected with id + reason", async () => {
    const app = ctx.appForMode("multi");
    const a = await signUp(app, "kind@example.com");
    await push(app, a.cookie, [workout(id(52))]);
    const clash = await push(app, a.cookie, [place(id(52))]);
    expect(clash.acceptedIds).toEqual([]);
    expect(clash.conflicts).toEqual([]);
    expect(clash.rejected).toEqual([{ id: id(52), reason: "entity_kind_conflict" }]);
  });
});