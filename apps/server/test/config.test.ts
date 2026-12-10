import { describe, expect, test } from "bun:test";
import { loadConfig } from "../src/config.ts";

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
    });
    expect(cfg.port).toBe(3000);
    expect(cfg.mode).toBe("single");
  });

  test("parses PORT and MODE=multi", () => {
    const cfg = loadConfig({
      DATABASE_URL: "postgres://x/y",
      BETTER_AUTH_SECRET: "s3cr3t-value",
      PORT: "4123",
      MODE: "multi",
    });
    expect(cfg.port).toBe(4123);
    expect(cfg.mode).toBe("multi");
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
