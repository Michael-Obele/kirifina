import type {
	PushAccepted,
	PushConflict,
	PushRejected,
	PushResponse,
	ServerRecord,
	SyncRecord
} from '@kirifina/shared';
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
 * - The outbox is append-only: one entry (unique queueId plus the
 *   record snapshot as written) per local mutation, replayed per
 *   record in version order, so a second offline edit of an
 *   already-synced record arrives as the immediate successor of
 *   the first instead of skipping a version at the server.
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

/* One queued mutation, appended per local write and never
   coalesced away: two offline edits of one record queue two
   entries, each carrying the record snapshot as written, so the
   engine replays them in version order and every entry is the
   immediate successor of the version before it at the server.
   queueId is the unique token every conditional clear matches on
   (never store + version alone: another tab's same-version edit
   carries a different token and must survive this entry's clear).
   `record` is present on every entry queued by current code; it
   is absent only on legacy rows written before append-only
   queueing, whose snapshot is the current local copy. */
export interface OutboxEntry {
	queueId: string;
	recordId: string;
	entity: SyncEntityKind;
	storeName: StoreName;
	version: number;
	queuedAt: string;
	record?: SyncRecord;
}

/* The stored outbox row: one row per record holding its appended
   queue entries in append order. (Pre-append-only rows stored the
   four legacy fields below directly on the row; outboxRowEntries
   reads those as a single synthesized entry so an upgrade loses
   no queued write.) */
export interface StoredOutboxRow {
	recordId: string;
	entries?: OutboxEntry[];
	entity?: SyncEntityKind;
	storeName?: StoreName;
	version?: number;
	queuedAt?: string;
}

/** Unique queue token for one appended outbox entry. */
export function createQueueId(): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return crypto.randomUUID();
	}
	return (
		'q-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '-' + Math.random().toString(36).slice(2)
	);
}

/** Flatten one stored row to its queue entries (legacy rows become
 * one synthesized entry with a deterministic token). */
export function outboxRowEntries(row: StoredOutboxRow | undefined | null): OutboxEntry[] {
	if (row === undefined || row === null) return [];
	if (Array.isArray(row.entries)) return [...row.entries];
	if (
		typeof row.recordId === 'string' &&
		typeof row.entity === 'string' &&
		typeof row.storeName === 'string' &&
		typeof row.version === 'number' &&
		typeof row.queuedAt === 'string'
	) {
		return [
			{
				queueId: 'legacy:' + row.recordId + ':' + String(row.version),
				recordId: row.recordId,
				entity: row.entity,
				storeName: row.storeName,
				version: row.version,
				queuedAt: row.queuedAt
			}
		];
	}
	return [];
}

/** Append one entry to a stored row (read-modify-write inside the
 * caller's transaction). Appending an already-queued token is a
 * no-op, so a retried write never duplicates its entry. */
export function appendOutboxEntry(
	row: StoredOutboxRow | undefined | null,
	entry: OutboxEntry
): StoredOutboxRow {
	const existing = outboxRowEntries(row).filter((queued) => queued.queueId !== entry.queueId);
	return { recordId: entry.recordId, entries: [...existing, entry] };
}

/** Remove exactly the entries with these queue tokens from a row;
 * null when nothing remains (the row itself is deleted). */
export function removeOutboxEntries(
	row: StoredOutboxRow | undefined | null,
	queueIds: ReadonlySet<string>
): StoredOutboxRow | null {
	const remaining = outboxRowEntries(row).filter((entry) => !queueIds.has(entry.queueId));
	if (remaining.length === 0) return null;
	return { recordId: remaining[0]?.recordId ?? row?.recordId ?? '', entries: remaining };
}

/** Replay order for queued entries: queuedAt order overall, with
 * each record's own entries reordered into ascending version
 * order in the slots that record already occupies, so a record's
 * mutations always replay earliest-first even when timestamps
 * tie or the device clock moved between edits. */
export function orderOutboxEntries(entries: readonly OutboxEntry[]): OutboxEntry[] {
	const sorted = [...entries].sort((a, b) =>
		a.queuedAt < b.queuedAt ? -1 : a.queuedAt > b.queuedAt ? 1 : 0
	);
	const byRecord = new Map<string, OutboxEntry[]>();
	for (const entry of sorted) {
		const list = byRecord.get(entry.recordId) ?? [];
		list.push(entry);
		byRecord.set(entry.recordId, list);
	}
	for (const list of byRecord.values()) {
		list.sort((a, b) => a.version - b.version);
	}
	const positions = new Map<string, number>();
	return sorted.map((entry) => {
		const index = positions.get(entry.recordId) ?? 0;
		positions.set(entry.recordId, index + 1);
		return byRecord.get(entry.recordId)?.[index] ?? entry;
	});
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

/* One conditional outbox clear: delete only the entry carrying
   this exact queue token, so an edit queued during the round trip
   (a different token, even at the same version from another tab)
   is never deleted with the entry it replaced. */
export interface OutboxClear {
	queueId: string;
	recordId: string;
	storeName: StoreName;
	version: number;
}

export interface PushVerdictPlan {
	/* Conditional outbox clears (accepted, conflicted and rejected
	   writes), each carrying the queue token of the entry it judged. */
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
/* One pushed outbox entry together with the snapshot that was
   sent for it. Verdicts are matched back to individual entries:
   accepted verdicts carry the stored version, so several entries
   for one record in a single batch each clear by their own queue
   token instead of collapsing to one clear per record. */
export interface PushedOutboxEntry {
	entry: OutboxEntry;
	record: SyncRecord;
}

export function planPushVerdicts(
	pushed: readonly PushedOutboxEntry[],
	response: PushResponse,
	localById: ReadonlyMap<string, SyncRecord>,
	nowIso: string
): PushVerdictPlan {
	const pushedIds = new Set(pushed.map((item) => item.record.id));
	const acceptedById = new Map<string, PushAccepted[]>();
	for (const entry of response.accepted) {
		if (!pushedIds.has(entry.id)) continue;
		const queue = acceptedById.get(entry.id) ?? [];
		queue.push(entry);
		acceptedById.set(entry.id, queue);
	}
	const conflictsByIdQueue = new Map<string, PushConflict[]>();
	for (const conflict of response.conflicts) {
		if (!pushedIds.has(conflict.id)) continue;
		const queue = conflictsByIdQueue.get(conflict.id) ?? [];
		queue.push(conflict);
		conflictsByIdQueue.set(conflict.id, queue);
	}
	const rejectedById = new Map<string, PushRejected[]>();
	for (const rejected of response.rejected) {
		if (!pushedIds.has(rejected.id)) continue;
		const queue = rejectedById.get(rejected.id) ?? [];
		queue.push(rejected);
		rejectedById.set(rejected.id, queue);
	}

	const clearOutbox: OutboxClear[] = [];
	const conflictsByRecordId = new Map<string, ConflictEntry>();
	const accepted: PushAccepted[] = [];
	const rejectedIds: string[] = [];
	const rejectedIdSet = new Set<string>();
	const unverdictedIds: string[] = [];
	const unverdictedIdSet = new Set<string>();
	const addClear = (item: PushedOutboxEntry) => {
		clearOutbox.push({
			queueId: item.entry.queueId,
			recordId: item.record.id,
			storeName: item.entry.storeName,
			version: item.record.version
		});
	};

	for (const item of pushed) {
		const { entry, record } = item;
		const acceptedQueue = acceptedById.get(record.id) ?? [];
		const acceptedIndex = acceptedQueue.findIndex((verdict) => verdict.version === record.version);
		if (acceptedIndex >= 0) {
			const [matched] = acceptedQueue.splice(acceptedIndex, 1);
			if (matched !== undefined) accepted.push(matched);
			addClear(item);
			continue;
		}
		const conflictQueue = conflictsByIdQueue.get(record.id) ?? [];
		const conflict = conflictQueue.shift();
		if (conflict !== undefined) {
			addClear(item);
			const classified = classifySyncRecord(conflict.serverRecord.record);
			if (classified !== null) {
				const local = localById.get(conflict.id) ?? record;
				conflictsByRecordId.set(conflict.id, {
					recordId: conflict.id,
					entity: classified.def.kind,
					storeName: classified.def.storeName,
					localRecord: local,
					serverRecord: classified.record,
					serverSequence: conflict.serverRecord.sequence,
					detectedAt: nowIso
				});
			}
			continue;
		}
		const rejectedQueue = rejectedById.get(record.id) ?? [];
		if (rejectedQueue.shift() !== undefined) {
			addClear(item);
			if (!rejectedIdSet.has(record.id)) {
				rejectedIdSet.add(record.id);
				rejectedIds.push(record.id);
			}
			continue;
		}
		void entry;
		if (!unverdictedIdSet.has(record.id)) {
			unverdictedIdSet.add(record.id);
			unverdictedIds.push(record.id);
		}
	}

	return {
		clearOutbox,
		conflicts: [...conflictsByRecordId.values()],
		accepted,
		rejectedIds,
		unverdictedIds
	};
}
export interface PullApplicationPlan {
	/* Server records to write into the local stores, in sequence order. */
	apply: ServerRecord[];
	/* Outbox entries proven identical to the server copy: clear
	   exactly those queue tokens. */
	clearOutbox: OutboxClear[];
	/* Sequences whose server copy is already the local copy:
	   safe for the pull cursor to advance past. */
	identicalSequences: number[];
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
	pendingEntries: readonly OutboxEntry[],
	conflictIds: ReadonlySet<string>
): PullApplicationPlan {
	const apply: ServerRecord[] = [];
	const clearOutbox: OutboxClear[] = [];
	const clearedQueueIds = new Set<string>();
	const identicalSequences: number[] = [];
	const skippedSequences: number[] = [];
	const pendingIds = new Set(pendingEntries.map((entry) => entry.recordId));
	const working = new Map(localById);
	for (const change of changes) {
		const decision = planPullChange({
			server: change,
			local: working.get(change.record.id) ?? null,
			hasPendingOutbox: pendingIds.has(change.record.id),
			hasConflict: conflictIds.has(change.record.id)
		});
		if (decision === 'apply') {
			apply.push(change);
			const classified = classifySyncRecord(change.record);
			if (classified !== null) working.set(change.record.id, classified.record);
		} else {
			skippedSequences.push(change.sequence);
			if (decision === 'identical') {
				identicalSequences.push(change.sequence);
				const classified = classifySyncRecord(change.record);
				if (classified !== null) {
					for (const entry of pendingEntries) {
						if (entry.recordId !== change.record.id || clearedQueueIds.has(entry.queueId)) continue;
						const proven =
							entry.record !== undefined
								? syncRecordsEqual(entry.record, classified.record)
								: entry.version === classified.record.version;
						if (!proven) continue;
						clearedQueueIds.add(entry.queueId);
						clearOutbox.push({
							queueId: entry.queueId,
							recordId: change.record.id,
							storeName: classified.def.storeName,
							version: classified.record.version
						});
					}
				}
			}
		}
	}
	return { apply, clearOutbox, identicalSequences, skippedSequences };
}

/* The furthest sequence the pull cursor may advance to: walk the
   pulled changes in order and stop at the first sequence that was
   neither applied nor already identical locally. Later changes may
   already be applied locally; the cursor simply stays behind the
   blocker, so the next pull re-reads from there (applied changes
   then read back as identical) instead of stranding a server
   version past the cursor forever. */
export function nextSafePullSequence(
	since: number,
	changes: readonly ServerRecord[],
	safeSequences: ReadonlySet<number>
): number {
	let cursor = since;
	for (const change of changes) {
		if (!safeSequences.has(change.sequence)) break;
		cursor = change.sequence;
	}
	return Math.max(cursor, since);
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
