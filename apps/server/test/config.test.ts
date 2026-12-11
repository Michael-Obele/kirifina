import { describe, expect, test } from "bun:test";
import {
  DEFAULT_AI_DAILY_LIMIT,
  DEFAULT_AI_TIMEOUT_MS,
  DEFAULT_TRUSTED_ORIGINS,
  loadConfig,
  parseAiConfig,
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

  test("dev cross-site cookies are on only in development/test, never production", () => {
    const base = {
      DATABASE_URL: "postgres://x/y",
      BETTER_AUTH_SECRET: "s3cr3t-value",
    };
    expect(loadConfig({ ...base, NODE_ENV: "development" }).devCrossSiteCookies).toBe(true);
    expect(loadConfig({ ...base, NODE_ENV: "test" }).devCrossSiteCookies).toBe(true);
    expect(
      loadConfig({ ...base, NODE_ENV: "production", TRUSTED_ORIGINS: "https://app.example.com" })
        .devCrossSiteCookies,
    ).toBe(false);
    expect(
      loadConfig({ ...base, NODE_ENV: "staging", TRUSTED_ORIGINS: "https://app.example.com" })
        .devCrossSiteCookies,
    ).toBe(false);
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

  test("AI provider is off by default with documented defaults", () => {
    const ai = parseAiConfig({});
    expect(ai.baseUrl).toBeUndefined();
    expect(ai.apiKey).toBeUndefined();
    expect(ai.model).toBeUndefined();
    expect(ai.timeoutMs).toBe(DEFAULT_AI_TIMEOUT_MS);
    expect(ai.dailyLimit).toBe(DEFAULT_AI_DAILY_LIMIT);
    expect(ai.disabled).toBe(false);
    const cfg = loadConfig({
      DATABASE_URL: "postgres://x/y",
      BETTER_AUTH_SECRET: "s3cr3t-value",
      NODE_ENV: "test",
    });
    expect(cfg.ai.disabled).toBe(false);
  });

  test("parses AI provider env names and trims the base URL trail", () => {
    const ai = parseAiConfig({
      AI_BASE_URL: "https://provider.example/v1///",
      AI_API_KEY: "sentinel-key-value",
      AI_MODEL: "sentinel-model-value",
      AI_TIMEOUT_MS: "4500",
      AI_DAILY_LIMIT: "3",
      AI_DISABLED: "true",
    });
    expect(ai.baseUrl).toBe("https://provider.example/v1");
    expect(ai.apiKey).toBe("sentinel-key-value");
    expect(ai.model).toBe("sentinel-model-value");
    expect(ai.timeoutMs).toBe(4500);
    expect(ai.dailyLimit).toBe(3);
    expect(ai.disabled).toBe(true);
    expect(parseAiConfig({ AI_DISABLED: "1" }).disabled).toBe(true);
    expect(parseAiConfig({ AI_DISABLED: "false" }).disabled).toBe(false);
  });

  test("rejects invalid AI env values by name only, without printing them", () => {
    const secretBase = "not-a-url-with-secret";
    let message = "";
    try {
      parseAiConfig({ AI_BASE_URL: secretBase });
    } catch (err) {
      message = err instanceof Error ? err.message : "";
    }
    expect(message).toContain("AI_BASE_URL");
    expect(message).not.toContain(secretBase);
    expect(() => parseAiConfig({ AI_BASE_URL: "https://user:pw@example.com/v1" })).toThrow(
      "AI_BASE_URL",
    );
    expect(() => parseAiConfig({ AI_DISABLED: "maybe" })).toThrow("AI_DISABLED");
    expect(() => parseAiConfig({ AI_TIMEOUT_MS: "10" })).toThrow("AI_TIMEOUT_MS");
    expect(() => parseAiConfig({ AI_TIMEOUT_MS: "soon" })).toThrow("AI_TIMEOUT_MS");
    expect(() => parseAiConfig({ AI_DAILY_LIMIT: "-1" })).toThrow("AI_DAILY_LIMIT");
    expect(() => parseAiConfig({ AI_DAILY_LIMIT: "1.5" })).toThrow("AI_DAILY_LIMIT");
  });

  test("AI_BASE_URL requires https except for loopback hosts", () => {
    expect(() => parseAiConfig({ AI_BASE_URL: "http://provider.example/v1" })).toThrow(
      "AI_BASE_URL must use https",
    );
    expect(parseAiConfig({ AI_BASE_URL: "http://localhost:11434/v1" }).baseUrl).toBe(
      "http://localhost:11434/v1",
    );
    expect(parseAiConfig({ AI_BASE_URL: "http://127.0.0.1:11434/v1" }).baseUrl).toBe(
      "http://127.0.0.1:11434/v1",
    );
    expect(parseAiConfig({ AI_BASE_URL: "http://[::1]:11434/v1" }).baseUrl).toBe(
      "http://[::1]:11434/v1",
    );
  });

  test("AI_TIMEOUT_MS is capped below the 45s client draft deadline", () => {
    expect(parseAiConfig({ AI_TIMEOUT_MS: "40000" }).timeoutMs).toBe(40000);
    expect(() => parseAiConfig({ AI_TIMEOUT_MS: "120000" })).toThrow("AI_TIMEOUT_MS");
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
