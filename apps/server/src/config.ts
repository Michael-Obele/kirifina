export type Mode = "single" | "multi";

/**
 * Optional AI draft provider (D13), configured by env name only.
 * baseUrl/model/key come from AI_BASE_URL / AI_MODEL / AI_API_KEY;
 * no model name or price is ever hardcoded. Without baseUrl and
 * model the draft route answers ai_not_configured and every other
 * feature is unaffected. dailyLimit is the per-account daily request
 * cap; disabled is the global kill switch (AI_DISABLED).
 */
export interface AIConfig {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  timeoutMs: number;
  dailyLimit: number;
  disabled: boolean;
}

export const DEFAULT_AI_TIMEOUT_MS = 30000;
export const DEFAULT_AI_DAILY_LIMIT = 10;

export interface ServerConfig {
  port: number;
  mode: Mode;
  databaseUrl: string;
  authSecret: string;
  ai: AIConfig;
  /** Cross-origin allowlist (TRUSTED_ORIGINS); also Better Auth trustedOrigins. */
  trustedOrigins: string[];
  /** Public server origin from BETTER_AUTH_URL, when set; always trusted by auth. */
  baseUrl?: string;
  /** Development/test only: session cookies get SameSite=None; Secure so
   * the Capacitor WebView (https://localhost origin) can store and send
   * them to a loopback HTTP server. Always false in production, where
   * the default SameSite=Lax cookies apply. */
  devCrossSiteCookies: boolean;
}

type Env = Record<string, string | undefined>;

/**
 * Dev and shell origins trusted when TRUSTED_ORIGINS is unset:
 * http://localhost:5173 (the web dev server), https://localhost and
 * capacitor://localhost (the Capacitor shell), and http://localhost
 * (the Tauri/loopback shell). Setting TRUSTED_ORIGINS replaces this
 * list whole; it never widens it.
 */
export const DEFAULT_TRUSTED_ORIGINS: readonly string[] = [
  "http://localhost:5173",
  "https://localhost",
  "capacitor://localhost",
  "http://localhost",
];

/**
 * Normalize a candidate origin to its serialized form (scheme://host
 * with the default port dropped), or null when it is not an origin:
 * a path, query, fragment, or userinfo disqualifies it. Custom
 * schemes such as capacitor:// report a "null" URL origin, so those
 * are reconstructed from protocol and host.
 */
export function normalizeOrigin(raw: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    (parsed.pathname !== "" && parsed.pathname !== "/") ||
    parsed.host === ""
  ) {
    return null;
  }
  if (parsed.origin !== "null") return parsed.origin;
  return parsed.protocol + "//" + parsed.host;
}

/**
 * Parse TRUSTED_ORIGINS (comma-separated). Unset or blank means the
 * dev/shell defaults, but only when NODE_ENV is explicitly
 * "development" or "test": every other value (including unset)
 * fails closed and requires an explicit allowlist. "*" is rejected because cross-origin credential
 * mode must never allow every origin. Error messages name the
 * variable only; submitted values are never printed.
 */
export function parseTrustedOrigins(
  raw: string | undefined,
  env: Env = {},
): string[] {
  // Fail closed: the dev/shell defaults apply only when NODE_ENV is
  // explicitly an allowed dev/test value. Unset, blank, production,
  // or any other value requires an explicit TRUSTED_ORIGINS.
  const nodeEnv = env.NODE_ENV?.trim().toLowerCase() ?? "";
  const production = nodeEnv !== "development" && nodeEnv !== "test";
  if (raw === undefined || raw.trim() === "") {
    if (production) {
      throw new Error(
        "TRUSTED_ORIGINS must be set explicitly in production (no default origins are trusted)",
      );
    }
    return [...DEFAULT_TRUSTED_ORIGINS];
  }
  const parts = raw
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length === 0) {
    if (production) {
      throw new Error(
        "TRUSTED_ORIGINS must be set explicitly in production (no default origins are trusted)",
      );
    }
    return [...DEFAULT_TRUSTED_ORIGINS];
  }
  const origins: string[] = [];
  for (const part of parts) {
    if (part === "*") {
      throw new Error('TRUSTED_ORIGINS must not contain "*" (credentialed origins are listed explicitly)');
    }
    const normalized = normalizeOrigin(part);
    if (normalized === null) {
      throw new Error("TRUSTED_ORIGINS entries must be origins (scheme://host[:port])");
    }
    if (!origins.includes(normalized)) origins.push(normalized);
  }
  return origins;
}

function parseAiDisabled(raw: string | undefined): boolean {
  const value = raw?.trim().toLowerCase();
  if (value === undefined || value === "" || value === "false" || value === "0") {
    return false;
  }
  if (value === "true" || value === "1") return true;
  throw new Error("AI_DISABLED must be true or false");
}

function parseAiInt(
  raw: string | undefined,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const trimmed = raw?.trim();
  if (!trimmed) return fallback;
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(name + " must be an integer between " + min + " and " + max);
  }
  return value;
}

/**
 * Loopback hosts that may use plain http (local providers only):
 * localhost and subdomains, 127.0.0.0/8, and ::1. Every other
 * AI_BASE_URL host must be https, because API keys and prompts
 * travel with the provider request and must never go cleartext.
 */
export function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "::1") return true;
  const parts = host.split(".");
  return (
    parts.length === 4 &&
    parts[0] === "127" &&
    parts.every((p) => /^\d+$/.test(p) && Number(p) <= 255)
  );
}

/**
 * Provider config by env name only (AI_BASE_URL, AI_API_KEY,
 * AI_MODEL, AI_TIMEOUT_MS, AI_DAILY_LIMIT, AI_DISABLED). Values are
 * never printed; errors name the variable only. AI_BASE_URL is the
 * provider base the server POSTs chat completions to; a trailing
 * slash is dropped so the path join is stable. AI_TIMEOUT_MS is
 * capped below the web client's 45s draft deadline, so a slow
 * valid provider answer is never aborted client-side after quota
 * has already been spent on it.
 */
export function parseAiConfig(env: Env = {}): AIConfig {
  const baseUrlRaw = env.AI_BASE_URL?.trim();
  let baseUrl: string | undefined;
  if (baseUrlRaw) {
    let parsed: URL;
    try {
      parsed = new URL(baseUrlRaw);
    } catch {
      throw new Error("AI_BASE_URL must be a valid http(s) URL");
    }
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.search !== "" ||
      parsed.hash !== ""
    ) {
      throw new Error("AI_BASE_URL must be a valid http(s) URL");
    }
    if (
      parsed.protocol === "http:" &&
      !isLoopbackHostname(parsed.hostname)
    ) {
      throw new Error(
        "AI_BASE_URL must use https:// (plain http:// is allowed only for loopback hosts)",
      );
    }
    baseUrl = baseUrlRaw.replace(/\/+$/, "");
  }
  const apiKey = env.AI_API_KEY?.trim() || undefined;
  const model = env.AI_MODEL?.trim() || undefined;
  return {
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    ...(apiKey !== undefined ? { apiKey } : {}),
    ...(model !== undefined ? { model } : {}),
    timeoutMs: parseAiInt(
      env.AI_TIMEOUT_MS,
      "AI_TIMEOUT_MS",
      DEFAULT_AI_TIMEOUT_MS,
      100,
      40000,
    ),
    dailyLimit: parseAiInt(
      env.AI_DAILY_LIMIT,
      "AI_DAILY_LIMIT",
      DEFAULT_AI_DAILY_LIMIT,
      0,
      10000,
    ),
    disabled: parseAiDisabled(env.AI_DISABLED),
  };
}

/**
 * Config by env name only: DATABASE_URL, BETTER_AUTH_SECRET, PORT
 * (default 3000), MODE single|multi (default single, the closed
 * sign-up policy), TRUSTED_ORIGINS (comma-separated cross-origin
 * allowlist, defaulting to DEFAULT_TRUSTED_ORIGINS), and
 * BETTER_AUTH_URL (the public server origin, optional), and the
 * optional AI provider names parsed by parseAiConfig. Missing
 * secrets fail loudly, naming the variable; values are never printed.
 */
export function loadConfig(env: Env = Bun.env): ServerConfig {
  const missing: string[] = [];
  if (!env.DATABASE_URL?.trim()) missing.push("DATABASE_URL");
  if (!env.BETTER_AUTH_SECRET?.trim()) missing.push("BETTER_AUTH_SECRET");
  if (missing.length > 0) {
    throw new Error("Missing required environment variables: " + missing.join(", "));
  }

  const portRaw = env.PORT?.trim();
  let port = 3000;
  if (portRaw) {
    port = Number(portRaw);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error("PORT must be an integer between 1 and 65535");
    }
  }

  const modeRaw = env.MODE?.trim() || "single";
  if (modeRaw !== "single" && modeRaw !== "multi") {
    throw new Error("MODE must be single or multi");
  }

  const baseUrlRaw = env.BETTER_AUTH_URL?.trim();
  let baseUrl: string | undefined;
  if (baseUrlRaw) {
    let parsed: URL;
    try {
      parsed = new URL(baseUrlRaw);
    } catch {
      throw new Error("BETTER_AUTH_URL must be a valid http(s) URL");
    }
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.username !== "" ||
      parsed.password !== ""
    ) {
      throw new Error("BETTER_AUTH_URL must be a valid http(s) URL");
    }
    baseUrl = parsed.origin;
  }

  return {
    port,
    mode: modeRaw,
    databaseUrl: env.DATABASE_URL as string,
    authSecret: env.BETTER_AUTH_SECRET as string,
    trustedOrigins: parseTrustedOrigins(env.TRUSTED_ORIGINS, env),
    baseUrl,
    devCrossSiteCookies:
      env.NODE_ENV?.trim().toLowerCase() === "development" ||
      env.NODE_ENV?.trim().toLowerCase() === "test",
    ai: parseAiConfig(env),
  };
}
