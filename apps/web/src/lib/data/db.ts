import { createDB, type Database, type IStore } from 'svelte-idb';

/**
 * The one on-device database (plan/architecture.md, device copy D8/D9).
 * svelte-idb is confined to this file: createDB applies this declarative
 * schema and runs onUpgrade inside IndexedDB's onupgradeneeded, and every
 * store operation awaits that open, so migrations always finish before
 * any screen reads data.
 */
export const DB_NAME = 'kirifina';
export const DB_VERSION = 1;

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
	proofMarkers: {
		keyPath: 'id',
		indexes: { byAt: { keyPath: 'at' } }
	}
} as const;

export type StoreName = keyof typeof stores;
export type KirifinaDatabase = Database<typeof stores>;
export type StoreHandle<T> = IStore<T>;
export const STORE_NAMES: readonly StoreName[] = Object.keys(stores) as StoreName[];

let database: KirifinaDatabase | undefined;

/** Open the single connection (created once). Version 1 needs no custom
 * migration: the declarative schema above creates every store and index.
 * Later versions branch on oldVersion here. */
export function openDatabase(): KirifinaDatabase {
	database ??= createDB({
		name: DB_NAME,
		version: DB_VERSION,
		stores,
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

/** Resolves once the database is open and migrations have run. */
export function databaseReady(): Promise<IDBDatabase> {
	return openDatabase().getRawDB();
}

/** Typed handle for one store. svelte-idb types every store as
 * IStore<Record<string, unknown>>, so the cast to T lives here only. */
export function getStore<T>(name: StoreName): StoreHandle<T> {
	return openDatabase()[name] as unknown as StoreHandle<T>;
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