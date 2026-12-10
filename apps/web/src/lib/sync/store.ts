import type { SyncRecord } from '@kirifina/shared';
import { getStore, type StoreName } from '../data/db';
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
import type { ConflictEntry, OutboxEntry } from './merge';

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
	backfilledFor: string | null;
}

interface SyncStateRow {
	key: string;
	value: unknown;
}

const REPOSITORIES: Partial<Record<StoreName, SyncRepository<never>>> = {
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
	return REPOSITORIES[storeName] ?? null;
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
	const [serverUrl, lastSequence, signedInEmail, backfilledFor] = await Promise.all([
		readStateValue('serverUrl'),
		readStateValue('lastSequence'),
		readStateValue('signedInEmail'),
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

/** Reset the per-server pull cursor and conflicts (used when the server
 * URL changes, so one server's conflicts never render against another). */
export async function resetSequenceAndConflicts(): Promise<void> {
	await saveLastSequence(0);
	await getStore<ConflictEntry>('conflicts').clear();
}

export async function listOutbox(): Promise<OutboxEntry[]> {
	const rows = await getStore<OutboxEntry>('outbox').getAll();
	return rows.filter(
		(row) =>
			row !== null &&
			typeof row === 'object' &&
			typeof row.recordId === 'string' &&
			typeof row.version === 'number' &&
			entityDefForStore(row.storeName) !== null
	);
}

export async function outboxCount(): Promise<number> {
	return (await listOutbox()).length;
}

export async function clearOutboxEntries(ids: readonly string[]): Promise<void> {
	if (ids.length === 0) return;
	const store = getStore<OutboxEntry>('outbox');
	for (const id of ids) {
		await store.delete(id);
	}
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
 * outbox (the server already has them). */
export async function applyServerRecords(records: readonly SyncRecord[]): Promise<void> {
	for (const record of records) {
		const classified = classifySyncRecord(record);
		if (classified === null) continue;
		const repo = REPOSITORIES[classified.def.storeName];
		if (repo === undefined) continue;
		await repo.putFromServer(classified.record as never);
	}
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
	let queued = 0;
	const store = getStore<OutboxEntry>('outbox');
	for (const def of SYNC_ENTITIES) {
		const repo = REPOSITORIES[def.storeName];
		if (repo === undefined) continue;
		const { records } = await repo.listAll();
		for (const record of records) {
			const candidate = record as unknown as SyncRecord;
			if (existing.has(candidate.id)) continue;
			await store.put({
				recordId: candidate.id,
				entity: def.kind,
				storeName: def.storeName,
				version: candidate.version,
				queuedAt
			});
			queued += 1;
		}
	}
	return queued;
}