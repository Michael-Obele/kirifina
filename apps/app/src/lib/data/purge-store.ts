/**
 * Real-store wiring for delete-everything and startup recovery (M5-T2).
 * Screens call these functions; this module is the only new code that
 * touches every store, mirroring backup-store.ts. It goes through the
 * same svelte-idb handles (db.ts / media-store.ts) as the repositories:
 * clearing a store is a hard delete of every row, tombstones included.
 */
import {
	MEDIA_DB_VERSION,
	MEDIA_STORE_NAMES,
	clearAllMedia,
	mediaDatabaseReady,
	resetMediaDatabase
} from '../body/media-store';
import type { DecodedBackup } from '../backup/backup';
import { DB_VERSION, STORE_NAMES, databaseReady, getStore, resetDatabase } from './db';
import {
	clearRestTimerKeys,
	deleteEverything,
	restTimerStorageKeys,
	type ClearableStore,
	type DeleteEverythingReport
} from './purge';
import type { RecoveryRestoreResult } from './recovery';
import { checkStoresHealth, type StoreHealth } from './store-health';

const CLEARERS: ClearableStore[] = STORE_NAMES.map((name) => ({
	name,
	clear: () => getStore(name).clear()
}));

/** Startup validation over both on-device databases. */
export async function checkDeviceStores(): Promise<StoreHealth> {
	return checkStoresHealth([
		{
			database: 'Kirifina records store',
			expectedVersion: DB_VERSION,
			expectedStores: STORE_NAMES,
			open: async () => {
				const raw = await databaseReady();
				return { version: raw.version, storeNames: Array.from(raw.objectStoreNames) };
			}
		},
		{
			database: 'Photos and videos store',
			expectedVersion: MEDIA_DB_VERSION,
			expectedStores: MEDIA_STORE_NAMES,
			open: async () => {
				const raw = await mediaDatabaseReady();
				return { version: raw.version, storeNames: Array.from(raw.objectStoreNames) };
			}
		}
	]);
}

async function resetDeviceStores(): Promise<void> {
	// The start-fresh text promises saved rest-timer settings are
	// deleted too, so recovery resets clear those localStorage keys
	// alongside both databases (restore and start-fresh alike).
	clearRestTimerKeysOnDevice();
	await resetDatabase();
	await resetMediaDatabase();
}

/** Recovery restore: fresh empty stores, then the validated backup
 * records, then a health re-check (recovery.ts owns the order). The
 * recovery orchestration and the backup writer (fflate, repositories)
 * load on demand here: this module is imported by the app shell for
 * the startup health check, and the M8 shell budget keeps recovery-only
 * code out of the first-interaction bundle (docs/evidence/m8). */
export async function restoreDecodedBackup(
	decoded: DecodedBackup
): Promise<RecoveryRestoreResult> {
	const [{ createStoreRestoreWriter }, { restoreFromBackupIntoRecoveredStore }] =
		await Promise.all([import('../backup/backup-store'), import('./recovery')]);
	return restoreFromBackupIntoRecoveredStore(decoded, {
		resetStore: resetDeviceStores,
		createWriter: createStoreRestoreWriter,
		verifyHealth: checkDeviceStores
	});
}

/** Recovery start-fresh: fresh empty stores that still open. */
export async function startFreshOnDevice(): Promise<StoreHealth> {
	const { startFreshStore } = await import('./recovery');
	return startFreshStore({ resetStore: resetDeviceStores, verifyHealth: checkDeviceStores });
}

/** Rest-timer localStorage keys on this device (danger-zone count). */
export function restTimerKeyCount(): number {
	try {
		return restTimerStorageKeys(window.localStorage).length;
	} catch {
		return 0;
	}
}

function clearRestTimerKeysOnDevice(): number {
	try {
		return clearRestTimerKeys(window.localStorage);
	} catch {
		return 0;
	}
}

/** The sync outbox arrives with server sync (M6); no outbox store exists
 * yet. Clearing it when present keeps delete-everything complete the day
 * M6 adds the store, without inventing one now. */
export async function clearOutboxIfPresent(): Promise<boolean> {
	const raw = await databaseReady();
	if (!raw.objectStoreNames.contains('outbox')) return false;
	await new Promise<void>((resolve, reject) => {
		const tx = raw.transaction('outbox', 'readwrite');
		tx.oncomplete = () => resolve();
		tx.onerror = () =>
			reject(tx.error ?? new Error('[kirifina-db] clearing the outbox failed'));
		tx.objectStore('outbox').clear();
	});
	return true;
}

/** Delete everything on this device (local path). */
export async function purgeEverythingOnDevice(): Promise<DeleteEverythingReport> {
	// M6 server branch: no server settings exist yet, so no server is
	// connected and the local purge is the whole flow. When M6 adds a
	// server connection, pass its state as serverConnected; purge.ts then
	// refuses until the push-tombstones-then-purge branch lands there.
	return deleteEverything({
		stores: CLEARERS,
		clearMedia: clearAllMedia,
		clearRestTimerKeys: clearRestTimerKeysOnDevice,
		clearOutbox: clearOutboxIfPresent,
		// wger is optional and device-local: its cached pictures and saved key
		// are erased with everything else, never synced. Both modules load on
		// demand so the optional source stays out of the startup shell.
		clearWger: async () => {
			const { clearAllWgerCache } = await import('../wger/cache-store');
			await clearAllWgerCache();
		},
		removeWgerKey: async () => {
			const { getWgerProviderStore } = await import('../ai/secure-key-store');
			await getWgerProviderStore().remove();
		},
		serverConnected: false
	});
}
