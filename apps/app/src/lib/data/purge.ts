/**
 * Delete-everything core (M5-T2). Injectable by design: screens wire the
 * real stores through purge-store.ts, tests drive fake stores/storage.
 * Clearing a sync store here is a HARD delete (rows removed, tombstones
 * included): this explicit flow is the one local path architecture.md
 * allows to purge immediately in no-server mode.
 */

/** The typed word the destructive action requires. */
export const DELETE_CONFIRMATION_WORD = 'DELETE';

/** Trimmed, case-insensitive match: typing the word is the friction,
 * not spelling-case trivia. */
export function isDeleteConfirmed(value: string): boolean {
	return value.trim().toUpperCase() === DELETE_CONFIRMATION_WORD;
}

/**
 * Rest-timer persistence (session screen): per-workout keys
 * (kirifina:rest-timer:<workoutId>) plus the sound/vibration preferences
 * (kirifina:rest-sound, kirifina:rest-vibrate) all share this prefix.
 */
export const REST_TIMER_KEY_PREFIX = 'kirifina:rest';

export interface KeyValueStorage {
	readonly length: number;
	key(index: number): string | null;
	removeItem(key: string): void;
}

/** Snapshot the rest-timer keys currently in storage (counting included). */
export function restTimerStorageKeys(storage: KeyValueStorage): string[] {
	const keys: string[] = [];
	for (let index = 0; index < storage.length; index += 1) {
		const key = storage.key(index);
		if (key !== null && key.startsWith(REST_TIMER_KEY_PREFIX)) keys.push(key);
	}
	return keys;
}

/** Remove every rest-timer key; returns how many were removed. */
export function clearRestTimerKeys(storage: KeyValueStorage): number {
	const keys = restTimerStorageKeys(storage);
	for (const key of keys) storage.removeItem(key);
	return keys.length;
}

export class ServerDeletePendingError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ServerDeletePendingError';
	}
}

export class PurgeError extends Error {
	readonly failures: readonly string[];
	constructor(failures: readonly string[]) {
		super(
			'Some parts could not be deleted: ' +
				failures.join('; ') +
				'. Try again: deleting is safe to repeat.'
		);
		this.name = 'PurgeError';
		this.failures = failures;
	}
}

export interface ClearableStore {
	name: string;
	clear(): Promise<void>;
}

export interface DeleteEverythingDeps {
	/** Every sync-entity store plus proof markers. */
	stores: readonly ClearableStore[];
	clearMedia: () => Promise<void>;
	clearRestTimerKeys: () => number;
	/** Sync outbox, when the platform has one (M6). Resolves true when an
	 * outbox existed and was cleared. */
	clearOutbox?: () => Promise<boolean>;
	/** wger media cache and its device-local API key (optional source). */
	clearWger?: () => Promise<void>;
	removeWgerKey?: () => Promise<void>;
	serverConnected?: boolean;
}

export interface DeleteEverythingReport {
	clearedStores: string[];
	mediaCleared: boolean;
	restTimerKeysRemoved: number;
	outboxCleared: boolean;
	wgerCacheCleared: boolean;
	wgerKeyRemoved: boolean;
}

function describeCause(cause: unknown): string {
	return cause instanceof Error ? cause.message : String(cause);
}

/**
 * M6 server branch, intentionally NOT implemented in M5: with a server
 * connected, delete-everything must push tombstones for every record and
 * purge this device only after the server confirms (architecture.md D9).
 * There is no server client in M5, so this guard refuses in server mode
 * instead of pretending a server-side purge happened, and clears
 * nothing. M6 replaces this guard with the real push-then-purge branch.
 *
 * Local path: every step is attempted even when one fails, so the caller
 * can report exactly what was cleared and what was not.
 */
export async function deleteEverything(
	deps: DeleteEverythingDeps
): Promise<DeleteEverythingReport> {
	if (deps.serverConnected === true) {
		throw new ServerDeletePendingError(
			'A server is connected, so deleting everything must first send the deletes to the server and erase this device only after the server confirms. That sync path arrives with M6, so nothing was deleted here.'
		);
	}
	const failures: string[] = [];
	const clearedStores: string[] = [];
	for (const store of deps.stores) {
		try {
			await store.clear();
			clearedStores.push(store.name);
		} catch (cause) {
			failures.push(store.name + ': ' + describeCause(cause));
		}
	}
	let mediaCleared = false;
	try {
		await deps.clearMedia();
		mediaCleared = true;
	} catch (cause) {
		failures.push('photos and videos: ' + describeCause(cause));
	}
	let restTimerKeysRemoved = 0;
	try {
		restTimerKeysRemoved = deps.clearRestTimerKeys();
	} catch (cause) {
		failures.push('rest timer settings: ' + describeCause(cause));
	}
	let outboxCleared = false;
	if (deps.clearOutbox !== undefined) {
		try {
			outboxCleared = await deps.clearOutbox();
		} catch (cause) {
			failures.push('sync outbox: ' + describeCause(cause));
		}
	}
	let wgerCacheCleared = false;
	if (deps.clearWger !== undefined) {
		try {
			await deps.clearWger();
			wgerCacheCleared = true;
		} catch (cause) {
			failures.push('wger media cache: ' + describeCause(cause));
		}
	}
	let wgerKeyRemoved = false;
	if (deps.removeWgerKey !== undefined) {
		try {
			await deps.removeWgerKey();
			wgerKeyRemoved = true;
		} catch (cause) {
			failures.push('wger API key: ' + describeCause(cause));
		}
	}
	if (failures.length > 0) throw new PurgeError(failures);
	return {
		clearedStores,
		mediaCleared,
		restTimerKeysRemoved,
		outboxCleared,
		wgerCacheCleared,
		wgerKeyRemoved
	};
}
