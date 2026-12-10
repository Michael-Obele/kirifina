import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { authedGet, createTestContext, ready, signIn, signUp } from "./helpers.ts";

const ctx = createTestContext();
afterAll(async () => {
  await ctx.close();
});
beforeEach(async () => {
  await ready(ctx);
});

describe("auth in multi mode", () => {
  test("sign-up creates a session; /api/me answers; sign-out ends it", async () => {
    const app = ctx.appForMode("multi");
    const up = await signUp(app, "ada@example.com");
    expect(up.status).toBe(200);
    expect(up.userId.length).toBeGreaterThan(0);
    expect(up.cookie).toContain("session_token");

    const me = await authedGet(app, "/api/me", up.cookie);
    expect(me.status).toBe(200);
    const meBody = (await me.json()) as { id: string; email: string; name: string };
    expect(meBody.id).toBe(up.userId);
    expect(meBody.email).toBe("ada@example.com");

    const out = await app.fetch(
      new Request("http://localhost/api/auth/sign-out", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: up.cookie },
        body: JSON.stringify({}),
      }),
    );
    expect(out.status).toBe(200);

    const after = await authedGet(app, "/api/me", up.cookie);
    expect(after.status).toBe(401);

    const backIn = await signIn(app, "ada@example.com");
    expect(backIn.status).toBe(200);
    expect(backIn.userId).toBe(up.userId);
    const me2 = await authedGet(app, "/api/me", backIn.cookie);
    expect(me2.status).toBe(200);
  });

  test("sign-in with a wrong password is rejected", async () => {
    const app = ctx.appForMode("multi");
    await signUp(app, "bob@example.com");
    const bad = await signIn(app, "bob@example.com", "wrong-password-value");
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect(bad.cookie).toBe("");
  });

  test("password reset fails honestly when no mailer is configured", async () => {
    const app = ctx.appForMode("multi");
    await signUp(app, "reset@example.com");
    const res = await app.fetch(
      new Request("http://localhost/api/auth/request-password-reset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "reset@example.com", redirectTo: "http://localhost/reset" }),
      }),
    );
    expect(res.status).toBe(503);
  });

  test("multiple sign-ups stay open in multi mode", async () => {
    const app = ctx.appForMode("multi");
    expect((await signUp(app, "one@example.com")).status).toBe(200);
    expect((await signUp(app, "two@example.com")).status).toBe(200);
  });
});

describe("session required on protected routes", () => {
  test("GET /api/me without a session is a structured 401", async () => {
    const app = ctx.appForMode("multi");
    const res = await authedGet(app, "/api/me", "");
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("unauthorized");
  });

  test("GET /api/me with a garbage cookie is a structured 401", async () => {
    const app = ctx.appForMode("multi");
    const res = await authedGet(app, "/api/me", "better-auth.session_token=garbage");
    expect(res.status).toBe(401);
  });
});

describe("sign-up policy in single mode", () => {
  test("first account is created at setup, then sign-up closes", async () => {
    const app = ctx.appForMode("single");
    const first = await signUp(app, "owner@example.com");
    expect(first.status).toBe(200);

    const second = await signUp(app, "late@example.com");
    expect(second.status).toBe(403);
    expect((second.body.error as { code?: string } | undefined)?.code).toBe("sign_up_closed");

    // (covered below: concurrent first sign-ups race the same gate)
    // The owner can still sign in; only new sign-ups are closed.
    const again = await signIn(app, "owner@example.com");
    expect(again.status).toBe(200);
    const me = await authedGet(app, "/api/me", again.cookie);
    expect(me.status).toBe(200);
  });
});

describe("single-mode sign-up race", () => {
  test("two concurrent first sign-ups: exactly one wins", async () => {
    const app = ctx.appForMode("single");
    const [one, two] = await Promise.all([
      signUp(app, "race-one@example.com"),
      signUp(app, "race-two@example.com"),
    ]);
    const statuses = [one.status, two.status].sort((a, b) => a - b);
    expect(statuses[0]).toBe(200);
    // The loser either re-counts after the winner commits (403
    // closed) or fails the try-lock immediately (503 busy):
    // both are correct, and a retry after the winner commits is
    // deterministically closed.
    expect([403, 503]).toContain(statuses[1] ?? -1);
    const retry = await signUp(app, "race-late@example.com");
    expect(retry.status).toBe(403);
    expect((retry.body.error as { code?: string } | undefined)?.code).toBe("sign_up_closed");
  });
});

describe("health", () => {
  test("GET /health pings the database and reports the schema version", async () => {
    const app = ctx.appForMode("multi");
    const res = await authedGet(app, "/health", "");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      db: string;
      schemaVersion: string;
      migrationsApplied: number;
    };
    expect(body.status).toBe("ok");
    expect(body.db).toBe("ok");
    expect(typeof body.schemaVersion).toBe("string");
    expect(body.schemaVersion.length).toBeGreaterThan(0);
    expect(body.migrationsApplied).toBeGreaterThanOrEqual(1);
  });
});
