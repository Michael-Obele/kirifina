import { createDB, type Database, type IStore } from 'svelte-idb';
import { DatabaseBlockedSignal } from './db-timeout';

export {
	DATABASE_NOT_RESPONDING_MESSAGE,
	DATABASE_TIMEOUT_MS,
	DatabaseTimeoutError,
	isDatabaseTimeoutError,
	withDatabaseTimeout
} from './db-timeout';

/**
 * The one on-device database (plan/architecture.md, device copy D8/D9).
 * svelte-idb is confined to this file: createDB applies this declarative
 * schema and runs onUpgrade inside IndexedDB's onupgradeneeded, and every
 * store operation awaits that open, so migrations always finish before
 * any screen reads data.
 */
export const DB_NAME = 'kirifina';
/**
 * Version 2 (M6-T2) adds the sync stores: outbox, conflicts and
 * syncState. svelte-idb's schema applier creates any missing store
 * during onupgradeneeded, so the v1 -> v2 migration is purely additive:
 * every v1 store, index and row is left untouched and the new stores
 * start empty. Existing records gain outbox entries only through new
 * mutations or the first-connect backfill in src/lib/sync/store.ts.
 *
 * Version 3 adds the uiState store (device-local UI preferences that
 * must survive a reload; see ui-state.ts). The v2 -> v3 migration is
 * additive in exactly the same way: svelte-idb creates the missing
 * uiState store during onupgradeneeded and every existing store,
 * index and row is left untouched.
 */
export const DB_VERSION = 3;

export const stores = {
	workouts: {
		keyPath: 'id',
		indexes: {
			byDate: { keyPath: 'date' },
			byRoutineId: { keyPath: 'routineId' }
		}
	},
	sets: {
		keyPath: 'id',
		indexes: {
			byWorkoutId: { keyPath: 'workoutId' },
			byExerciseId: { keyPath: 'exerciseId' }
		}
	},
	routines: { keyPath: 'id' },
	routineDays: {
		keyPath: 'id',
		indexes: { byRoutineId: { keyPath: 'routineId' } }
	},
	routineExercises: {
		keyPath: 'id',
		indexes: { byRoutineDayId: { keyPath: 'routineDayId' } }
	},
	customExercises: {
		keyPath: 'id',
		indexes: { bySlug: { keyPath: 'slug' } }
	},
	bodyRecords: {
		keyPath: 'id',
		indexes: {
			byDate: { keyPath: 'date' },
			byKind: { keyPath: 'kind' }
		}
	},
	photos: {
		keyPath: 'id',
		indexes: {
			byWorkoutId: { keyPath: 'workoutId' },
			byBodyRecordId: { keyPath: 'bodyRecordId' }
		}
	},
	journalEntries: {
		keyPath: 'id',
		indexes: { byDate: { keyPath: 'date' } }
	},
	places: { keyPath: 'id' },
	profiles: { keyPath: 'id' },
	aiPlanDrafts: { keyPath: 'id' },
	outbox: {
		keyPath: 'recordId',
		indexes: { byQueuedAt: { keyPath: 'queuedAt' } }
	},
	conflicts: { keyPath: 'recordId' },
	syncState: { keyPath: 'key' },
	proofMarkers: {
		keyPath: 'id',
		indexes: { byAt: { keyPath: 'at' } }
	},
	uiState: { keyPath: 'key' }
} as const;

export type StoreName = keyof typeof stores;
export type KirifinaDatabase = Database<typeof stores>;
export type StoreHandle<T> = IStore<T>;
export const STORE_NAMES: readonly StoreName[] = Object.keys(stores) as StoreName[];

let database: KirifinaDatabase | undefined;

/** Fires when svelte-idb reports a blocked open (another tab holds an
 * older connection): databaseReady() rejects with the actionable
 * message instead of waiting silently forever. Reset whenever an open
 * settles, so a successful open after the block clears is not poisoned. */
const blockedOpen = new DatabaseBlockedSignal();

/** Open the single connection (created once). The declarative schema
 * above creates every store and index, including the stores version 2
 * adds, inside onupgradeneeded; nothing else needs a manual migration. */
export function openDatabase(): KirifinaDatabase {
	database ??= createDB({
		name: DB_NAME,
		version: DB_VERSION,
		stores,
		onBlocked() {
			blockedOpen.fire();
		},
		onUpgrade(_database, oldVersion, newVersion) {
			if (oldVersion > newVersion) {
				throw new Error(
					`[kirifina-db] refusing downgrade from ${oldVersion} to ${newVersion}`
				);
			}
		}
	});
	return database;
}

/** Resolves once the database is open and migrations have run. Rejects
 * promptly with the actionable message when the open is blocked by
 * another tab, instead of waiting silently forever. */
export function databaseReady(): Promise<IDBDatabase> {
	const raw = openDatabase().getRawDB();
	const settle = () => blockedOpen.reset();
	raw.then(settle, settle);
	return Promise.race([raw, blockedOpen.promise]);
}

/** Typed handle for one store. svelte-idb types every store as
 * IStore<Record<string, unknown>>, so the cast to T lives here only. */
export function getStore<T>(name: StoreName): StoreHandle<T> {
	return openDatabase()[name] as unknown as StoreHandle<T>;
}

export interface AtomicWrite {
	storeName: StoreName;
	value?: unknown;
	/** When set, delete this key instead of putting a value (used to
	 * land a record write and its conflict deletion in one tx). */
	deleteKey?: string;
}

/** Write several stores in ONE IndexedDB transaction, so a record and
 * its outbox entry land together or not at all (M6-T2: the outbox entry
 * is written in the same interaction as the mutation it tracks). The
 * synchronous loop keeps every put inside the transaction's lifetime.
 * Outside a browser (Bun tests, SSR) there is no IndexedDB to be atomic
 * against, so writes fall back to sequential store puts. */
export async function writeStoresAtomically(writes: readonly AtomicWrite[]): Promise<void> {
	if (writes.length === 0) return;
	if (typeof indexedDB === 'undefined') {
		for (const write of writes) {
			if (write.deleteKey !== undefined) await getStore(write.storeName).delete(write.deleteKey);
			else await getStore(write.storeName).put(write.value);
		}
		return;
	}
	const db = await databaseReady();
	await new Promise<void>((resolve, reject) => {
		const names = [...new Set(writes.map((write) => write.storeName))];
		let tx: IDBTransaction;
		try {
			tx = db.transaction(names, 'readwrite');
		} catch (cause) {
			reject(cause instanceof Error ? cause : new Error(String(cause)));
			return;
		}
		tx.oncomplete = () => resolve();
		tx.onerror = () =>
			reject(tx.error ?? new Error('[kirifina-db] atomic write failed'));
		tx.onabort = () =>
			reject(tx.error ?? new Error('[kirifina-db] atomic write was aborted'));
		for (const write of writes) {
			if (write.deleteKey !== undefined) tx.objectStore(write.storeName).delete(write.deleteKey);
			else tx.objectStore(write.storeName).put(write.value);
		}
	});
}

/** Promisify one IndexedDB request issued inside a transaction. */
export function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? new Error('[kirifina-db] request failed'));
	});
}

/** Run work(tx) inside ONE IndexedDB transaction over the given
 * stores, so reads, conditional writes and deletes in work land
 * together or not at all. Work must only await idbRequest promises
 * (issued from the transaction), never timers or other IO, or the
 * transaction may auto-commit first. Outside a browser (Bun tests,
 * SSR) there is no IndexedDB, so the fallback runs instead. */
export async function transactStores<R>(
	storeNames: readonly StoreName[],
	mode: IDBTransactionMode,
	work: (tx: IDBTransaction) => Promise<R>,
	fallback?: () => Promise<R>
): Promise<R> {
	if (typeof indexedDB === 'undefined') {
		if (fallback === undefined) throw new Error('[kirifina-db] IndexedDB is unavailable');
		return fallback();
	}
	const db = await databaseReady();
	return new Promise<R>((resolve, reject) => {
		let tx: IDBTransaction;
		try {
			tx = db.transaction([...storeNames], mode);
		} catch (cause) {
			reject(cause instanceof Error ? cause : new Error(String(cause)));
			return;
		}
		let result: R;
		let workError: unknown;
		let settled = false;
		tx.oncomplete = () => {
			if (settled) return;
			settled = true;
			if (workError !== undefined) reject(workError);
			else resolve(result);
		};
		tx.onabort = () => {
			if (settled) return;
			settled = true;
			reject(workError instanceof Error ? workError : (tx.error ?? new Error('[kirifina-db] transaction was aborted')));
		};
		tx.onerror = () => {
			if (settled) return;
			settled = true;
			reject(workError instanceof Error ? workError : (tx.error ?? new Error('[kirifina-db] transaction failed')));
		};
		Promise.resolve()
			.then(() => work(tx))
			.then(
				(value) => {
					result = value;
				},
				(cause: unknown) => {
					workError = cause;
					try {
						tx.abort();
					} catch {
						// Already finishing; onabort settles the promise.
					}
				}
			);
	});
}

function deleteIndexedDatabase(name: string): Promise<void> {
	return new Promise((resolve, reject) => {
		let request: IDBOpenDBRequest;
		try {
			request = indexedDB.deleteDatabase(name);
		} catch (cause) {
			reject(cause instanceof Error ? cause : new Error(String(cause)));
			return;
		}
		request.onsuccess = () => resolve();
		request.onerror = () =>
			reject(request.error ?? new Error('[kirifina-db] deleting ' + name + ' failed'));
		request.onblocked = () =>
			reject(
				new Error(
					'[kirifina-db] ' +
						name +
						' could not be deleted because another tab is using it. Close other Kirifina tabs, then try again.'
				)
			);
	});
}

/** Close the shared connection and forget it, so the next open creates a
 * fresh one. A failed or never-settling open (version mismatch, blocked)
 * must not wedge recovery, so closing is quiet and time-boxed. */
export async function closeDatabase(): Promise<void> {
	const current = database;
	database = undefined;
	blockedOpen.reset();
	if (current === undefined) return;
	current.getRawDB().catch(() => undefined);
	try {
		await Promise.race([
			current.close(),
			new Promise<void>((resolve) => setTimeout(resolve, 1000))
		]);
	} catch {
		// The connection is forgotten either way; reset deletes the database.
	}
}

/** Delete the whole database and reopen it empty at the current schema
 * version. This is the recovery path for an unreadable store (startup
 * validation in store-health.ts): it runs only from the explicit
 * restore/start-fresh choices on the recovery screen, never on its own. */
export async function resetDatabase(): Promise<void> {
	await closeDatabase();
	await deleteIndexedDatabase(DB_NAME);
	const raw = await databaseReady();
	if (raw.version !== DB_VERSION) {
		throw new Error(
			'[kirifina-db] recreated database is version ' +
				String(raw.version) +
				', expected ' +
				String(DB_VERSION)
		);
	}
}