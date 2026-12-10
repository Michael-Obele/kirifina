import { describe, expect, test } from "bun:test";
import {
  DEFAULT_TRUSTED_ORIGINS,
  loadConfig,
  parseTrustedOrigins,
} from "../src/config.ts";

describe("loadConfig", () => {
  test("fails loudly naming missing variables, without values", () => {
    expect(() => loadConfig({})).toThrow("DATABASE_URL");
    expect(() => loadConfig({})).toThrow("BETTER_AUTH_SECRET");
    expect(() => loadConfig({ DATABASE_URL: "postgres://x/y" })).toThrow(
      "BETTER_AUTH_SECRET",
    );
  });

  test("defaults PORT 3000 and MODE single", () => {
    const cfg = loadConfig({
      DATABASE_URL: "postgres://x/y",
      BETTER_AUTH_SECRET: "s3cr3t-value",
      NODE_ENV: "test",
    });
    expect(cfg.port).toBe(3000);
    expect(cfg.mode).toBe("single");
  });

  test("parses PORT and MODE=multi", () => {
    const cfg = loadConfig({
      DATABASE_URL: "postgres://x/y",
      BETTER_AUTH_SECRET: "s3cr3t-value",
      NODE_ENV: "test",
      PORT: "4123",
      MODE: "multi",
    });
    expect(cfg.port).toBe(4123);
    expect(cfg.mode).toBe("multi");
  });

  test("defaults trusted origins to the dev and shell origins when TRUSTED_ORIGINS is unset", () => {
    const cfg = loadConfig({
      DATABASE_URL: "postgres://x/y",
      BETTER_AUTH_SECRET: "s3cr3t-value",
      NODE_ENV: "development",
    });
    expect(cfg.trustedOrigins).toEqual([...DEFAULT_TRUSTED_ORIGINS]);
    expect(cfg.trustedOrigins).toContain("https://localhost");
    expect(cfg.trustedOrigins).toContain("capacitor://localhost");
    expect(cfg.trustedOrigins).toContain("http://localhost");
    expect(cfg.trustedOrigins).toContain("http://localhost:5173");
    expect(cfg.baseUrl).toBeUndefined();
  });

  test("fails closed unless NODE_ENV is explicitly development or test", () => {
    const base = {
      DATABASE_URL: "postgres://x/y",
      BETTER_AUTH_SECRET: "s3cr3t-value",
    };
    for (const env of [{}, { NODE_ENV: "" }, { NODE_ENV: "staging" }, { NODE_ENV: "Production" }]) {
      expect(() => loadConfig({ ...base, ...env })).toThrow("TRUSTED_ORIGINS");
    }
    expect(parseTrustedOrigins(undefined, { NODE_ENV: "development" })).toEqual([
      ...DEFAULT_TRUSTED_ORIGINS,
    ]);
    expect(parseTrustedOrigins(undefined, { NODE_ENV: "test" })).toEqual([
      ...DEFAULT_TRUSTED_ORIGINS,
    ]);
    // An explicit allowlist is accepted in any environment.
    expect(parseTrustedOrigins("https://app.example.com", { NODE_ENV: "staging" })).toEqual([
      "https://app.example.com",
    ]);
  });

  test("requires an explicit TRUSTED_ORIGINS in production", () => {
    expect(() =>
      loadConfig({
        DATABASE_URL: "postgres://x/y",
        BETTER_AUTH_SECRET: "s3cr3t-value",
        NODE_ENV: "production",
      }),
    ).toThrow("TRUSTED_ORIGINS");
    expect(() => parseTrustedOrigins(undefined, { NODE_ENV: "production" })).toThrow(
      "TRUSTED_ORIGINS",
    );
    const cfg = loadConfig({
      DATABASE_URL: "postgres://x/y",
      BETTER_AUTH_SECRET: "s3cr3t-value",
      NODE_ENV: "production",
      TRUSTED_ORIGINS: "https://app.example.com",
    });
    expect(cfg.trustedOrigins).toEqual(["https://app.example.com"]);
  });

  test("TRUSTED_ORIGINS replaces the defaults and is trimmed and deduplicated", () => {
    const cfg = loadConfig({
      DATABASE_URL: "postgres://x/y",
      BETTER_AUTH_SECRET: "s3cr3t-value",
      TRUSTED_ORIGINS: " https://app.example.com , capacitor://localhost, https://app.example.com/ ",
    });
    expect(cfg.trustedOrigins).toEqual([
      "https://app.example.com",
      "capacitor://localhost",
    ]);
  });

  test("rejects a wildcard TRUSTED_ORIGINS entry (credentials are never wildcarded)", () => {
    expect(() =>
      loadConfig({
        DATABASE_URL: "postgres://x/y",
        BETTER_AUTH_SECRET: "s3cr3t-value",
        TRUSTED_ORIGINS: "*",
      }),
    ).toThrow("TRUSTED_ORIGINS");
  });

  test("rejects malformed TRUSTED_ORIGINS entries without printing the value", () => {
    const bad = "not-an-origin-with-secret-path";
    let message = "";
    try {
      parseTrustedOrigins(bad);
    } catch (err) {
      message = err instanceof Error ? err.message : "";
    }
    expect(message).toContain("TRUSTED_ORIGINS");
    expect(message).not.toContain(bad);
    expect(() => parseTrustedOrigins("https://app.example.com/path")).toThrow(
      "TRUSTED_ORIGINS",
    );
  });

  test("BETTER_AUTH_URL is normalized to its origin and validated by name only", () => {
    const cfg = loadConfig({
      DATABASE_URL: "postgres://x/y",
      BETTER_AUTH_SECRET: "s3cr3t-value",
      NODE_ENV: "development",
      BETTER_AUTH_URL: "https://api.example.com/",
    });
    expect(cfg.baseUrl).toBe("https://api.example.com");
    expect(() =>
      loadConfig({
        DATABASE_URL: "postgres://x/y",
        BETTER_AUTH_SECRET: "s3cr3t-value",
        BETTER_AUTH_URL: "not a url",
      }),
    ).toThrow("BETTER_AUTH_URL");
  });

  test("rejects invalid MODE and PORT", () => {
    const base = {
      DATABASE_URL: "postgres://x/y",
      BETTER_AUTH_SECRET: "s3cr3t-value",
    };
    expect(() => loadConfig({ ...base, MODE: "many" })).toThrow("MODE");
    expect(() => loadConfig({ ...base, PORT: "banana" })).toThrow("PORT");
    expect(() => loadConfig({ ...base, PORT: "70000" })).toThrow("PORT");
  });
});
