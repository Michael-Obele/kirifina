/**
 * Corrupt-store recovery orchestration (M5-T2). Injectable so tests can
 * drive it with a fake store: reset = delete and recreate the device
 * stores, writer = the validated restore writer, verify = the startup
 * health check.
 *
 * Order is the safety story: the caller first decodes and validates the
 * backup file (backup.ts, which writes nothing) and the user confirms;
 * only then reset to a fresh empty store, write the backup records
 * through the validated writer, and re-check health. A reset failure
 * therefore writes nothing, and a restore is only handed back as
 * recovered once the store opens again.
 */
import {
	applyRestore,
	type DecodedBackup,
	type RestoreReport,
	type RestoreWriter
} from '../backup/backup';
import type { StoreHealth } from './store-health';

export interface RecoveryDeps {
	resetStore: () => Promise<void>;
	createWriter: () => RestoreWriter;
	verifyHealth: () => Promise<StoreHealth>;
}

export interface RecoveryRestoreResult {
	report: RestoreReport;
	health: StoreHealth;
	/** True only when the store opens again AND every backup record
	 * was written (report.totalFailed === 0). A partial restore is
	 * reported with its per-record report, never as recovered: the
	 * reset already removed the old store, so claiming recovery
	 * would hide the records that did not land. */
	recovered: boolean;
}

/** Replace the unreadable store with a fresh empty one, write the
 * validated backup records into it, and verify the store opens. */
export async function restoreFromBackupIntoRecoveredStore(
	decoded: DecodedBackup,
	deps: RecoveryDeps
): Promise<RecoveryRestoreResult> {
	await deps.resetStore();
	const report = await applyRestore(decoded, deps.createWriter());
	const health = await deps.verifyHealth();
	return { report, health, recovered: health.status === 'ok' && report.totalFailed === 0 };
}

/** Start fresh: replace the unreadable store with an empty one and
 * verify it opens. The caller gates this behind the typed confirm. */
export async function startFreshStore(
	deps: Pick<RecoveryDeps, 'resetStore' | 'verifyHealth'>
): Promise<StoreHealth> {
	await deps.resetStore();
	return deps.verifyHealth();
}
