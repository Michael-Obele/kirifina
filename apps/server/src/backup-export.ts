import * as v from "valibot";
import { eq } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import { ENTITY_DEFS } from "./entities.ts";
import { createStoredZip } from "./zip.ts";

/**
 * Owner-scoped backup export in the device backup shape
 * (apps/web src/lib/backup/backup.ts): manifest.json plus one JSON
 * array file per entity, sorted by record id, with SHA-256 and
 * byte size per file in the manifest. Tombstoned records are
 * excluded because the device backup holds the live copy (its
 * repositories exclude tombstones). The server stores no media
 * binaries, so media is always the empty list and includesMedia
 * is false; photo records travel as records, as they sync.
 */

export const BACKUP_FORMAT = "kirifina-backup";
export const BACKUP_SCHEMA_VERSION = 1;

export function sha256Hex(bytes: Uint8Array): string {
  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
}

export async function buildBackupZip(
  db: Db,
  ownerId: string,
  exportedAt: string = new Date().toISOString(),
): Promise<Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  const manifestFiles: Record<string, { sha256: string; bytes: number }> = {};
  const counts: Record<string, number> = {};
  const encoder = new TextEncoder();

  for (const def of ENTITY_DEFS) {
    const rows = await db
      .select({ payload: def.table.payload, deletedAt: def.table.deletedAt })
      .from(def.table)
      .where(eq(def.table.ownerId, ownerId));
    const records: unknown[] = [];
    for (const row of rows as unknown as Array<{ payload: unknown; deletedAt: unknown }>) {
      if (row.deletedAt !== null && row.deletedAt !== undefined) continue;
      const parsed = v.safeParse(def.schema, row.payload);
      if (!parsed.success) throw new Error("stored record failed validation");
      const record = parsed.output as { id: string; deletedAt?: string | null };
      if (record.deletedAt !== null && record.deletedAt !== undefined) continue;
      records.push(record);
    }
    records.sort((a, b) => {
      const left = (a as { id: string }).id;
      const right = (b as { id: string }).id;
      return left < right ? -1 : left > right ? 1 : 0;
    });
    counts[def.backupName] = records.length;
    const bytes = encoder.encode(JSON.stringify(records, null, 2) + "\n");
    files[def.file] = bytes;
    manifestFiles[def.file] = { sha256: sha256Hex(bytes), bytes: bytes.length };
  }

  const manifest = {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt,
    includesMedia: false,
    entities: counts,
    files: manifestFiles,
    media: [] as unknown[],
  };
  const manifestBytes = encoder.encode(JSON.stringify(manifest, null, 2) + "\n");

  return createStoredZip([
    ...ENTITY_DEFS.map((def) => ({ name: def.file, data: files[def.file] as Uint8Array })),
    { name: "manifest.json", data: manifestBytes },
  ]);
}

export async function countOwnerRecords(db: Db, ownerId: string): Promise<number> {
  let total = 0;
  for (const def of ENTITY_DEFS) {
    const rows = await db
      .select({ id: def.table.id })
      .from(def.table)
      .where(eq(def.table.ownerId, ownerId));
    total += rows.length;
  }
  return total;
}