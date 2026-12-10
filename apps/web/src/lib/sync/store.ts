import type { ServerRecord, SyncRecord } from '@kirifina/shared';
import { getStore, idbRequest, transactStores, type StoreName } from '../data/db';
import {
	aiPlanDrafts as aiPlanDraftsRepo,
	bodyRecords as bodyRecordsRepo,
	customExercises as customExercisesRepo,
	journalEntries as journalEntriesRepo,
	photos as photosRepo,
	places as placesRepo,
	profiles as profilesRepo,
	routineDays as routineDaysRepo,
	routineExercises as routineExercisesRepo,
	routines as routinesRepo,
	sets as setsRepo,
	workouts as workoutsRepo,
	type SyncRepository
} from '../data/repository';
import { classifySyncRecord, entityDefForStore, SYNC_ENTITIES } from './entities';
import {
	appendOutboxEntry,
	createQueueId,
	decideAccountScope,
	outboxRowEntries,
	removeOutboxEntries,
	type AccountScopeDecision,
	type ConflictEntry,
	type OutboxClear,
	type OutboxEntry,
	type StoredOutboxRow
} from './merge';

/**
 * IndexedDB wiring for sync (M6-T2): the outbox, conflicts and syncState
 * stores, plus record reads/writes through the repositories. Screens
 * and the engine trigger go through here; the pure verdict logic in
 * merge.ts and the transport in server-client.ts never touch IndexedDB.
 *
 * syncState keys: serverUrl (normalized origin), lastSequence (pull
 * cursor), signedInEmail (last observed account, display only — the
 * session cookie is the authority and is re-checked with the server),
 * backfilledFor (serverUrl + email the first-connect backfill ran for).
 */

export interface SyncSettings {
	serverUrl: string | null;
	lastSequence: number;
	signedInEmail: string | null;
	/* Account id the sync state is scoped to (with serverUrl), or null
	   before the first scoped sign-in on this device. */
	accountId: string | null;
	/* serverUrl|accountId key scope, or null. */
	accountScope: string | null;
	backfilledFor: string | null;
}

interface SyncStateRow {
	key: string;
	value: unknown;
}

type SyncStoreName = (typeof SYNC_ENTITIES)[number]['storeName'];

/* Exhaustive over SYNC_ENTITIES by construction: Record<SyncStoreName, ...>
   is a compile-time error if a sync entity's store (places included) is
   missing here, so pulled places can never be silently dropped again. */
const REPOSITORIES: Record<SyncStoreName, SyncRepository<never>> = {
	workouts: workoutsRepo as unknown as SyncRepository<never>,
	sets: setsRepo as unknown as SyncRepository<never>,
	routines: routinesRepo as unknown as SyncRepository<never>,
	routineDays: routineDaysRepo as unknown as SyncRepository<never>,
	routineExercises: routineExercisesRepo as unknown as SyncRepository<never>,
	customExercises: customExercisesRepo as unknown as SyncRepository<never>,
	bodyRecords: bodyRecordsRepo as unknown as SyncRepository<never>,
	photos: photosRepo as unknown as SyncRepository<never>,
	journalEntries: journalEntriesRepo as unknown as SyncRepository<never>,
	places: placesRepo as unknown as SyncRepository<never>,
	profiles: profilesRepo as unknown as SyncRepository<never>,
	aiPlanDrafts: aiPlanDraftsRepo as unknown as SyncRepository<never>
};

export function syncRepositoryForStore(storeName: StoreName): SyncRepository<never> | null {
	return (REPOSITORIES as Partial<Record<StoreName, SyncRepository<never>>>)[storeName] ?? null;
}

async function readStateValue(key: string): Promise<unknown> {
	const store = getStore<SyncStateRow>('syncState');
	const row = await store.get(key);
	return row?.value ?? null;
}

async function writeStateValue(key: string, value: unknown): Promise<void> {
	await getStore<SyncStateRow>('syncState').put({ key, value });
}

export async function loadSyncSettings(): Promise<SyncSettings> {
	const [serverUrl, lastSequence, signedInEmail, accountId, accountScope, backfilledFor] =
		await Promise.all([
			readStateValue('serverUrl'),
			readStateValue('lastSequence'),
			readStateValue('signedInEmail'),
			readStateValue('accountId'),
			readStateValue('accountScope'),
			readStateValue('backfilledFor')
		]);
	return {
		serverUrl: typeof serverUrl === 'string' && serverUrl.length > 0 ? serverUrl : null,
		lastSequence:
			typeof lastSequence === 'number' && Number.isInteger(lastSequence) && lastSequence >= 0
				? lastSequence
				: 0,
		signedInEmail:
			typeof signedInEmail === 'string' && signedInEmail.length > 0 ? signedInEmail : null,
		accountId: typeof accountId === 'string' && accountId.length > 0 ? accountId : null,
		accountScope: typeof accountScope === 'string' && accountScope.length > 0 ? accountScope : null,
		backfilledFor: typeof backfilledFor === 'string' ? backfilledFor : null
	};
}

export async function saveServerUrl(url: string | null): Promise<void> {
	await writeStateValue('serverUrl', url);
}

export async function saveLastSequence(sequence: number): Promise<void> {
	await writeStateValue('lastSequence', sequence);
}

export async function saveSignedInEmail(email: string | null): Promise<void> {
	await writeStateValue('signedInEmail', email);
}

export async function saveBackfilledFor(value: string | null): Promise<void> {
	await writeStateValue('backfilledFor', value);
}

/** Reset all scoped sync state (used when the server URL changes):
 * pull cursor, conflicts, outbox entries queued for the old server,
 * the account scope and the backfill marker. Local records stay on
 * the device; the first-connection backfill on the new server
 * re-queues them under the new account. */
export async function resetSequenceAndConflicts(): Promise<void> {
	await saveLastSequence(0);
	await getStore<ConflictEntry>('conflicts').clear();
	await getStore<OutboxEntry>('outbox').clear();
	await writeStateValue('accountId', null);
	await writeStateValue('accountScope', null);
	await writeStateValue('backfilledFor', null);
}

/** Scope sync state to serverUrl + accountId. On an account switch
 * the previous account's outbox and conflicts are cleared, the pull
 * cursor resets, and the backfill marker is set for the new scope
 * without queueing anything, so another account's records are never
 * auto-backfilled into this account. Returns the scope decision;
 * callers backfill only when it allows it. */
export async function ensureAccountScope(
	serverUrl: string,
	accountId: string,
	email: string
): Promise<AccountScopeDecision> {
	const settings = await loadSyncSettings();
	const decision = decideAccountScope({
		storedScope: settings.accountScope,
		storedEmail: settings.signedInEmail,
		serverUrl,
		accountId,
		email,
		backfilledFor: settings.backfilledFor
	});
	if (decision.clearSyncState) {
		await getStore<OutboxEntry>('outbox').clear();
		await getStore<ConflictEntry>('conflicts').clear();
		await saveLastSequence(0);
		await saveBackfilledFor(decision.scope);
	}
	await writeStateValue('accountId', accountId);
	await writeStateValue('accountScope', decision.scope);
	await writeStateValue('signedInEmail', email);
	return decision;
}

export async function listOutbox(): Promise<OutboxEntry[]> {
	const rows = await getStore<StoredOutboxRow>('outbox').getAll();
	const entries: OutboxEntry[] = [];
	for (const row of rows) {
		if (row === null || typeof row !== 'object' || typeof row.recordId !== 'string') continue;
		for (const entry of outboxRowEntries(row)) {
			if (typeof entry.queueId !== 'string' || entry.queueId.length === 0) continue;
			if (typeof entry.recordId !== 'string') continue;
			if (typeof entry.version !== 'number') continue;
			if (entityDefForStore(entry.storeName) === null) continue;
			entries.push(entry);
		}
	}
	return entries;
}

export async function outboxCount(): Promise<number> {
	return (await listOutbox()).length;
}

function groupClearsByRecord(clears: readonly OutboxClear[]): Map<string, Set<string>> {
	const grouped = new Map<string, Set<string>>();
	for (const clear of clears) {
		const queueIds = grouped.get(clear.recordId) ?? new Set<string>();
		queueIds.add(clear.queueId);
		grouped.set(clear.recordId, queueIds);
	}
	return grouped;
}

/** Conditional outbox clears in ONE IndexedDB transaction: only
 * the entry carrying each clear's exact queue token is removed,
 * so an entry appended during the round trip (another token, even
 * for the same record at the same version) is never deleted with
 * the entries this round judged. */
export async function clearOutboxEntries(clears: readonly OutboxClear[]): Promise<void> {
	if (clears.length === 0) return;
	const grouped = groupClearsByRecord(clears);
	await transactStores(
		['outbox'],
		'readwrite',
		async (tx) => {
			const store = tx.objectStore('outbox');
			for (const [recordId, queueIds] of grouped) {
				const row = (await idbRequest(store.get(recordId))) as StoredOutboxRow | undefined;
				const updated = removeOutboxEntries(row, queueIds);
				if (updated === null) await idbRequest(store.delete(recordId));
				else await idbRequest(store.put(updated));
			}
		},
		async () => {
			const store = getStore<StoredOutboxRow>('outbox');
			for (const [recordId, queueIds] of grouped) {
				const updated = removeOutboxEntries(await store.get(recordId), queueIds);
				if (updated === null) await store.delete(recordId);
				else await store.put(updated);
			}
		}
	);
}

/** Save conflicts and clear judged outbox entries in ONE IndexedDB
 * transaction, conflicts written first: a crash between the two
 * steps can no longer strand a rejected edit with no outbox entry
 * and no conflict. */
export async function saveConflictsAndClearOutbox(
	conflicts: readonly ConflictEntry[],
	clears: readonly OutboxClear[]
): Promise<void> {
	if (conflicts.length === 0 && clears.length === 0) return;
	const grouped = groupClearsByRecord(clears);
	await transactStores(
		['conflicts', 'outbox'],
		'readwrite',
		async (tx) => {
			const conflictStore = tx.objectStore('conflicts');
			for (const conflict of conflicts) await idbRequest(conflictStore.put(conflict));
			const outboxStore = tx.objectStore('outbox');
			for (const [recordId, queueIds] of grouped) {
				const row = (await idbRequest(outboxStore.get(recordId))) as StoredOutboxRow | undefined;
				const updated = removeOutboxEntries(row, queueIds);
				if (updated === null) await idbRequest(outboxStore.delete(recordId));
				else await idbRequest(outboxStore.put(updated));
			}
		},
		async () => {
			await saveConflicts(conflicts);
			await clearOutboxEntries(clears);
		}
	);
}
/** Current local copies for sync reads: validated through each record's
 * shared schema (via its repository get), tombstones included. Missing
 * or corrupt rows are absent from the map, never guessed at. Lookups
 * are point gets per store, never full-store scans: a sync batch must
 * stay cheap even with a large local history. */
export async function getLocalSyncRecords(
	ids: readonly string[]
): Promise<Map<string, SyncRecord>> {
	const byId = new Map<string, SyncRecord>();
	if (ids.length === 0) return byId;
	const wanted = [...new Set(ids)];
	await Promise.all(
		SYNC_ENTITIES.map(async (def) => {
			const repo = REPOSITORIES[def.storeName];
			if (repo === undefined) return;
			for (const recordId of wanted) {
				if (byId.has(recordId)) continue;
				const record = await repo.get(recordId);
				if (record !== null) byId.set(recordId, record as unknown as SyncRecord);
			}
		})
	);
	return byId;
}

export async function listConflicts(): Promise<ConflictEntry[]> {
	const rows = await getStore<ConflictEntry>('conflicts').getAll();
	const valid: ConflictEntry[] = [];
	for (const row of rows) {
		if (row === null || typeof row !== 'object' || typeof row.recordId !== 'string') continue;
		const local = classifySyncRecord(row.localRecord);
		const server = classifySyncRecord(row.serverRecord);
		if (local === null || server === null) continue;
		valid.push({
			recordId: row.recordId,
			entity: server.def.kind,
			storeName: server.def.storeName,
			localRecord: local.record,
			serverRecord: server.record,
			serverSequence: typeof row.serverSequence === 'number' ? row.serverSequence : 0,
			detectedAt: typeof row.detectedAt === 'string' ? row.detectedAt : ''
		});
	}
	return valid.sort((a, b) => (a.detectedAt < b.detectedAt ? -1 : 1));
}

export async function saveConflicts(conflicts: readonly ConflictEntry[]): Promise<void> {
	const store = getStore<ConflictEntry>('conflicts');
	for (const conflict of conflicts) {
		await store.put(conflict);
	}
}

export async function deleteConflict(recordId: string): Promise<void> {
	await getStore<ConflictEntry>('conflicts').delete(recordId);
}

export async function listConflictIds(): Promise<Set<string>> {
	return new Set((await listConflicts()).map((conflict) => conflict.recordId));
}

/** Apply pulled server records through the repositories' server path:
 * validated, written locally, and deliberately NOT queued in the
 * outbox (the server already has them). Returns the sequences
 * actually written: a record the repository refused because a
 * local edit raced the pull is missing from the list, so the
 * engine never advances its cursor past it. */
export async function applyServerRecords(records: readonly ServerRecord[]): Promise<number[]> {
	const appliedSequences: number[] = [];
	for (const serverRecord of records) {
		const classified = classifySyncRecord(serverRecord.record);
		if (classified === null) continue;
		const repo = (
			REPOSITORIES as Partial<Record<StoreName, SyncRepository<never>>>
		)[classified.def.storeName];
		if (repo === undefined) continue;
		const result = await repo.putFromServer(classified.record as never);
		if (result.applied) appliedSequences.push(serverRecord.sequence);
	}
	return appliedSequences;
}

/** First-connect backfill: queue every existing local record (including
 * tombstones) that is not already in the outbox, so history created
 * before a server was connected uploads on the first sync. Idempotent:
 * entries already queued keep their place, and the server treats a
 * replayed identical record as an accepted no-op. Returns how many
 * entries were newly queued. */
export async function backfillOutbox(): Promise<number> {
	const existing = new Set((await listOutbox()).map((entry) => entry.recordId));
	const queuedAt = new Date().toISOString();
	const appends: OutboxEntry[] = [];
	for (const def of SYNC_ENTITIES) {
		const repo = REPOSITORIES[def.storeName];
		if (repo === undefined) continue;
		const { records } = await repo.listAll();
		for (const record of records) {
			const candidate = record as unknown as SyncRecord;
			if (existing.has(candidate.id)) continue;
			const classified = classifySyncRecord(candidate);
			if (classified === null || classified.def.storeName !== def.storeName) continue;
			appends.push({
				queueId: createQueueId(),
				recordId: candidate.id,
				entity: def.kind,
				storeName: def.storeName,
				version: candidate.version,
				queuedAt,
				record: classified.record
			});
		}
	}
	if (appends.length === 0) return 0;
	await transactStores(
		['outbox'],
		'readwrite',
		async (tx) => {
			const store = tx.objectStore('outbox');
			for (const entry of appends) {
				const row = (await idbRequest(store.get(entry.recordId))) as StoredOutboxRow | undefined;
				await idbRequest(store.put(appendOutboxEntry(row, entry)));
			}
		},
		async () => {
			const store = getStore<StoredOutboxRow>('outbox');
			for (const entry of appends) {
				await store.put(appendOutboxEntry(await store.get(entry.recordId), entry));
			}
		}
	);
	return appends.length;
}
