import type { PullResponse, PushResponse, ServerRecord, SyncRecord } from '@kirifina/shared';
import {
	classifySyncRecord
} from './entities';
import {
	nextSequenceAfterPull,
	planPullApplication,
	planPushVerdicts,
	type ConflictEntry,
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
	clearOutbox(ids: readonly string[]): Promise<void>;
	saveConflicts(conflicts: readonly ConflictEntry[]): Promise<void>;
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
			const plan = planPushVerdicts(records, response, localById, ports.nowIso());
			accepted += plan.accepted.length;
			conflicts += plan.conflicts.length;
			unverdicted += plan.unverdictedIds.length;
			if (plan.clearOutboxIds.length > 0) await ports.clearOutbox(plan.clearOutboxIds);
			if (plan.conflicts.length > 0) {
				await ports.saveConflicts(plan.conflicts);
				conflictsStored.push(...plan.conflicts);
			}
		}

		/* Pull phase: changes after the last seen sequence, in order.
		   Pending ids are re-read so just-accepted writes are judged
		   against the fresh outbox, and stored conflicts (including
		   the ones from this push) protect divergent local copies. */
		const since = await ports.getSequence();
		const pullResponse = await ports.client.pull(since);
		const changes: ServerRecord[] = pullResponse.changes;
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
		if (plan.clearOutboxIds.length > 0) await ports.clearOutbox(plan.clearOutboxIds);
		const sequence = nextSequenceAfterPull(since, pullResponse.nextSequence);
		await ports.setSequence(sequence);

		return {
			status: 'synced',
			pushed,
			accepted,
			conflicts,
			unverdicted,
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
			sequence: await ports.getSequence().catch(() => 0)
		};
	}
}
