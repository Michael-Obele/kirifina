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