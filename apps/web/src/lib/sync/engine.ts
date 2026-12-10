import type { PullResponse, PushResponse, ServerRecord, SyncRecord } from '@kirifina/shared';
import {
	classifySyncRecord
} from './entities';
import {
	nextSequenceAfterPull,
	planPullApplication,
	planPushVerdicts,
	type ConflictEntry,
	type OutboxClear,
	type OutboxEntry
} from './merge';
import { ServerClientError } from './server-client';

/**
 * The sync engine (M6-T2): push the outbox, apply verdicts, pull since
 * the last sequence and apply server records. All storage and network
 * access goes through SyncPorts, so the same engine drives the real
 * IndexedDB wiring in the browser and the in-memory two-client drill
 * against the real server (see the M6-T2 evidence).
 *
 * Invariants:
 * - The outbox is the only path to the server: only entries queued by
 *   local mutations (repository put/delete) are pushed.
 * - Accepted writes clear their entry; rejected writes keep the local
 *   record untouched and store the server version as a conflict.
 * - The pull cursor advances only from pull responses.
 * - Failures are returned, never thrown into a screen, and the engine
 *   itself never waits: retry timing belongs to the scheduler in
 *   wiring.ts, and logging never blocks on any of this.
 */

export interface SyncTransport {
	push(records: readonly SyncRecord[]): Promise<PushResponse>;
	pull(since: number): Promise<PullResponse>;
}

export interface SyncPorts {
	client: SyncTransport;
	listOutbox(): Promise<OutboxEntry[]>;
	/* Current local copies for the given record ids, keyed by id.
	   Missing ids (record hard-deleted locally, corrupt row) are
	   simply absent from the map. */
	getLocalRecords(ids: readonly string[]): Promise<Map<string, SyncRecord>>;
	/* Conditional clears only: an entry is deleted only when the
	   stored entry still matches the clear's store + version. */
	clearOutbox(clears: readonly OutboxClear[]): Promise<void>;
	/* Save conflicts and clear their outbox entries in ONE storage
	   transaction (conflict first), so a crash cannot strand a
	   rejected edit with neither an outbox entry nor a conflict. */
	saveConflictsAndClearOutbox(
		conflicts: readonly ConflictEntry[],
		clears: readonly OutboxClear[]
	): Promise<void>;
	/* The signed-in account id, when known: pulled records and push
	   conflicts whose ownerId differs are never applied and the pull
	   cursor never advances past them. */
	ownerId?: string | null;
	listConflictIds(): Promise<Set<string>>;
	getSequence(): Promise<number>;
	setSequence(sequence: number): Promise<void>;
	applyServerRecords(records: readonly SyncRecord[]): Promise<void>;
	nowIso(): string;
}

export type SyncStatus =
	| 'synced'
	| 'unreachable'
	| 'auth-expired'
	| 'error';

export interface SyncResult {
	status: SyncStatus;
	/* Records handed to the server in this run. */
	pushed: number;
	accepted: number;
	conflicts: number;
	/* Pushed ids with no verdict (kept in the outbox). */
	unverdicted: number;
	/* Pushed ids rejected without a server record (outbox cleared). */
	rejected: number;
	pulled: number;
	applied: number;
	sequence: number;
	message: string | null;
}

const BATCH_SIZE = 100;

function failureResult(
	status: SyncStatus,
	message: string,
	partial: Partial<SyncResult> = {}
): SyncResult {
	return {
		status,
		pushed: partial.pushed ?? 0,
		accepted: partial.accepted ?? 0,
		conflicts: partial.conflicts ?? 0,
		unverdicted: partial.unverdicted ?? 0,
		rejected: partial.rejected ?? 0,
		pulled: partial.pulled ?? 0,
		applied: partial.applied ?? 0,
		sequence: partial.sequence ?? 0,
		message
	};
}

function classifyFailure(cause: unknown): SyncResult {
	if (cause instanceof ServerClientError) {
		if (cause.unreachable) {
			return failureResult('unreachable', 'Server unreachable. Changes stay queued on this device.');
		}
		if (cause.status === 401) {
			return failureResult('auth-expired', 'Sign-in expired. Sign in again to sync; logging keeps working offline.');
		}
		return failureResult('error', cause.message);
	}
	return failureResult('error', cause instanceof Error ? cause.message : String(cause));
}

export async function runSync(ports: SyncPorts): Promise<SyncResult> {
	let pushed = 0;
	let accepted = 0;
	let conflicts = 0;
	let unverdicted = 0;
	let rejected = 0;
	const conflictsStored: ConflictEntry[] = [];

	try {
		/* Push phase: drain the outbox in queued order, in batches. The
		   record sent is the current local copy, but only when its
		   version still matches the outbox entry; a mismatch means the
		   user edited again mid-flight and the newer entry (queued by
		   that mutation) belongs to a later batch. */
		let entries = (await ports.listOutbox()).sort((a, b) =>
			a.queuedAt < b.queuedAt ? -1 : a.queuedAt > b.queuedAt ? 1 : 0
		);
		for (let offset = 0; offset < entries.length; offset += BATCH_SIZE) {
			const batch = entries.slice(offset, offset + BATCH_SIZE);
			const localById = await ports.getLocalRecords(batch.map((entry) => entry.recordId));
			const sendable: { entry: OutboxEntry; record: SyncRecord }[] = [];
			for (const entry of batch) {
				const local = localById.get(entry.recordId);
				if (local === undefined || local.version !== entry.version) continue;
				const classified = classifySyncRecord(local);
				if (classified === null || classified.def.storeName !== entry.storeName) continue;
				sendable.push({ entry, record: classified.record });
			}
			if (sendable.length === 0) continue;
			const records = sendable.map((item) => item.record);
			const response = await ports.client.push(records);
			pushed += records.length;
			// A conflict naming another account must never be stored
			// against this device's records: abort this run before
			// applying any verdict from the batch.
			if (
				ports.ownerId !== undefined &&
				ports.ownerId !== null &&
				response.conflicts.some((conflict) => conflict.serverRecord.ownerId !== ports.ownerId)
			) {
				throw new Error(
					'The server returned a conflict for a different account. Nothing was applied; sign in again and sync.'
				);
			}
			const plan = planPushVerdicts(records, response, localById, ports.nowIso());
			accepted += plan.accepted.length;
			conflicts += plan.conflicts.length;
			unverdicted += plan.unverdictedIds.length;
			rejected += plan.rejectedIds.length;
			// One storage transaction: conflicts first, then the
			// conditional outbox clears for every judged write.
			if (plan.conflicts.length > 0 || plan.clearOutbox.length > 0) {
				await ports.saveConflictsAndClearOutbox(plan.conflicts, plan.clearOutbox);
				conflictsStored.push(...plan.conflicts);
			}
		}

		/* Pull phase: changes after the last seen sequence, in order.
		   Pending ids are re-read so just-accepted writes are judged
		   against the fresh outbox, and stored conflicts (including
		   the ones from this push) protect divergent local copies. */
		const since = await ports.getSequence();
		// Pull in pages until an empty page: the server caps each
		// page, and stopping after the first page would strand the
		// rest beyond the cursor.
		const changes: ServerRecord[] = [];
		let cursor = since;
		for (;;) {
			const page = await ports.client.pull(cursor);
			if (
				ports.ownerId !== undefined &&
				ports.ownerId !== null &&
				page.changes.some((change) => change.ownerId !== ports.ownerId)
			) {
				// Foreign-owned changes: apply nothing, and never
				// advance the cursor past them.
				throw new Error(
					'The server returned records for a different account. Nothing was applied; sign in again and sync.'
				);
			}
			changes.push(...page.changes);
			const next = nextSequenceAfterPull(cursor, page.nextSequence);
			if (page.changes.length === 0 || next === cursor) {
				cursor = next;
				break;
			}
			cursor = next;
		}
		const pullResponse = { changes, nextSequence: cursor };
		const pendingIds = new Set((await ports.listOutbox()).map((entry) => entry.recordId));
		const conflictIds = await ports.listConflictIds();
		for (const conflict of conflictsStored) conflictIds.add(conflict.recordId);
		const pulledIds = [...new Set(changes.map((change) => change.record.id))];
		const localForPull = await ports.getLocalRecords(pulledIds);
		const plan = planPullApplication(changes, localForPull, pendingIds, conflictIds);
		const appliedRecords: SyncRecord[] = [];
		for (const change of plan.apply) {
			const classified = classifySyncRecord(change.record);
			if (classified !== null) appliedRecords.push(classified.record);
		}
		if (appliedRecords.length > 0) await ports.applyServerRecords(appliedRecords);
		if (plan.clearOutbox.length > 0) await ports.clearOutbox(plan.clearOutbox);
		const sequence = nextSequenceAfterPull(since, pullResponse.nextSequence);
		await ports.setSequence(sequence);

		return {
			status: 'synced',
			pushed,
			accepted,
			conflicts,
			unverdicted,
			rejected,
			pulled: changes.length,
			applied: appliedRecords.length,
			sequence,
			message: null
		};
	} catch (cause) {
		const classified = classifyFailure(cause);
		return {
			...classified,
			pushed,
			accepted,
			conflicts,
			unverdicted,
			rejected,
			sequence: await ports.getSequence().catch(() => 0)
		};
	}
}
