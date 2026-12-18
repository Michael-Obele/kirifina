import { describe, expect, test } from 'bun:test';
import {
	PurgeError,
	ServerDeletePendingError,
	clearRestTimerKeys,
	deleteEverything,
	isDeleteConfirmed,
	restTimerStorageKeys,
	type ClearableStore,
	type KeyValueStorage
} from './purge';

class FakeStorage implements KeyValueStorage {
	readonly #map = new Map<string, string>();
	get length(): number {
		return this.#map.size;
	}
	key(index: number): string | null {
		return Array.from(this.#map.keys())[index] ?? null;
	}
	removeItem(key: string): void {
		this.#map.delete(key);
	}
	setItem(key: string, value: string): void {
		this.#map.set(key, value);
	}
	has(key: string): boolean {
		return this.#map.has(key);
	}
}

class FakeStore implements ClearableStore {
	rows: unknown[];
	clearCalls = 0;
	constructor(
		readonly name: string,
		rows: unknown[],
		private readonly failWith?: Error
	) {
		this.rows = rows;
	}
	async clear(): Promise<void> {
		this.clearCalls += 1;
		if (this.failWith !== undefined) throw this.failWith;
		this.rows = [];
	}
}

function tombstone(id: string): unknown {
	return {
		id,
		version: 3,
		createdAt: '2026-12-02T10:00:00.000Z',
		updatedAt: '2026-12-03T10:00:00.000Z',
		deletedAt: '2026-12-03T10:00:00.000Z'
	};
}

describe('isDeleteConfirmed', () => {
	test('accepts the typed word, trimmed and case-insensitive', () => {
		expect(isDeleteConfirmed('DELETE')).toBe(true);
		expect(isDeleteConfirmed(' delete ')).toBe(true);
		expect(isDeleteConfirmed('Delete')).toBe(true);
	});

	test('rejects empty, partial and longer input', () => {
		expect(isDeleteConfirmed('')).toBe(false);
		expect(isDeleteConfirmed('DELET')).toBe(false);
		expect(isDeleteConfirmed('DELETE ALL')).toBe(false);
		expect(isDeleteConfirmed('yes')).toBe(false);
	});
});

describe('rest timer storage keys', () => {
	test('finds per-workout and preference keys, leaves other keys alone', () => {
		const storage = new FakeStorage();
		storage.setItem('kirifina:rest-timer:workout-1', '{}');
		storage.setItem('kirifina:rest-timer:workout-2', '{}');
		storage.setItem('kirifina:rest-sound', 'true');
		storage.setItem('kirifina:rest-vibrate', 'false');
		storage.setItem('kirifina:theme', 'dark');
		storage.setItem('someone-elses-key', 'x');

		expect(restTimerStorageKeys(storage)).toHaveLength(4);
		expect(clearRestTimerKeys(storage)).toBe(4);
		expect(storage.has('kirifina:rest-timer:workout-1')).toBe(false);
		expect(storage.has('kirifina:rest-sound')).toBe(false);
		expect(storage.has('kirifina:theme')).toBe(true);
		expect(storage.has('someone-elses-key')).toBe(true);
	});
});

describe('deleteEverything', () => {
	test('hard-clears sync stores incl. tombstones, media, rest keys and outbox', async () => {
		const workouts = new FakeStore('workouts', [
			{ id: 'w1', deletedAt: '2026-12-03T10:00:00.000Z' },
			tombstone('w2'),
			{ id: 'w3', deletedAt: null }
		]);
		const sets = new FakeStore('sets', [{ id: 's1' }]);
		const proof = new FakeStore('proofMarkers', [{ id: 'p1' }]);
		const storage = new FakeStorage();
		storage.setItem('kirifina:rest-timer:w1', '{}');
		storage.setItem('kirifina:rest-sound', 'true');
		let mediaCleared = false;
		let outboxCleared = false;

		const report = await deleteEverything({
			stores: [workouts, sets, proof],
			clearMedia: async () => {
				mediaCleared = true;
			},
			clearRestTimerKeys: () => clearRestTimerKeys(storage),
			clearOutbox: async () => {
				outboxCleared = true;
				return true;
			}
		});

		expect(workouts.rows).toEqual([]);
		expect(sets.rows).toEqual([]);
		expect(proof.rows).toEqual([]);
		expect(mediaCleared).toBe(true);
		expect(outboxCleared).toBe(true);
		expect(report.clearedStores).toEqual(['workouts', 'sets', 'proofMarkers']);
		expect(report.mediaCleared).toBe(true);
		expect(report.restTimerKeysRemoved).toBe(2);
		expect(report.outboxCleared).toBe(true);
	});

	test('clears the wger cache and its saved key, and reports both', async () => {
		const workouts = new FakeStore('workouts', [{ id: 'w1' }]);
		let wgerCacheCleared = false;
		let wgerKeyRemoved = false;
		const report = await deleteEverything({
			stores: [workouts],
			clearMedia: async () => undefined,
			clearRestTimerKeys: () => 0,
			clearWger: async () => {
				wgerCacheCleared = true;
			},
			removeWgerKey: async () => {
				wgerKeyRemoved = true;
			}
		});
		expect(wgerCacheCleared).toBe(true);
		expect(wgerKeyRemoved).toBe(true);
		expect(report.wgerCacheCleared).toBe(true);
		expect(report.wgerKeyRemoved).toBe(true);
	});

	test('a failing wger clear is reported with the other failures', async () => {
		let error: unknown = null;
		try {
			await deleteEverything({
				stores: [],
				clearMedia: async () => undefined,
				clearRestTimerKeys: () => 0,
				clearWger: async () => {
					throw new Error('cache is blocked');
				},
				removeWgerKey: async () => {
					throw new Error('keystore unavailable');
				}
			});
		} catch (cause) {
			error = cause;
		}
		expect(error).toBeInstanceOf(PurgeError);
		if (error instanceof PurgeError) {
			expect(error.failures).toEqual([
				'wger media cache: cache is blocked',
				'wger API key: keystore unavailable'
			]);
		}
	});

	test('server mode (M6 branch) refuses and clears nothing', async () => {
		const workouts = new FakeStore('workouts', [{ id: 'w1' }]);
		let mediaCleared = false;
		let error: unknown = null;
		try {
			await deleteEverything({
				stores: [workouts],
				clearMedia: async () => {
					mediaCleared = true;
				},
				clearRestTimerKeys: () => 0,
				serverConnected: true
			});
		} catch (cause) {
			error = cause;
		}
		expect(error).toBeInstanceOf(ServerDeletePendingError);
		expect(error instanceof Error ? error.message : '').toContain('M6');
		expect(workouts.rows).toHaveLength(1);
		expect(workouts.clearCalls).toBe(0);
		expect(mediaCleared).toBe(false);
	});

	test('a failing store is reported after every other step was attempted', async () => {
		const workouts = new FakeStore('workouts', [{ id: 'w1' }], new Error('store is blocked'));
		const sets = new FakeStore('sets', [{ id: 's1' }]);
		let mediaCleared = false;
		let error: unknown = null;
		try {
			await deleteEverything({
				stores: [workouts, sets],
				clearMedia: async () => {
					mediaCleared = true;
				},
				clearRestTimerKeys: () => 3
			});
		} catch (cause) {
			error = cause;
		}
		expect(error).toBeInstanceOf(PurgeError);
		if (error instanceof PurgeError) {
			expect(error.failures).toEqual(['workouts: store is blocked']);
		}
		expect(sets.rows).toEqual([]);
		expect(mediaCleared).toBe(true);
	});
});
