export type Mode = "single" | "multi";

export interface ServerConfig {
  port: number;
  mode: Mode;
  databaseUrl: string;
  authSecret: string;
}

type Env = Record<string, string | undefined>;

/**
 * Config by env name only: DATABASE_URL, BETTER_AUTH_SECRET, PORT
 * (default 3000), MODE single|multi (default single, the closed
 * sign-up policy). Missing secrets fail loudly, naming the variable;
 * values are never printed.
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

  return {
    port,
    mode: modeRaw,
    databaseUrl: env.DATABASE_URL as string,
    authSecret: env.BETTER_AUTH_SECRET as string,
  };
}
