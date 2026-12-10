import type { PushResponse, ServerRecord, SyncRecord } from '@kirifina/shared';
import type { StoreName } from '../data/db';
import { classifySyncRecord, type SyncEntityKind } from './entities';

/**
 * Pure sync merge logic (M6-T2): no IndexedDB, no fetch, no DOM, so the
 * verdict rules are unit-testable with fixtures and reusable by the
 * engine ports in engine.ts.
 *
 * The server applies the authoritative conflict rule (an advancing
 * write must be the immediate successor of the stored version; see
 * apps/server/src/sync.ts). This module decides only what the client
 * does with the verdicts it was given:
 *
 * - accepted push  -> clear the outbox entry. The pull cursor never
 *   advances from a push verdict: other changes may hold lower
 *   sequences the client has not pulled yet.
 * - rejected push  -> keep the local record exactly as it is, clear the
 *   outbox entry for that write, and store the server version as a
 *   conflict for one-tap resolution in Settings. Resolving a conflict
 *   is a new versioned write, never an in-place overwrite.
 * - pull           -> apply a server record unless the local copy is
 *   identical (idempotent replay), already has an unresolved conflict,
 *   has an unsynced outbox write the server has not judged yet, or is
 *   ahead of the server version. Tombstones follow the same version
 *   rule, so a newer edit resurrects and a newer tombstone deletes.
 */

export interface OutboxEntry {
	recordId: string;
	entity: SyncEntityKind;
	storeName: StoreName;
	version: number;
	queuedAt: string;
}

export interface ConflictEntry {
	recordId: string;
	entity: SyncEntityKind;
	storeName: StoreName;
	localRecord: SyncRecord;
	serverRecord: SyncRecord;
	serverSequence: number;
	detectedAt: string;
}

export function canonicalJson(value: unknown): string {
	if (Array.isArray(value)) {
		return '[' + value.map(canonicalJson).join(',') + ']';
	}
	if (value !== null && typeof value === 'object') {
		const entries = Object.entries(value as Record<string, unknown>)
			.filter(([, entry]) => entry !== undefined)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
		return (
			'{' +
			entries.map(([key, entry]) => JSON.stringify(key) + ':' + canonicalJson(entry)).join(',') +
			'}'
	);
	}
	return JSON.stringify(value) ?? 'null';
}

export function syncRecordsEqual(a: SyncRecord, b: SyncRecord): boolean {
	return canonicalJson(a) === canonicalJson(b);
}

/* One conditional outbox clear: delete the entry for this record
   only when the stored entry still carries this store and version,
   so an edit queued during the round trip is never deleted with the
   entry it replaced. */
export interface OutboxClear {
	recordId: string;
	storeName: StoreName;
	version: number;
}

export interface PushVerdictPlan {
	/* Conditional outbox clears (accepted, conflicted and rejected
	   writes), each carrying the pushed store + version it judged. */
	clearOutbox: OutboxClear[];
	/* Server versions to store as conflicts, keyed by record. */
	conflicts: ConflictEntry[];
	/* Accepted entries with their server sequence, for reporting only.
	   The pull cursor must not advance from these (see module header). */
	accepted: { id: string; version: number; sequence: number }[];
	/* Pushed ids the server rejected without a server record
	   (foreign-owned, cross-kind, or unclassifiable). Their outbox
	   entries are cleared like other judged writes, so they are not
	   retried forever. */
	rejectedIds: string[];
	/* Pushed ids the server neither accepted, conflicted nor
	   rejected. Their outbox entries are kept, because no verdict
	   was observed. */
	unverdictedIds: string[];
}

/**
 * Apply one push response to the pushed batch. localById is the
 * current local copy per record id (it may have advanced past the
 * pushed version if the user kept editing during the round trip; the
 * conflict then shows the current local values).
 */
export function planPushVerdicts(
	pushed: readonly SyncRecord[],
	response: PushResponse,
	localById: ReadonlyMap<string, SyncRecord>,
	nowIso: string
): PushVerdictPlan {
	const acceptedIds = new Set(response.acceptedIds);
	const conflictIds = new Set(response.conflicts.map((conflict) => conflict.id));
	const rejectedIds = response.rejected
		.map((entry) => entry.id)
		.filter((id) => pushed.some((record) => record.id === id));
	const rejectedIdSet = new Set(rejectedIds);
	const pushedIds = new Set(pushed.map((record) => record.id));

	// Conditional clears carry the pushed record's store + version:
	// the store deletes only an entry that still matches both, so an
	// edit queued during the round trip survives the verdict.
	const clearById = new Map<string, OutboxClear>();
	const addClear = (id: string) => {
		if (clearById.has(id)) return;
		const record = pushed.find((r) => r.id === id);
		if (record === undefined) return;
		const classified = classifySyncRecord(record);
		if (classified === null) return;
		clearById.set(id, {
			recordId: id,
			storeName: classified.def.storeName,
			version: record.version
		});
	};
	const conflicts: ConflictEntry[] = [];
	for (const conflict of response.conflicts) {
		if (!pushedIds.has(conflict.id)) continue;
		addClear(conflict.id);
		const classified = classifySyncRecord(conflict.serverRecord.record);
		if (classified === null) continue;
		const local = localById.get(conflict.id) ?? pushed.find((r) => r.id === conflict.id);
		if (local === undefined) continue;
		conflicts.push({
			recordId: conflict.id,
			entity: classified.def.kind,
			storeName: classified.def.storeName,
			localRecord: local,
			serverRecord: classified.record,
			serverSequence: conflict.serverRecord.sequence,
			detectedAt: nowIso
		});
	}
	for (const entry of response.accepted) {
		if (pushedIds.has(entry.id)) addClear(entry.id);
	}
	for (const id of rejectedIds) addClear(id);
	const unverdictedIds = pushed
		.map((record) => record.id)
		.filter((id) => !acceptedIds.has(id) && !conflictIds.has(id) && !rejectedIdSet.has(id));

	return {
		clearOutbox: [...clearById.values()],
		conflicts,
		accepted: response.accepted.filter((entry) => pushedIds.has(entry.id)),
		rejectedIds,
		unverdictedIds
	};
}

export interface PullApplicationPlan {
	/* Server records to write into the local stores, in sequence order. */
	apply: ServerRecord[];
	/* Outbox entries proven identical to the server copy: clear them
	   conditionally (store + version of the identical server copy). */
	clearOutbox: OutboxClear[];
	/* Sequences deliberately not applied (pending local write, conflict
	   on record, local copy ahead, or unclassifiable payload). */
	skippedSequences: number[];
}

export type PullDecision =
	| 'apply'
	| 'identical'
	| 'conflict-on-record'
	| 'local-write-pending'
	| 'local-ahead'
	| 'unclassifiable';

/* Decide one pulled change against the local copy. Pure and total:
   every server record lands in exactly one branch, and only 'apply'
   may overwrite a local row. */
export function planPullChange(input: {
	server: ServerRecord;
	local: SyncRecord | null;
	hasPendingOutbox: boolean;
	hasConflict: boolean;
}): PullDecision {
	const classified = classifySyncRecord(input.server.record);
	if (classified === null) return 'unclassifiable';
	const server = classified.record;
	const local = input.local;
	if (local !== null && syncRecordsEqual(local, server)) return 'identical';
	if (input.hasConflict) return 'conflict-on-record';
	if (input.hasPendingOutbox) return 'local-write-pending';
	if (local !== null && local.version > server.version) return 'local-ahead';
	return 'apply';
}

export function planPullApplication(
	changes: readonly ServerRecord[],
	localById: ReadonlyMap<string, SyncRecord>,
	pendingOutboxIds: ReadonlySet<string>,
	conflictIds: ReadonlySet<string>
): PullApplicationPlan {
	const apply: ServerRecord[] = [];
	const clearOutbox: OutboxClear[] = [];
	const skippedSequences: number[] = [];
	const working = new Map(localById);
	for (const change of changes) {
		const decision = planPullChange({
			server: change,
			local: working.get(change.record.id) ?? null,
			hasPendingOutbox: pendingOutboxIds.has(change.record.id),
			hasConflict: conflictIds.has(change.record.id)
		});
		if (decision === 'apply') {
			apply.push(change);
			const classified = classifySyncRecord(change.record);
			if (classified !== null) working.set(change.record.id, classified.record);
		} else {
			skippedSequences.push(change.sequence);
			if (decision === 'identical') {
				const classified = classifySyncRecord(change.record);
				if (classified !== null) {
					clearOutbox.push({
						recordId: change.record.id,
						storeName: classified.def.storeName,
						version: classified.record.version
					});
				}
			}
		}
	}
	return { apply, clearOutbox, skippedSequences };
}

/* The pull cursor advances to the response's nextSequence, never
   backwards, and only from pull responses (never from push verdicts). */
export function nextSequenceAfterPull(current: number, responseNextSequence: number): number {
	return Math.max(current, responseNextSequence);
}

export type ConflictChoice = 'local' | 'server';

/* Build the new versioned write that resolves a conflict: the chosen
   side's payload as the immediate successor of the server version
   (server.version + 1) with a fresh updatedAt, so the server accepts
   it as a fast-forward even when the divergent local copy carried a
   higher version of its own. A chosen tombstone stays a tombstone; a
   chosen live record over a tombstone resurrects it. The caller
   writes it through the normal repository put, which queues the
   outbox entry for sync. */
export function resolveConflictRecord(
	conflict: Pick<ConflictEntry, 'localRecord' | 'serverRecord'>,
	choice: ConflictChoice,
	nowIso: string
): SyncRecord {
	const chosen = choice === 'local' ? conflict.localRecord : conflict.serverRecord;
	const version = conflict.serverRecord.version + 1;
	return { ...chosen, version, updatedAt: nowIso } as SyncRecord;
}

export interface FieldDifference {
	field: string;
	local: unknown;
	server: unknown;
}

/* Every field whose value differs between the local and server copies,
   sorted by field name, for the conflict list. The id never differs. */
export function diffSyncRecords(local: SyncRecord, server: SyncRecord): FieldDifference[] {
	const localFields = local as unknown as Record<string, unknown>;
	const serverFields = server as unknown as Record<string, unknown>;
	const keys = new Set([...Object.keys(localFields), ...Object.keys(serverFields)]);
	const differences: FieldDifference[] = [];
	for (const field of [...keys].sort()) {
		if (field === 'id') continue;
		if (canonicalJson(localFields[field]) === canonicalJson(serverFields[field])) continue;
		differences.push({ field, local: localFields[field], server: serverFields[field] });
	}
	return differences;
}

/* Short human label for a record in the conflict list and sync reports. */
export function summarizeSyncRecord(record: SyncRecord): string {
	const fields = record as unknown as Record<string, unknown>;
	const text = (key: string): string | null =>
		typeof fields[key] === 'string' && (fields[key] as string).length > 0
			? (fields[key] as string)
			: null;
	const classified = classifySyncRecord(record);
	const kind = classified?.def.kind ?? 'record';
	const title =
		text('title') ?? text('name') ?? text('displayName') ?? text('text') ?? text('kind');
	const deleted = record.deletedAt !== null ? ' (deleted)' : '';
	if (title !== null) return title + deleted;
	const date = text('date');
	if (date !== null) return kind + ' on ' + date + deleted;
	return kind + deleted;
}

/* Exponential retry delay for a failed sync attempt: 1s, 2s, 4s, capped
   at 60s, plus up to 25% deterministic jitter from the injected value in
   [0, 1). Pure so the backoff schedule is testable without timers. */
/* ------------------------------------------------------------------ */
/* Account scoping (server + accountId). Sync state is scoped to one
   server and one account: signing in as a different account on the
   same device must reset the pull cursor, conflicts and outbox, and
   must never auto-backfill records that were synced (or queued)
   under the previous account. The scope key is serverUrl|accountId;
   the legacy pre-scoping marker was serverUrl|email, which is still
   honoured so an upgrade does not wipe or re-backfill spuriously. */

export type AccountScopeAction = 'same' | 'first' | 'switch';

export interface AccountScopeDecision {
	action: AccountScopeAction;
	/* serverUrl|accountId for the signed-in account. */
	scope: string;
	/* True when this is a different account than the stored one (or a
	   legacy stored email for a different account): the caller clears
	   the outbox and conflicts and resets the cursor. */
	clearSyncState: boolean;
	/* True only when no account was scoped before on this server and
	   the first-connect backfill has not already run for this account:
	   the caller may queue existing local records once. A switch never
	   backfills another account's records. */
	allowBackfill: boolean;
}

export function decideAccountScope(input: {
	storedScope: string | null;
	storedEmail: string | null;
	serverUrl: string;
	accountId: string;
	email: string;
	backfilledFor: string | null;
}): AccountScopeDecision {
	const scope = input.serverUrl + '|' + input.accountId;
	const legacyMarker = input.serverUrl + '|' + input.email;
	const alreadyBackfilled =
		input.backfilledFor === scope || input.backfilledFor === legacyMarker;
	if (input.storedScope === scope) {
		return { action: 'same', scope, clearSyncState: false, allowBackfill: !alreadyBackfilled };
	}
	if (input.storedScope === null) {
		// No scoped account yet. A legacy stored email for a different
		// account counts as a switch; the same email (or none) is the
		// first scoped sign-in on this device.
		const legacyDifferentEmail =
			input.storedEmail !== null &&
			input.storedEmail.toLowerCase() !== input.email.toLowerCase() &&
			!alreadyBackfilled;
		if (legacyDifferentEmail) {
			return { action: 'switch', scope, clearSyncState: true, allowBackfill: false };
		}
		return { action: 'first', scope, clearSyncState: false, allowBackfill: !alreadyBackfilled };
	}
	return { action: 'switch', scope, clearSyncState: true, allowBackfill: false };
}

export function syncBackoffMs(attempt: number, jitter01 = 0): number {
	const exponent = Math.max(0, Math.min(attempt, 6));
	const base = Math.min(1000 * 2 ** exponent, 60_000);
	const jitter = Math.max(0, Math.min(jitter01, 0.999)) * base * 0.25;
	return Math.round(base + jitter);
}
