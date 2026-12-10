import { createDB, type Database } from 'svelte-idb';

/**
 * Local-only media store (M4-T2). Photo and video Blobs live in their own
 * IndexedDB database ('kirifina-media'), completely separate from the
 * synced record store: binaries never enter a synced store and are never
 * uploaded. Deleting here is a hard delete, because there is no server
 * copy to tombstone against.
 *
 * Screens depend on this module's functions (the repository interface),
 * not on IndexedDB directly.
 */

export const MEDIA_DB_NAME = 'kirifina-media';
export const MEDIA_DB_VERSION = 1;

const mediaStores = {
	blobs: {
		keyPath: 'id',
		indexes: {
			byCapturedAt: { keyPath: 'capturedAt' },
			byKind: { keyPath: 'mediaKind' }
		}
	}
} as const;

export type MediaKind = 'progress-photo' | 'journal-photo' | 'journal-video';

export interface MediaBlobRecord {
	id: string;
	blob: Blob;
	mediaKind: MediaKind;
	/** ISO timestamp the file was captured or picked, shown in the UI. */
	capturedAt: string;
	width: number | null;
	height: number | null;
}

export interface LocalMediaRepository {
	put(record: MediaBlobRecord): Promise<MediaBlobRecord>;
	get(id: string): Promise<MediaBlobRecord | null>;
	list(): Promise<{ records: MediaBlobRecord[]; corruptCount: number }>;
	delete(id: string): Promise<void>;
}

let database: Database<typeof mediaStores> | undefined;

function openMediaDatabase(): Database<typeof mediaStores> {
	database ??= createDB({
		name: MEDIA_DB_NAME,
		version: MEDIA_DB_VERSION,
		stores: mediaStores
	});
	return database;
}

function isMediaKind(value: unknown): value is MediaKind {
	return value === 'progress-photo' || value === 'journal-photo' || value === 'journal-video';
}

function parseMediaRecord(raw: unknown): MediaBlobRecord | null {
	if (typeof raw !== 'object' || raw === null) return null;
	const row = raw as Record<string, unknown>;
	if (typeof row.id !== 'string' || row.id.length === 0) return null;
	if (!(row.blob instanceof Blob)) return null;
	if (!isMediaKind(row.mediaKind)) return null;
	if (typeof row.capturedAt !== 'string' || row.capturedAt.length === 0) return null;
	return {
		id: row.id,
		blob: row.blob,
		mediaKind: row.mediaKind,
		capturedAt: row.capturedAt,
		width: typeof row.width === 'number' ? row.width : null,
		height: typeof row.height === 'number' ? row.height : null
	};
}

export const localMedia: LocalMediaRepository = {
	async put(record) {
		await openMediaDatabase().blobs.put(record as unknown as Record<string, unknown>);
		return record;
	},
	async get(id) {
		const raw = await openMediaDatabase().blobs.get(id);
		return parseMediaRecord(raw);
	},
	async list() {
		const rawRows = await openMediaDatabase().blobs.getAll();
		const records: MediaBlobRecord[] = [];
		let corruptCount = 0;
		for (const raw of rawRows) {
			const parsed = parseMediaRecord(raw);
			if (parsed === null) corruptCount += 1;
			else records.push(parsed);
		}
		records.sort((a, b) => (a.capturedAt < b.capturedAt ? 1 : a.capturedAt > b.capturedAt ? -1 : 0));
		return { records, corruptCount };
	},
	async delete(id) {
		await openMediaDatabase().blobs.delete(id);
	}
};
