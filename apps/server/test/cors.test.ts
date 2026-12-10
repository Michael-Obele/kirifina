import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { createTestContext, ready } from "./helpers.ts";

const ALLOWED_ORIGIN = "https://app.example.com";
const DISALLOWED_ORIGIN = "https://evil.example";

const ctx = createTestContext({
  trustedOrigins: [
    ALLOWED_ORIGIN,
    "capacitor://localhost",
    "https://localhost",
    "http://localhost:5173",
  ],
});
afterAll(async () => {
  await ctx.close();
});
beforeEach(async () => {
  await ready(ctx);
});

function preflight(
  app: ReturnType<typeof ctx.appForMode>,
  path: string,
  origin: string,
  init: { method?: string; headers?: string } = {},
) {
  return app.fetch(
    new Request("http://localhost" + path, {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": init.method ?? "POST",
        ...(init.headers !== undefined
          ? { "access-control-request-headers": init.headers }
          : {}),
      },
    }),
  );
}

function signUpWithOrigin(
  app: ReturnType<typeof ctx.appForMode>,
  origin: string | null,
  email: string,
) {
  return app.fetch(
    new Request("http://localhost/api/auth/sign-up/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(origin !== null ? { origin } : {}),
      },
      body: JSON.stringify({ email, password: "correct-horse-battery-staple", name: "Cors User" }),
    }),
  );
}

describe("CORS preflight", () => {
  test("allowed origin gets a 204 with credentials, methods, echoed headers, and Vary", async () => {
    const app = ctx.appForMode("multi");
    const res = await preflight(app, "/api/sync/push", ALLOWED_ORIGIN, {
      method: "POST",
      headers: "content-type",
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
    expect(res.headers.get("access-control-allow-methods")).toContain("GET");
    expect(res.headers.get("access-control-allow-methods")).toContain("POST");
    expect(res.headers.get("access-control-allow-methods")).toContain("DELETE");
    expect(res.headers.get("access-control-allow-methods")).toContain("OPTIONS");
    expect(res.headers.get("access-control-allow-headers")).toContain("content-type");
    expect(res.headers.get("vary")).toContain("Origin");
    expect(await res.text()).toBe("");
  });

  test("disallowed origin gets a structured 403 and no CORS headers", async () => {
    const app = ctx.appForMode("multi");
    const res = await preflight(app, "/api/sync/push", DISALLOWED_ORIGIN, {
      method: "POST",
      headers: "content-type",
    });
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    expect(res.headers.get("access-control-allow-methods")).toBeNull();
    expect(res.headers.get("access-control-allow-headers")).toBeNull();
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("cors_forbidden");
    expect(typeof body.error.message).toBe("string");
  });

  test("a requested method outside the allowlist is rejected whole", async () => {
    const app = ctx.appForMode("multi");
    const res = await preflight(app, "/api/me", ALLOWED_ORIGIN, { method: "PUT" });
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("requested headers are echoed only when allowed", async () => {
    const app = ctx.appForMode("multi");
    const res = await preflight(app, "/api/sync/push", ALLOWED_ORIGIN, {
      method: "POST",
      headers: "content-type, x-not-allowed",
    });
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-headers")).toBeNull();
  });
});

describe("CORS on actual requests", () => {
  test("allowed origin gets exact-origin and credentials headers on /health", async () => {
    const app = ctx.appForMode("multi");
    const res = await app.fetch(
      new Request("http://localhost/health", { headers: { origin: ALLOWED_ORIGIN } }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
    expect(res.headers.get("vary")).toContain("Origin");
  });

  test("disallowed origin gets no CORS headers on actual requests", async () => {
    const app = ctx.appForMode("multi");
    const res = await app.fetch(
      new Request("http://localhost/health", { headers: { origin: DISALLOWED_ORIGIN } }),
    );
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
  });

  test("requests without an Origin header are unchanged (no CORS headers)", async () => {
    const app = ctx.appForMode("multi");
    const res = await app.fetch(new Request("http://localhost/health"));
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });
});


describe("origin check on cookie-authenticated non-safe routes", () => {
  test("sync push from a disallowed origin is rejected before the body is parsed", async () => {
    const app = ctx.appForMode("multi");
    const up = await signUpWithOrigin(app, ALLOWED_ORIGIN, "origin-push@example.com");
    expect(up.status).toBe(200);
    const setCookies =
      typeof up.headers.getSetCookie === "function" ? up.headers.getSetCookie() : [];
    const cookie = setCookies.map((c: string) => c.split(";")[0]).join("; ");

    const evil = await app.fetch(
      new Request("http://localhost/api/sync/push", {
        method: "POST",
        headers: { cookie, origin: DISALLOWED_ORIGIN, "content-type": "text/plain" },
        body: JSON.stringify({ records: [] }),
      }),
    );
    expect(evil.status).toBe(403);
    expect(((await evil.json()) as { error: { code: string } }).error.code).toBe("invalid_origin");

    const plain = await app.fetch(
      new Request("http://localhost/api/sync/push", {
        method: "POST",
        headers: { cookie, origin: ALLOWED_ORIGIN, "content-type": "text/plain" },
        body: JSON.stringify({ records: [] }),
      }),
    );
    expect(plain.status).toBe(415);
  });
});

describe("Better Auth trusted origins over CORS", () => {
  test("sign-up from an allowed origin succeeds with CORS headers and a session cookie", async () => {
    const app = ctx.appForMode("multi");
    const res = await signUpWithOrigin(app, ALLOWED_ORIGIN, "allowed@example.com");
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe(ALLOWED_ORIGIN);
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
    const setCookies =
      typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    expect(setCookies.join("; ")).toContain("session_token");
  });

  test("sign-up from the Capacitor and web shell origins succeeds", async () => {
    const app = ctx.appForMode("multi");
    const cap = await signUpWithOrigin(app, "capacitor://localhost", "cap@example.com");
    expect(cap.status).toBe(200);
    expect(cap.headers.get("access-control-allow-origin")).toBe("capacitor://localhost");

    const web = await signUpWithOrigin(app, "https://localhost", "web-shell@example.com");
    expect(web.status).toBe(200);
    expect(web.headers.get("access-control-allow-origin")).toBe("https://localhost");
  });

  test("sign-up from a disallowed origin is rejected and creates no account", async () => {
    const app = ctx.appForMode("multi");
    const res = await signUpWithOrigin(app, DISALLOWED_ORIGIN, "evil@example.com");
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("invalid_origin");

    // No account was created: retrying from an allowed origin with the
    // same email is a fresh sign-up, not a duplicate-email rejection.
    const retry = await signUpWithOrigin(app, ALLOWED_ORIGIN, "evil@example.com");
    expect(retry.status).toBe(200);
  });

  test("sign-up without an Origin header still works (non-browser clients)", async () => {
    const app = ctx.appForMode("multi");
    const res = await signUpWithOrigin(app, null, "plain@example.com");
    expect(res.status).toBe(200);
  });
});
