import { createDB, type Database } from 'svelte-idb';
import {
	WgerMediaCache,
	type WgerCacheBackend,
	type WgerCacheStoreName
} from './cache.ts';

/**
 * IndexedDB adapter for the wger media cache. Same pattern as the
 * journal media store: svelte-idb is confined to this file, the database
 * is separate from the synced records store, and screens go through the
 * WgerMediaCache repository instead of IndexedDB directly.
 */

export const WGER_CACHE_DB_NAME = 'kirifina-wger-media';
export const WGER_CACHE_DB_VERSION = 1;

const wgerCacheStores = {
	exercises: {
		keyPath: 'key',
		indexes: {
			byInstance: { keyPath: 'instanceUrl' },
			byFetchedAt: { keyPath: 'fetchedAt' }
		}
	},
	images: {
		keyPath: 'key',
		indexes: {
			byExercise: { keyPath: 'exerciseId' },
			byLastUsedAt: { keyPath: 'lastUsedAt' }
		}
	}
} as const;

export const WGER_CACHE_STORE_NAMES: readonly WgerCacheStoreName[] = ['exercises', 'images'];

let database: Database<typeof wgerCacheStores> | undefined;

function openWgerCacheDatabase(): Database<typeof wgerCacheStores> {
	database ??= createDB({
		name: WGER_CACHE_DB_NAME,
		version: WGER_CACHE_DB_VERSION,
		stores: wgerCacheStores
	});
	return database;
}

function storeHandle(name: WgerCacheStoreName) {
	const db = openWgerCacheDatabase();
	return name === 'exercises' ? db.exercises : db.images;
}

/** The real backend: every operation awaits the open, so the schema is
 * applied before any read or write. */
export const wgerCacheBackend: WgerCacheBackend = {
	async getAll(store) {
		return (await storeHandle(store).getAll()) as unknown[];
	},
	async get(store, key) {
		return (await storeHandle(store).get(key)) as unknown;
	},
	async put(store, record) {
		await storeHandle(store).put(record as Record<string, unknown>);
	},
	async delete(store, key) {
		await storeHandle(store).delete(key);
	},
	async clear(store) {
		await storeHandle(store).clear();
	}
};

/** The cache repository screens use (no direct IndexedDB calls). */
export function getWgerMediaCache(): WgerMediaCache {
	return new WgerMediaCache(wgerCacheBackend);
}

/** Resolves once the cache database is open and its schema applied. */
export function wgerCacheDatabaseReady(): Promise<IDBDatabase> {
	return openWgerCacheDatabase().getRawDB();
}

/** Delete every cached wger record and picture (delete-everything). The
 * API key is device storage, cleared separately by the purge wiring. */
export async function clearAllWgerCache(): Promise<void> {
	await getWgerMediaCache().clear();
}
