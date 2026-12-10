import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import type { ServerConfig } from "./config.ts";
import type { Db } from "./db/client.ts";
import { schema } from "./db/schema.ts";

/**
 * Better Auth: email + password only (D10). Mounted at /api/auth/* by
 * app.ts. The single/multi sign-up policy is enforced in app.ts before
 * delegating (single mode closes sign-up once an account exists).
 *
 * Password reset is named in architecture.md, so the endpoint exists,
 * but no mailer is configured in this foundation task: the stub sends
 * nothing and must never log the reset URL or token. Wire a real
 * delivery channel before relying on resets.
 */
export function createAuth(db: Db, config: ServerConfig) {
  // Same allowlist as the CORS layer (config.ts), plus the server's own
  // public origin when BETTER_AUTH_URL is set. Better Auth rejects auth
  // mutations whose Origin is not in this list, so arbitrary origins
  // stay rejected while the web and Capacitor shells are accepted.
  const trustedOrigins = [
    ...new Set([...config.trustedOrigins, ...(config.baseUrl ? [config.baseUrl] : [])]),
  ];
  return betterAuth({
    ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
    secret: config.authSecret,
    trustedOrigins,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema,
    }),
    emailAndPassword: {
      enabled: true,
      sendResetPassword: async () => {
        // Stub: no reset email is delivered; nothing is logged.
      },
      revokeSessionsOnPasswordReset: true,
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
