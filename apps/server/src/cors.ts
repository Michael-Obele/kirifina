import { normalizeOrigin } from "./config.ts";
import { HttpError, toErrorResponse } from "./http.ts";

/**
 * CORS layer for the cross-origin clients (static web, Capacitor and
 * Tauri shells, plan/architecture.md D12). The app is served with
 * Bun.serve({ fetch: app.fetch }), so this layer runs on every request
 * the server receives before routing.
 *
 * Rules: the allowlist comes from TRUSTED_ORIGINS (config.ts) and
 * credentials are allowed, so the response always echoes the exact
 * request origin and never "*". Disallowed origins get no
 * Access-Control-* headers; a disallowed preflight is a structured
 * 403 (http.ts shape). Actual requests from disallowed origins pass
 * through untouched: the browser blocks the page from reading the
 * response, and Better Auth separately rejects auth mutations whose
 * Origin is not trusted (auth.ts trustedOrigins).
 */

export const CORS_ALLOW_METHODS: readonly string[] = ["GET", "POST", "DELETE", "OPTIONS"];

/** Request headers a cross-origin client may send (echoed on preflight). */
export const CORS_ALLOW_HEADERS: readonly string[] = ["content-type", "authorization"];

export function isOriginAllowed(origin: string, allowlist: readonly string[]): boolean {
  const normalized = normalizeOrigin(origin) ?? origin;
  return allowlist.includes(normalized) || allowlist.includes(origin);
}

export function isPreflightRequest(req: Request): boolean {
  return (
    req.method === "OPTIONS" &&
    req.headers.get("origin") !== null &&
    req.headers.get("access-control-request-method") !== null
  );
}

function forbidden(message: string): Response {
  const res = toErrorResponse(new HttpError(403, "cors_forbidden", message));
  addVaryOrigin(res);
  return res;
}

/** Append Origin to Vary without duplicating an existing token. */
export function addVaryOrigin(res: Response): void {
  const existing = res.headers.get("vary");
  if (!existing) {
    res.headers.set("Vary", "Origin");
    return;
  }
  const tokens = existing.split(",").map((t) => t.trim().toLowerCase());
  if (!tokens.includes("origin")) {
    res.headers.set("Vary", existing + ", Origin");
  }
}

/**
 * Answer a preflight: 204 with the allowed methods and only the
 * requested headers that are allowed, or a structured 403 naming no
 * allowed origin. A requested method or header outside the lists
 * above is rejected whole rather than silently dropped.
 */
export function preflightResponse(req: Request, allowlist: readonly string[]): Response {
  const origin = req.headers.get("origin") as string;
  if (!isOriginAllowed(origin, allowlist)) {
    return forbidden("Cross-origin requests from this origin are not allowed.");
  }

  const requestedMethod = (req.headers.get("access-control-request-method") ?? "")
    .trim()
    .toUpperCase();
  if (!CORS_ALLOW_METHODS.includes(requestedMethod)) {
    return forbidden("Cross-origin requests from this origin are not allowed.");
  }

  const requestedHeaders = (req.headers.get("access-control-request-headers") ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h.length > 0);
  const disallowedHeader = requestedHeaders.find((h) => !CORS_ALLOW_HEADERS.includes(h));
  if (disallowedHeader !== undefined) {
    return forbidden("Cross-origin requests from this origin are not allowed.");
  }

  const headers = new Headers({
    "Access-Control-Allow-Origin": normalizeOrigin(origin) ?? origin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": CORS_ALLOW_METHODS.join(", "),
    "Access-Control-Max-Age": "600",
    Vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
  });
  if (requestedHeaders.length > 0) {
    headers.set("Access-Control-Allow-Headers", requestedHeaders.join(", "));
  }
  return new Response(null, { status: 204, headers });
}

/**
 * Effective trust check for auth mutations: the Origin must be in the
 * allowlist, be the server's own public origin (BETTER_AUTH_URL), or
 * match the request URL's origin (the same-origin case Better Auth
 * derives its base URL from). Returns true when there is no Origin
 * header (non-browser clients, which Better Auth also lets through).
 *
 * This gate sits in front of the auth handler because Better Auth
 * skips its origin check entirely when NODE_ENV=test, which would
 * otherwise make rejection depend on the environment. In production
 * both layers enforce the same allowlist.
 */
export function isTrustedRequestOrigin(
  req: Request,
  allowlist: readonly string[],
  baseUrl?: string,
): boolean {
  const origin = req.headers.get("origin");
  if (origin === null) return true;
  if (isOriginAllowed(origin, allowlist)) return true;
  const normalized = normalizeOrigin(origin) ?? origin;
  if (baseUrl !== undefined && normalized === baseUrl) return true;
  try {
    const requestOrigin = new URL(req.url).origin;
    if (requestOrigin !== "null" && normalized === requestOrigin) return true;
  } catch {
    // A malformed request URL cannot claim same-origin trust.
  }
  return false;
}

/**
 * Add CORS headers for an allowed origin to an actual response.
 * Mutates the response headers in place so handler headers such as
 * Set-Cookie are preserved exactly.
 */
export function withCorsHeaders(res: Response, origin: string): Response {
  res.headers.set("Access-Control-Allow-Origin", normalizeOrigin(origin) ?? origin);
  res.headers.set("Access-Control-Allow-Credentials", "true");
  addVaryOrigin(res);
  return res;
}
