import { describe, expect, test } from "bun:test";
import * as v from "valibot";
import { PushRequestSchema, WorkoutSchema } from "@kirifina/shared";
import { HttpError, parseJsonBody } from "../src/http.ts";

function workout(overrides: Record<string, unknown> = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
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
  };
}

function jsonRequest(body: unknown, raw?: string) {
  return new Request("http://localhost/api/sync/push", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: raw ?? JSON.stringify(body),
  });
}

describe("parseJsonBody with shared schemas", () => {
  test("accepts a valid push body", async () => {
    const parsed = await parseJsonBody(
      jsonRequest({ records: [workout()] }),
      PushRequestSchema,
    ) as { records: unknown[] };
    expect(parsed.records).toHaveLength(1);
    expect(v.parse(WorkoutSchema, parsed.records[0])).toBeDefined();
  });

  test("rejects unknown top-level fields", async () => {
    const err = await parseJsonBody(
      jsonRequest({ records: [workout()], ownerId: "mallory" }),
      PushRequestSchema,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(400);
    expect((err as HttpError).code).toBe("validation_failed");
  });

  test("rejects unknown fields inside a record", async () => {
    const err = await parseJsonBody(
      jsonRequest({ records: [workout({ sequence: 42 })] }),
      PushRequestSchema,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).code).toBe("validation_failed");
  });

  test("rejects a client-supplied owner inside a record", async () => {
    const err = await parseJsonBody(
      jsonRequest({ records: [workout({ ownerId: "11111111-1111-4111-8111-111111111111" })] }),
      PushRequestSchema,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).code).toBe("validation_failed");
  });

  test("counts streamed bytes and rejects past the cap without content-length", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(6 * 1024 * 1024));
        controller.enqueue(new Uint8Array(6 * 1024 * 1024));
        controller.close();
      },
    });
    const req = { headers: new Headers(), body: stream } as unknown as Request;
    const err = await parseJsonBody(req, PushRequestSchema).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(413);
    expect((err as HttpError).code).toBe("payload_too_large");
  });

  test("rejects malformed JSON", async () => {
    const err = await parseJsonBody(
      jsonRequest(null, "{not json"),
      PushRequestSchema,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).code).toBe("invalid_json");
  });
});
