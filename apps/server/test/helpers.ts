import { migrate } from "drizzle-orm/postgres-js/migrator";
import { sql } from "drizzle-orm";
import { join } from "node:path";
import { createApp } from "../src/app.ts";
import { createAuth } from "../src/auth.ts";
import {
  DEFAULT_AI_DAILY_LIMIT,
  DEFAULT_AI_TIMEOUT_MS,
  DEFAULT_TRUSTED_ORIGINS,
  type AIConfig,
  type Mode,
} from "../src/config.ts";
import type { FetchLike } from "../src/ai.ts";
import { createDb, type Db } from "../src/db/client.ts";

/**
 * Tests run against a dedicated test database (kirifina_test in the
 * Docker Postgres). DATABASE_URL overrides the default local test URL
 * (the Compose dev defaults); BETTER_AUTH_SECRET likewise. These
 * fallbacks are local-test only and are never used by src/index.ts,
 * which fails loudly without the real environment variables.
 */
export const TEST_DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgres://kirifina:kirifina@127.0.0.1:5432/kirifina_test";
const TEST_SECRET =
  process.env.BETTER_AUTH_SECRET ?? "kirifina-local-test-secret-do-not-use-in-production";

export interface AppWithAiOptions {
  ai?: Partial<AIConfig>;
  aiFetch?: FetchLike;
  catalogueExerciseIds?: ReadonlySet<string>;
  log?: (line: string) => void;
}

export interface TestContext {
  db: Db;
  close: () => Promise<void>;
  appForMode: (mode: Mode) => ReturnType<typeof createApp>;
  appWithAi: (options?: AppWithAiOptions) => ReturnType<typeof createApp>;
}

let migratedFor: Promise<void> | null = null;

export async function truncateAll(db: Db): Promise<void> {
  await db.execute(
    sql.raw(
      'truncate table "ai_daily_usage", "ai_consents", "workout_sets", "routine_exercises", "photos", "journal_entries", "body_records", "custom_exercises", "routine_days", "workouts", "routines", "places", "profiles", "verification", "session", "account", "user" cascade',
    ),
  );
}

export function createTestContext(
  options: { trustedOrigins?: string[] } = {},
): TestContext {
  const { db, close } = createDb(TEST_DATABASE_URL);
  const config = {
    port: 3000,
    mode: "multi" as Mode,
    databaseUrl: TEST_DATABASE_URL,
    authSecret: TEST_SECRET,
    trustedOrigins: options.trustedOrigins ?? [...DEFAULT_TRUSTED_ORIGINS],
    devCrossSiteCookies: true,
    ai: {
      timeoutMs: DEFAULT_AI_TIMEOUT_MS,
      dailyLimit: DEFAULT_AI_DAILY_LIMIT,
      disabled: false,
    } satisfies AIConfig,
  };
  const auth = createAuth(db, config);
  migratedFor ??= migrate(db, {
    migrationsFolder: join(import.meta.dir, "../drizzle"),
  }).then(() => undefined);
  return {
    db,
    close,
    appForMode: (mode) =>
      createApp({ config: { ...config, mode }, db, auth, log: () => {} }),
    appWithAi: (options: AppWithAiOptions = {}) =>
      createApp({
        config: {
          ...config,
          ai: { ...config.ai, ...(options.ai ?? {}) },
        },
        db,
        auth,
        log: options.log ?? (() => {}),
        ...(options.aiFetch !== undefined ? { aiFetch: options.aiFetch } : {}),
        ...(options.catalogueExerciseIds !== undefined
          ? { catalogueExerciseIds: options.catalogueExerciseIds }
          : {}),
      }),
  };
}

export async function ready(ctx: TestContext): Promise<void> {
  await migratedFor;
  await truncateAll(ctx.db);
}

export interface SignUpResult {
  status: number;
  body: Record<string, unknown>;
  cookie: string;
  userId: string;
}

function cookieFrom(res: Response): string {
  const setCookies =
    typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  return setCookies.map((c) => c.split(";")[0]).join("; ");
}

export async function signUp(
  app: ReturnType<typeof createApp>,
  email: string,
  password = "correct-horse-battery-staple",
  name = "Test User",
): Promise<SignUpResult> {
  const res = await app.fetch(
    new Request("http://localhost/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password, name }),
    }),
  );
  const body = (await res.clone().json().catch(() => ({}))) as Record<string, unknown>;
  const user = body.user as { id?: string } | undefined;
  return { status: res.status, body, cookie: cookieFrom(res), userId: user?.id ?? "" };
}

export async function signIn(
  app: ReturnType<typeof createApp>,
  email: string,
  password = "correct-horse-battery-staple",
): Promise<SignUpResult> {
  const res = await app.fetch(
    new Request("http://localhost/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    }),
  );
  const body = (await res.clone().json().catch(() => ({}))) as Record<string, unknown>;
  const user = body.user as { id?: string } | undefined;
  return { status: res.status, body, cookie: cookieFrom(res), userId: user?.id ?? "" };
}

export function authedGet(app: ReturnType<typeof createApp>, path: string, cookie: string) {
  return app.fetch(
    new Request("http://localhost" + path, {
      headers: cookie ? { cookie } : {},
    }),
  );
}
export function authedFetch(
  app: ReturnType<typeof createApp>,
  method: string,
  path: string,
  cookie: string,
  body?: unknown,
) {
  return app.fetch(
    new Request("http://localhost" + path, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }),
  );
}