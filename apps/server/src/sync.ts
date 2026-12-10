import { and, eq, sql } from "drizzle-orm";
import * as v from "valibot";
import {
  PushResponseSchema,
  PullResponseSchema,
  type PushAccepted,
  type PushConflict,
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
 * Per record, in order:
 * - Ownership: a row owned by another account is silently not
 *   accepted and never returned (no serverRecord, no error naming
 *   it), and an id already used by a different entity kind is
 *   likewise skipped. The session owner is the only owner ever
 *   written; the body carries no owner to trust.
 * - Idempotent replay: the same version with a deeply equal
 *   payload is accepted again with the stored version/sequence
 *   and no write, so a resent batch returns the same verdicts.
 * - Version guard: a lower version is stale and rejected with the
 *   server record, however new its client timestamp claims to be,
 *   so a wrong future clock cannot rewrite history.
 * - Equal versions with different payloads are divergent edits
 *   of the same base: rejected as a conflict with the server
 *   record returned, so nothing is silently overwritten and the
 *   client rebases its change onto the server version as a new
 *   versioned write.
 * - Field-level last-write-wins by updatedAt for advancing
 *   versions: a strictly newer updatedAt wins (a tie keeps the
 *   server copy). Fields present in the incoming record win;
 *   fields it omits keep the server value; id and createdAt
 *   always keep the server copy.
 * - Tombstones follow the same recency rule: a newer tombstone
 *   wins, a newer edit over a tombstone resurrects the record
 *   (the incoming deletedAt, null, is stored).
 *
 * Rejected writes return the server-winning record as a conflict
 * for merge display; nothing is silently dropped for the owner's
 * own records.
 */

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

function mergeRecords(
  server: SyncRecord,
  incoming: SyncRecord,
  resultingVersion: number,
): Record<string, unknown> {
  const current = server as unknown as Record<string, unknown>;
  const next = incoming as unknown as Record<string, unknown>;
  const merged: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(current), ...Object.keys(next)])) {
    if (key === "version") merged[key] = resultingVersion;
    else if (key === "createdAt") merged[key] = current[key];
    else if (key === "id") merged[key] = next[key];
    else if (key in next) merged[key] = next[key];
    else merged[key] = current[key];
  }
  return merged;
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
  return db.transaction(async (tx) => {
    const accepted: PushAccepted[] = [];
    const conflicts: PushConflict[] = [];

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
      if (classified === undefined) continue;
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
        if (await idUsedElsewhere(def, incoming.id)) continue;
        const inserted = await tx
          .insert(table)
          .values({ id: incoming.id, ownerId, ...meta(incoming) })
          .returning({ sequence: table.sequence, version: table.version });
        const row = inserted[0] as unknown as { sequence: number; version: number } | undefined;
        if (row === undefined) throw new Error("insert returned no row");
        accepted.push({ id: incoming.id, version: row.version, sequence: row.sequence });
        continue;
      }

      if (existing.ownerId !== ownerId) continue;

      const parsedServer = v.safeParse(def.schema, existing.payload);
      const server: SyncRecord = (
        parsedServer.success ? parsedServer.output : existing.payload
      ) as SyncRecord;
      const existingRow: ExistingRow = { ...existing, payload: server };

      if (
        incoming.version === server.version &&
        canonical(incoming) === canonical(server)
      ) {
        accepted.push({
          id: incoming.id,
          version: server.version,
          sequence: existing.sequence,
        });
        continue;
      }

      // Equal-version divergence (the identical-replay case was
      // accepted above) and stale versions lose to the server copy.
      if (incoming.version <= server.version) {
        conflicts.push(conflictFor(ownerId, existingRow, server));
        continue;
      }

      const incomingNewer =
        Date.parse(incoming.updatedAt) > Date.parse(server.updatedAt);
      if (!incomingNewer) {
        conflicts.push(conflictFor(ownerId, existingRow, server));
        continue;
      }

      const resultingVersion = incoming.version;
      const mergedParsed = v.safeParse(
        def.schema,
        mergeRecords(server, incoming, resultingVersion),
      );
      if (!mergedParsed.success) {
        conflicts.push(conflictFor(ownerId, existingRow, server));
        continue;
      }
      const merged = mergedParsed.output as SyncRecord;

      const updated = await tx
        .update(table)
        .set({
          ...meta(merged),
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
    };
    const parsed = v.safeParse(PushResponseSchema, response);
    if (!parsed.success) throw new Error("push response failed validation");
    return parsed.output;
  });
}

export async function syncPull(
  db: Db,
  ownerId: string,
  since: number,
): Promise<PullResponse> {
  const parts = ENTITY_DEFS.map(
    (def) =>
      sql`(select ${def.kind} as kind, sequence, payload from ${sql.raw('"' + def.tableName + '"')} where owner_id = ${ownerId} and sequence > ${since})`,
  );
  const rows = await db.execute(
    sql`select kind, sequence, payload from (${sql.join(parts, sql` union all `)}) as changes order by sequence asc`,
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