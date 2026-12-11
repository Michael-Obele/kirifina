import { APIError, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import type { ServerConfig } from "./config.ts";
import type { Db } from "./db/client.ts";
import { schema } from "./db/schema.ts";

/**
 * Better Auth: email + password only (D10). Mounted at /api/auth/* by
 * app.ts. The single/multi sign-up policy is enforced in app.ts before
 * delegating (single mode closes sign-up once an account exists).
 *
 * Password reset is named in architecture.md, but no mailer is
 * configured, so sendResetPassword fails honestly with a 503
 * instead of silently pretending an email was sent. The reset URL
 * and token are never logged. Wire a real delivery channel before
 * relying on resets.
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
    // Dev/test only (config.devCrossSiteCookies): the Capacitor WebView
    // runs on https://localhost and will not store or send the default
    // SameSite=Lax session cookie on fetches to a loopback HTTP server,
    // so local Android sync drills need SameSite=None; Secure here.
    // Production keeps the Better Auth defaults unchanged.
    ...(config.devCrossSiteCookies
      ? {
          advanced: {
            defaultCookieAttributes: { sameSite: "none", secure: true },
          },
        }
      : {}),
    secret: config.authSecret,
    trustedOrigins,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema,
    }),
    emailAndPassword: {
      enabled: true,
      sendResetPassword: async () => {
        throw new APIError("SERVICE_UNAVAILABLE", {
          message:
            "Password reset email is not configured on this server. Ask the server owner to reset your password.",
        });
      },
      revokeSessionsOnPasswordReset: true,
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
