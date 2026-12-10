import { and, eq, sql } from "drizzle-orm";
import * as v from "valibot";
import {
  PUSH_BATCH_MAX_RECORDS,
  PushResponseSchema,
  PullResponseSchema,
  type PushAccepted,
  type PushConflict,
  type PushRejected,
  type PushResponse,
  type PullResponse,
  type SyncRecord,
} from "@kirifina/shared";
import type { Db } from "./db/client.ts";
import {
  classifyRecord,
  ENTITY_DEFS,
  ENTITY_DEF_BY_KIND,
  type EntityDef,
} from "./entities.ts";

/**
 * Sync push/pull (D9). The whole batch runs in one transaction, in
 * batch order, stamped from the shared server sequence.
 *
 * Sequencing (commit-safe order): a transaction-scoped advisory
 * lock (pg_advisory_xact_lock) is taken as the first statement of
 * every push transaction and held until commit, so push commits
 * are fully serialized. The wait is bounded by lock_timeout: a
 * push that cannot take the lock in time fails with the retryable
 * SyncBusyError instead of holding a pooled connection forever,
 * and one transaction never carries more than
 * PUSH_BATCH_MAX_RECORDS records (enforced at the shared-schema
 * boundary and again here). Sequence values from nextval therefore
 * become visible to pull in commit order: a pull can never advance
 * past a sequence whose transaction has not committed yet, so no
 * committed change is ever skipped by the cursor.
 *
 * Per record, in order:
 * - Ownership: a row owned by another account is rejected with a
 *   rejected verdict (id + reason only, never a serverRecord), and
 *   an id already used by a different entity kind is likewise
 *   rejected. Unclassifiable records are rejected the same way, so
 *   the client drops those outbox entries instead of retrying them
 *   forever. The session owner is the only owner ever written; the
 *   body carries no owner to trust.
 * - Idempotent replay: the same version with a deeply equal
 *   payload is accepted again with the stored version/sequence
 *   and no write, so a resent batch returns the same verdicts.
 * - Version/base guard (the conflict rule): an advancing write
 *   is accepted only when it is the immediate successor of the
 *   stored record (incoming.version === server.version + 1), a
 *   fast-forward from the version the client last saw. Equal-
 *   version divergence, stale versions, and advancing writes that
 *   skip versions (a late device whose base is behind the stored
 *   record) are all rejected as conflicts with the server record
 *   returned, never merged: there is no whole-record or field-
 *   level merge of divergent payloads, so a late device cannot
 *   silently overwrite another device's newer edits. createdAt is
 *   server-owned once stored: a successor carrying a divergent
 *   createdAt is stored with the stored server createdAt forced
 *   onto both the payload and the meta column. Client
 *   updatedAt never decides acceptance, so a wrong future or past
 *   clock can neither win forever nor block successors; pull
 *   order is the server sequence. A conflict resolution is
 *   written by the client as a new immediate-successor version
 *   of the server record.
 * - Tombstones follow the same successor rule: a successor
 *   tombstone deletes, a successor edit over a tombstone
 *   resurrects with the tombstone cleared (the incoming
 *   deletedAt, null, is stored). Accepted writes store the
 *   incoming record whole (no field merge).
 *
 * Divergent writes return the server-winning record as a conflict
 * for merge display; writes rejected without an owner-visible
 * server record return a rejected verdict (id + reason) instead
 * of being silently skipped.
 */

/** Retryable: another push held the sequencing lock past
 * lock_timeout. The client keeps its outbox and tries again. */
export class SyncBusyError extends Error {
  constructor() {
    super("sync busy");
    this.name = "SyncBusyError";
  }
}

/** How long one push transaction waits for the sequencing lock
 * before failing retryable (see SyncBusyError). */
export const PUSH_LOCK_TIMEOUT_MS = 5000;

function isLockTimeout(cause: unknown): boolean {
  // Walk the cause chain: drivers may wrap the Postgres error
  // (55P03 lock_not_available from lock_timeout, or 57014
  // query_canceled) one level deep.
  let current: unknown = cause;
  for (let depth = 0; depth < 5; depth += 1) {
    if (current === null || typeof current !== "object") return false;
    const code = (current as { code?: unknown }).code;
    if (code === "55P03" || code === "57014") return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return "[" + value.map(canonical).join(",") + "]";
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return (
      "{" +
      entries.map(([key, entry]) => JSON.stringify(key) + ":" + canonical(entry)).join(",") +
      "}"
    );
  }
  return JSON.stringify(value) ?? "null";
}

function meta(record: SyncRecord) {
  return {
    version: record.version,
    createdAt: new Date(record.createdAt),
    updatedAt: new Date(record.updatedAt),
    deletedAt: record.deletedAt === null ? null : new Date(record.deletedAt),
    payload: record,
  };
}

interface ExistingRow {
  ownerId: string;
  sequence: number;
  version: number;
  payload: SyncRecord;
}

function conflictFor(
  ownerId: string,
  existing: ExistingRow,
  serverRecord: SyncRecord,
): PushConflict {
  return {
    id: serverRecord.id,
    serverVersion: serverRecord.version,
    serverRecord: { ownerId, sequence: existing.sequence, record: serverRecord },
  };
}

export async function syncPush(
  db: Db,
  ownerId: string,
  records: readonly SyncRecord[],
): Promise<PushResponse> {
  if (records.length > PUSH_BATCH_MAX_RECORDS) {
    throw new Error("push batch exceeds the per-transaction record cap");
  }
  return db.transaction(async (tx) => {
    // Serialize push commits until this transaction commits (see
    // the sequencing note above): the lock key is fixed for push.
    // lock_timeout bounds the wait so a queued push fails retryable
    // (503 sync_busy at the HTTP layer) instead of holding its
    // pooled connection indefinitely.
    await tx.execute(
      sql`select set_config('lock_timeout', ${String(PUSH_LOCK_TIMEOUT_MS)}, true)`,
    );
    try {
      await tx.execute(sql`select pg_advisory_xact_lock(727374, 1)`);
    } catch (cause) {
      if (isLockTimeout(cause)) throw new SyncBusyError();
      throw cause;
    }
    const accepted: PushAccepted[] = [];
    const conflicts: PushConflict[] = [];
    const rejected: PushRejected[] = [];

    async function idUsedElsewhere(def: EntityDef, id: string): Promise<boolean> {
      for (const other of ENTITY_DEFS) {
        if (other.kind === def.kind) continue;
        const rows = await tx
          .select({ id: other.table.id })
          .from(other.table)
          .where(eq(other.table.id, id))
          .limit(1);
        if (rows.length > 0) return true;
      }
      return false;
    }

    for (const raw of records) {
      const classified = classifyRecord(raw);
      if (classified === undefined) {
        rejected.push({ id: raw.id, reason: "unclassifiable" });
        continue;
      }
      const { def, record: incoming } = classified;
      const table = def.table;

      const found = await tx
        .select({
          ownerId: table.ownerId,
          sequence: table.sequence,
          version: table.version,
          payload: table.payload,
        })
        .from(table)
        .where(eq(table.id, incoming.id))
        .for("update")
        .limit(1);
      const existing = found[0] as unknown as ExistingRow | undefined;

      if (existing === undefined) {
        if (await idUsedElsewhere(def, incoming.id)) {
          rejected.push({ id: incoming.id, reason: "entity_kind_conflict" });
          continue;
        }
        const inserted = await tx
          .insert(table)
          .values({ id: incoming.id, ownerId, ...meta(incoming) })
          .returning({ sequence: table.sequence, version: table.version });
        const row = inserted[0] as unknown as { sequence: number; version: number } | undefined;
        if (row === undefined) throw new Error("insert returned no row");
        accepted.push({ id: incoming.id, version: row.version, sequence: row.sequence });
        continue;
      }

      if (existing.ownerId !== ownerId) {
        rejected.push({ id: incoming.id, reason: "foreign_owned" });
        continue;
      }

      const parsedServer = v.safeParse(def.schema, existing.payload);
      const server: SyncRecord = (
        parsedServer.success ? parsedServer.output : existing.payload
      ) as SyncRecord;
      const existingRow: ExistingRow = { ...existing, payload: server };

      // createdAt is server-owned once stored: normalizing the
      // incoming copy onto the stored createdAt makes an
      // equal-version replay that differs only there idempotent,
      // and forces the stored value onto successor writes below.
      const normalized: SyncRecord = { ...incoming, createdAt: server.createdAt };
      if (
        incoming.version === server.version &&
        canonical(normalized) === canonical(server)
      ) {
        accepted.push({
          id: incoming.id,
          version: server.version,
          sequence: existing.sequence,
        });
        continue;
      }

      // Equal-version divergence (the identical-replay case was
      // accepted above), stale versions, and advancing writes that
      // are not the immediate successor of the stored record are
      // divergent: rejected as conflicts, never merged. Client
      // updatedAt is never compared, so clock skew cannot win or
      // block (see the header note).
      if (incoming.version !== server.version + 1) {
        conflicts.push(conflictFor(ownerId, existingRow, server));
        continue;
      }

      const updated = await tx
        .update(table)
        .set({
          ...meta(normalized),
          sequence: sql.raw("nextval('record_sequence')"),
        } as never)
        .where(and(eq(table.id, incoming.id), eq(table.ownerId, ownerId)))
        .returning({ sequence: table.sequence, version: table.version });
      const row = updated[0] as unknown as { sequence: number; version: number } | undefined;
      if (row === undefined) {
        conflicts.push(conflictFor(ownerId, existingRow, server));
        continue;
      }
      accepted.push({ id: incoming.id, version: row.version, sequence: row.sequence });
    }

    const response: PushResponse = {
      acceptedIds: accepted.map((entry) => entry.id),
      accepted,
      conflicts,
      rejected,
    };
    const parsed = v.safeParse(PushResponseSchema, response);
    if (!parsed.success) throw new Error("push response failed validation");
    return parsed.output;
  });
}

/** Maximum changes in one pull page; clients loop until an empty page. */
export const PULL_PAGE_LIMIT = 500;

export async function syncPull(
  db: Db,
  ownerId: string,
  since: number,
  limit: number = PULL_PAGE_LIMIT,
): Promise<PullResponse> {
  const pageLimit = Math.max(1, Math.min(Math.trunc(limit) || PULL_PAGE_LIMIT, 5000));
  const parts = ENTITY_DEFS.map(
    (def) =>
      sql`(select ${def.kind} as kind, sequence, payload from ${sql.raw('"' + def.tableName + '"')} where owner_id = ${ownerId} and sequence > ${since})`,
  );
  const rows = await db.execute(
    sql`select kind, sequence, payload from (${sql.join(parts, sql` union all `)}) as changes order by sequence asc limit ${pageLimit}`,
  );

  const changes: PullResponse["changes"] = [];
  for (const row of rows as unknown as Array<Record<string, unknown>>) {
    const def = ENTITY_DEF_BY_KIND[row.kind as keyof typeof ENTITY_DEF_BY_KIND];
    if (def === undefined) throw new Error("pull returned an unknown entity");
    const parsed = v.safeParse(def.schema, row.payload);
    if (!parsed.success) throw new Error("stored record failed validation");
    changes.push({
      ownerId,
      sequence: Number(row.sequence),
      record: parsed.output as SyncRecord,
    });
  }

  const last = changes[changes.length - 1];
  const response: PullResponse = {
    changes,
    nextSequence: last === undefined ? since : last.sequence,
  };
  const parsedResponse = v.safeParse(PullResponseSchema, response);
  if (!parsedResponse.success) throw new Error("pull response failed validation");
  return parsedResponse.output;
}

export function parseSince(raw: string | null): number {
  if (raw === null) return 0;
  if (!/^\d+$/.test(raw)) return -1;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : -1;
}