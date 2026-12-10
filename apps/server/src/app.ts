import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import {
  AIDraftConsentUpdateSchema,
  AIDraftPlanRequestSchema,
  PushRequestSchema,
  type AIDraftConsentUpdate,
  type AIDraftPlanRequest,
  type PushRequest,
} from "@kirifina/shared";
import type { ServerConfig } from "./config.ts";
import type { Db } from "./db/client.ts";
import type { Auth } from "./auth.ts";
import { HttpError, parseJsonBody, toErrorResponse } from "./http.ts";
import {
  addVaryOrigin,
  isOriginAllowed,
  isPreflightRequest,
  isTrustedRequestOrigin,
  preflightResponse,
  withCorsHeaders,
} from "./cors.ts";
import { SyncBusyError, syncPull, syncPush, parseSince } from "./sync.ts";
import { buildBackupZip } from "./backup-export.ts";
import { deleteAccount } from "./account.ts";
import {
  CATALOGUE_EXERCISE_IDS,
  catalogueEquipmentAllows,
  getAIConsent,
  requestAIDraft,
  reserveAIDailyQuota,
  setAIConsent,
  type FetchLike,
} from "./ai.ts";
import pkg from "../package.json" with { type: "json" };

export interface AppDeps {
  config: ServerConfig;
  db: Db;
  auth: Auth;
  /** Provider fetch for AI drafts; defaults to global fetch. Tests inject a fake. */
  aiFetch?: FetchLike;
  /** Catalogue id set for AI draft checks; defaults to the bundled catalogue. */
  catalogueExerciseIds?: ReadonlySet<string>;
  /** Receives "METHOD PATH STATUS" lines only; never payloads. */
  log?: (line: string) => void;
}

interface JournalEntry {
  tag: string;
}

function readSchemaVersion(): string | null {
  try {
    const journal = JSON.parse(
      readFileSync(join(import.meta.dir, "../drizzle/meta/_journal.json"), "utf8"),
    ) as { entries: JournalEntry[] };
    return journal.entries[journal.entries.length - 1]?.tag ?? null;
  } catch {
    return null;
  }
}

export function createApp(deps: AppDeps) {
  const log = deps.log ?? ((line: string) => console.log(line));
  const declaredSchemaVersion = readSchemaVersion();


  async function health(): Promise<Response> {
    let migrationsApplied = 0;
    try {
      await deps.db.execute(sql.raw("select 1"));
      const rows = await deps.db.execute(
        sql.raw("select count(*)::int as count from drizzle.__drizzle_migrations"),
      );
      migrationsApplied = Number(rows[0]?.count ?? 0);
    } catch {
      return Response.json(
        {
          status: "error",
          service: "kirifina-server",
          version: pkg.version,
          db: "down",
          schemaVersion: null,
          migrationsApplied: 0,
        },
        { status: 503 },
      );
    }
    const schemaVersion =
      declaredSchemaVersion !== null && migrationsApplied > 0
        ? declaredSchemaVersion
        : null;
    return Response.json({
      status: "ok",
      service: "kirifina-server",
      version: pkg.version,
      db: "ok",
      schemaVersion,
      migrationsApplied,
    });
  }

  async function requireSession(req: Request) {
    const session = await deps.auth.api.getSession({ headers: req.headers });
    if (!session?.user) {
      throw new HttpError(401, "unauthorized", "Sign-in required.");
    }
    return session.user;
  }

  async function route(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    if (path === "/health") {
      if (req.method !== "GET") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
      return health();
    }

    // Every cookie-authenticated non-safe /api/* request (auth,
    // sync push, account deletion) must come from a trusted Origin:
    // a text/plain simple request skips CORS preflight, so the
    // read-blocking CORS layer alone cannot stop it. Requests with
    // no Origin header (non-browser clients) pass, as before.
    if (
      path.startsWith("/api/") &&
      req.method !== "GET" &&
      req.method !== "HEAD" &&
      req.method !== "OPTIONS" &&
      !isTrustedRequestOrigin(req, deps.config.trustedOrigins, deps.config.baseUrl)
    ) {
      throw new HttpError(403, "invalid_origin", "Origin not allowed.");
    }

    if (path.startsWith("/api/auth/")) {
      // Auth mutations from an untrusted Origin are rejected here, in
      // every environment (Better Auth skips its own origin check under
      // NODE_ENV=test); safe methods keep Better Auth's behavior.
      if (
        req.method !== "GET" &&
        req.method !== "HEAD" &&
        req.method !== "OPTIONS" &&
        !isTrustedRequestOrigin(req, deps.config.trustedOrigins, deps.config.baseUrl)
      ) {
        throw new HttpError(403, "invalid_origin", "Origin not allowed.");
      }
      // Password reset by email is not configured: fail honestly
      // here instead of letting Better Auth create a token, run
      // sendResetPassword in the background, and answer 200 as if
      // mail had been sent (auth.ts also throws as a backstop).
      if (req.method === "POST" && path === "/api/auth/request-password-reset") {
        throw new HttpError(
          503,
          "password_reset_unavailable",
          "Password reset email is not configured on this server. Ask the server owner to reset your password.",
        );
      }
      // Single-account mode (D11): the first account is created at setup;
      // once one exists, sign-up is closed. The check and the sign-up
      // itself run under one transaction-scoped advisory lock held
      // until the sign-up commits, so two concurrent first sign-ups
      // cannot both pass the count. The lock is taken with
      // pg_try_advisory_xact_lock: contenders fail immediately with a
      // retryable 503 instead of each holding a pooled connection
      // while queued, which is what left the pool unable to serve
      // the winner's own handler queries. A retry after the winner
      // commits re-counts and is rejected as closed.
      if (
        deps.config.mode === "single" &&
        req.method === "POST" &&
        path === "/api/auth/sign-up/email"
      ) {
        return deps.db.transaction(async (tx) => {
          const lockRows = (await tx.execute(
            sql`select pg_try_advisory_xact_lock(727374, 2) as locked`,
          )) as unknown as Array<{ locked?: unknown }>;
          const locked = lockRows[0]?.locked === true || lockRows[0]?.locked === "t";
          if (!locked) {
            throw new HttpError(503, "sign_up_busy", "Sign-up is busy on this server. Try again in a moment.");
          }
          const rows = await tx.execute(
            sql.raw('select count(*)::int as count from "user"'),
          );
          if (Number(rows[0]?.count ?? 0) >= 1) {
            throw new HttpError(403, "sign_up_closed", "Sign-up is closed on this server.");
          }
          return deps.auth.handler(req);
        });
      }
      return deps.auth.handler(req);
    }

    if (path === "/api/sync/push") {
      if (req.method !== "POST") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
      const user = await requireSession(req);
      const contentType = req.headers.get("content-type") ?? "";
      if (!contentType.toLowerCase().includes("application/json")) {
        throw new HttpError(415, "unsupported_media_type", "Sync push requires application/json.");
      }
      const body = (await parseJsonBody(req, PushRequestSchema)) as PushRequest;
      let result;
      try {
        result = await syncPush(deps.db, user.id, body.records);
      } catch (cause) {
        if (cause instanceof SyncBusyError) {
          throw new HttpError(503, "sync_busy", "Sync is busy on this server. Try again shortly; nothing was lost.");
        }
        throw cause;
      }
      return Response.json(result);
    }

    if (path === "/api/sync/pull") {
      if (req.method !== "GET") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
      const user = await requireSession(req);
      const since = parseSince(url.searchParams.get("since"));
      if (since < 0) {
        throw new HttpError(400, "validation_failed", "Request failed validation.", [
          { path: "since", reason: "invalid_sequence" },
        ]);
      }
      const result = await syncPull(deps.db, user.id, since);
      return Response.json(result);
    }

    if (path === "/api/me/export") {
      if (req.method !== "GET") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
      const user = await requireSession(req);
      const exportedAt = new Date().toISOString();
      const zip = await buildBackupZip(deps.db, user.id, exportedAt);
      return new Response(zip, {
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition":
            "attachment; filename=\"kirifina-backup-" + exportedAt.slice(0, 10) + ".zip\"",
        },
      });
    }

    if (path === "/api/me") {
      if (req.method === "DELETE") {
        const user = await requireSession(req);
        await deleteAccount(deps.db, user.id, user.email ?? "");
        return Response.json({ deleted: true });
      }
      if (req.method !== "GET") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
      const user = await requireSession(req);
      return Response.json({ id: user.id, email: user.email, name: user.name });
    }

    if (path === "/api/ai/consent") {
      if (req.method === "GET") {
        const user = await requireSession(req);
        return Response.json(await getAIConsent(deps.db, user.id));
      }
      if (req.method === "POST") {
        const user = await requireSession(req);
        const contentType = req.headers.get("content-type") ?? "";
        if (!contentType.toLowerCase().includes("application/json")) {
          throw new HttpError(415, "unsupported_media_type", "AI consent requires application/json.");
        }
        const body = (await parseJsonBody(req, AIDraftConsentUpdateSchema)) as AIDraftConsentUpdate;
        return Response.json(await setAIConsent(deps.db, user.id, body.consented));
      }
      throw new HttpError(405, "method_not_allowed", "Method not allowed.");
    }

    if (path === "/api/ai/draft-plan") {
      if (req.method !== "POST") throw new HttpError(405, "method_not_allowed", "Method not allowed.");
      const user = await requireSession(req);
      const contentType = req.headers.get("content-type") ?? "";
      if (!contentType.toLowerCase().includes("application/json")) {
        throw new HttpError(415, "unsupported_media_type", "AI draft requires application/json.");
      }
      const body = (await parseJsonBody(req, AIDraftPlanRequestSchema)) as AIDraftPlanRequest;
      // Offered ids must already be catalogue ids: invented ids are
      // rejected here, before consent, quota, or any provider call.
      const catalogueIds = deps.catalogueExerciseIds ?? CATALOGUE_EXERCISE_IDS;
      if (body.exerciseIds.some((id) => !catalogueIds.has(id))) {
        throw new HttpError(400, "validation_failed", "Request body failed validation.", [
          { path: "exerciseIds", reason: "unknown_exercise_id" },
        ]);
      }
      // A non-empty equipment selection bounds the offered ids on
      // the server too, not just on the client: ids whose catalogue
      // equipment is outside the selection are rejected here,
      // before consent, quota, or any provider call. Ids only known
      // to an injected catalogue set (tests) are not in the bundled
      // map and are left to that set's membership check above.
      if (
        body.equipment.length > 0 &&
        !catalogueEquipmentAllows(body.exerciseIds, body.equipment)
      ) {
        throw new HttpError(400, "validation_failed", "Request body failed validation.", [
          { path: "exerciseIds", reason: "equipment_not_available" },
        ]);
      }
      // Server-stored consent is a precondition: no consent, no call,
      // and no quota is consumed.
      const consent = await getAIConsent(deps.db, user.id);
      if (!consent.consented) {
        throw new HttpError(
          403,
          "ai_consent_required",
          "AI drafting needs your consent first. Review what would be sent, then try again, or build the routine manually.",
        );
      }
      if (deps.config.ai.disabled) {
        throw new HttpError(
          503,
          "ai_disabled",
          "AI drafting is turned off on this server. Build the routine manually.",
        );
      }
      // Hosted mode: the operator key from config. Self-hosted mode:
      // a per-request user key (never stored, logged, or synced) wins.
      const apiKey = body.userApiKey ?? deps.config.ai.apiKey;
      if (!deps.config.ai.baseUrl || !deps.config.ai.model || !apiKey) {
        throw new HttpError(
          503,
          "ai_not_configured",
          "AI drafting is not configured on this server. Build the routine manually.",
        );
      }
      await reserveAIDailyQuota(deps.db, user.id, deps.config.ai.dailyLimit);
      const draft = await requestAIDraft({
        config: deps.config.ai,
        fetchFn: deps.aiFetch ?? ((url, init) => fetch(url, init)),
        request: body,
        apiKey,
      });
      return Response.json({ draft });
    }
    throw new HttpError(404, "not_found", "Not found.");
  }

  return {
    async fetch(req: Request): Promise<Response> {
      const path = new URL(req.url).pathname;
      const origin = req.headers.get("origin");
      let res: Response;
      if (isPreflightRequest(req)) {
        // CORS preflight is answered here, before routing and any
        // database work; the Origin value is never logged.
        res = preflightResponse(req, deps.config.trustedOrigins);
      } else {
        try {
          res = await route(req);
        } catch (err) {
          if (!(err instanceof HttpError)) {
            console.error(err instanceof Error ? err.name : "UnknownError");
          }
          res = toErrorResponse(err);
        }
        if (origin !== null) {
          if (isOriginAllowed(origin, deps.config.trustedOrigins)) {
            res = withCorsHeaders(res, origin);
          } else {
            // No CORS headers for a disallowed origin; Vary keeps
            // caches from serving an allowed response to it later.
            addVaryOrigin(res);
          }
        }
      }
      log(req.method + " " + path + " " + res.status);
      return res;
    },
  };
}
