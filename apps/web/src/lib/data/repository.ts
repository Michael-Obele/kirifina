import * as v from 'valibot';
import {
	AIPlanDraftRecordSchema,
	BodyRecordSchema,
	CustomExerciseSchema,
	IsoDateTimeSchema,
	JournalEntrySchema,
	PhotoSchema,
	PlaceSchema,
	ProfileSchema,
	RoutineDaySchema,
	RoutineExerciseSchema,
	RoutineSchema,
	UuidSchema,
	WorkoutSchema,
	WorkoutSetSchema,
	type AIPlanDraftRecord,
	type BodyRecord,
	type CustomExercise,
	type JournalEntry,
	type Photo,
	type Place,
	type Profile,
	type RecordMeta,
	type Routine,
	type RoutineDay,
	type SyncRecord,
	type RoutineExercise,
	type Workout,
	type WorkoutSet
} from '@kirifina/shared';
import { getStore, idbRequest, transactStores, type StoreName } from './db';
import { classifySyncRecord, kindForStore } from '../sync/entities';
import {
	appendOutboxEntry,
	createQueueId,
	outboxRowEntries,
	resolveConflictRecord,
	syncRecordsEqual,
	type ConflictChoice,
	type ConflictEntry,
	type OutboxEntry,
	type StoredOutboxRow
} from '../sync/merge';

/** Window event fired after every local sync-record mutation (M6-T2).
 * The sync trigger in src/lib/sync/wiring.ts listens for it; records
 * applied from the server (putFromServer) deliberately do not fire it,
 * so applying a pull never echoes back as a new local write. */
export const LOCAL_MUTATION_EVENT = 'kirifina:local-mutation';

function notifyLocalMutation(): void {
	if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
	try {
		window.dispatchEvent(new CustomEvent(LOCAL_MUTATION_EVENT));
	} catch {
		// A failed notification must never fail the local write.
	}
}

/** A stored row that failed its shared Valibot schema. Reported, never
 * thrown into a screen: list() returns these beside the valid records. */
export interface CorruptRow {
	store: StoreName;
	key: unknown;
	issues: string[];
	raw: unknown;
}

export interface ListResult<T> {
	records: T[];
	corrupt: CorruptRow[];
}

export interface Repository<T> {
	put(record: T): Promise<T>;
	get(id: string): Promise<T | null>;
	list(): Promise<ListResult<T>>;
	count(): Promise<number>;
}

/** Sync records only: delete() tombstones (deletedAt set, version bumped)
 * instead of removing the row, per architecture.md D9. put() writes the
 * record and its outbox entry in one IndexedDB transaction (M6-T2);
 * putFromServer() is the pull path and never queues an outbox entry. */
export interface SyncRepository<T extends RecordMeta> extends Repository<T> {
	/** Pull path: write the server copy unless a local edit raced
	 * it. `applied` is false exactly when the write was refused
	 * and the previous local copy (or the incoming record, when
	 * there is none) was returned instead. */
	putFromServer(record: T): Promise<{ record: T; applied: boolean }>;
	/** Resolve a conflict atomically: inside ONE transaction this
	 * reads the stored conflict and the current local record,
	 * derives the resolution from them (conditional on the local
	 * record still being at expectedLocalVersion), and writes the
	 * resolution, its outbox entry and the conflict deletion
	 * together, so a crash cannot leave the resolution written
	 * but the conflict still listed (or the reverse), and an edit
	 * landing mid-resolution is never silently overwritten. */
	resolveConflict(
		conflictRecordId: string,
		choice: ConflictChoice,
		expectedLocalVersion: number,
		nowIso: string
	): Promise<T>;
	/** Every validated row including tombstones (backfill, sync reads). */
	listAll(): Promise<ListResult<T>>;
	delete(id: string): Promise<T | null>;
}

export interface RepositoryOptions {
	onCorrupt?: (row: CorruptRow) => void;
}

function issueMessages(issues: readonly v.BaseIssue<unknown>[]): string[] {
	return issues.map((issue) => issue.message);
}

function rawKey(raw: unknown): unknown {
	if (typeof raw === 'object' && raw !== null && 'id' in raw) {
		return (raw as { id: unknown }).id;
	}
	return null;
}

/** Validated store over one object store. list() and count() apply
 * isActive (sync repositories exclude tombstones); get() returns a
 * tombstone as-is so sync can still see it. Writes are validated and a
 * bad write throws: that is a caller bug, unlike a corrupt stored row. */
export function createRepository<T>(
	storeName: StoreName,
	// Schemas may widen input for legacy rows (e.g. Workout.routineDayId is
	// optional on input, null-filled on output); the output type is T.
	schema: v.GenericSchema<any, T>,
	options: RepositoryOptions = {},
	isActive: (record: T) => boolean = () => true
): Repository<T> {
	const reportCorrupt = (
		raw: unknown,
		issues: readonly v.BaseIssue<unknown>[]
	): CorruptRow => {
		const row: CorruptRow = {
			store: storeName,
			key: rawKey(raw),
			issues: issueMessages(issues),
			raw
		};
		options.onCorrupt?.(row);
		return row;
	};

	async function put(record: T): Promise<T> {
		const parsed = v.safeParse(schema, record);
		if (!parsed.success) {
			throw new Error(
				`[repository] invalid ${storeName} record: ${issueMessages(parsed.issues).join('; ')}`
			);
		}
		await getStore<T>(storeName).put(parsed.output);
		return parsed.output;
	}

	async function get(id: string): Promise<T | null> {
		const raw = await getStore<T>(storeName).get(id);
		if (raw === undefined) return null;
		const parsed = v.safeParse(schema, raw);
		if (!parsed.success) {
			const row = reportCorrupt(raw, parsed.issues);
			console.error(`[repository] corrupt row in ${storeName}:`, row.issues);
			return null;
		}
		return parsed.output;
	}

	async function list(): Promise<ListResult<T>> {
		const rawRows = await getStore<T>(storeName).getAll();
		const records: T[] = [];
		const corrupt: CorruptRow[] = [];
		for (const raw of rawRows) {
			const parsed = v.safeParse(schema, raw);
			if (!parsed.success) {
				corrupt.push(reportCorrupt(raw, parsed.issues));
				continue;
			}
			if (isActive(parsed.output)) records.push(parsed.output);
		}
		return { records, corrupt };
	}

	async function count(): Promise<number> {
		return (await list()).records.length;
	}

	return { put, get, list, count };
}

export function createSyncRepository<T extends RecordMeta>(
	storeName: StoreName,
	schema: v.GenericSchema<any, T>,
	options: RepositoryOptions = {}
): SyncRepository<T> {
	const base = createRepository<T>(storeName, schema, options, (record) => record.deletedAt === null);
	const baseAll = createRepository<T>(storeName, schema, options);

	function validate(record: T): T {
		const parsed = v.safeParse(schema, record);
		if (!parsed.success) {
			throw new Error(
				'[repository] invalid ' +
					storeName +
					' record: ' +
					parsed.issues.map((issue) => issue.message).join('; ')
			);
		}
		return parsed.output;
	}

	async function put(record: T): Promise<T> {
		const parsed = validate(record);
		const kind = kindForStore(storeName);
		if (kind !== null) {
			// Append-only queueing: this mutation's entry (unique
			// token plus the snapshot just written) is appended to
			// the record's outbox row in the same transaction, never
			// replacing entries queued by earlier edits.
			const entry: OutboxEntry = {
				queueId: createQueueId(),
				recordId: parsed.id,
				entity: kind,
				storeName,
				version: parsed.version,
				queuedAt: new Date().toISOString(),
				record: parsed as unknown as SyncRecord
			};
			await transactStores(
				[storeName, 'outbox'],
				'readwrite',
				async (tx) => {
					const outboxStore = tx.objectStore('outbox');
					const row = (await idbRequest(outboxStore.get(parsed.id))) as StoredOutboxRow | undefined;
					await idbRequest(tx.objectStore(storeName).put(parsed));
					await idbRequest(outboxStore.put(appendOutboxEntry(row, entry)));
				},
				async () => {
					const outboxStore = getStore<StoredOutboxRow>('outbox');
					await getStore<T>(storeName).put(parsed);
					await outboxStore.put(appendOutboxEntry(await outboxStore.get(parsed.id), entry));
				}
			);
		} else {
			await getStore<T>(storeName).put(parsed);
		}
		notifyLocalMutation();
		return parsed;
	}

	function readExisting(raw: unknown): T | null {
		if (raw === undefined || raw === null) return null;
		const checked = v.safeParse(schema, raw);
		return checked.success ? checked.output : null;
	}

	async function resolveConflict(
		conflictRecordId: string,
		choice: ConflictChoice,
		expectedLocalVersion: number,
		nowIso: string
	): Promise<T> {
		const kind = kindForStore(storeName);
		if (kind === null) throw new Error('[repository] ' + storeName + ' is not a sync store');
		// Derive the resolution from the conflict and the current
		// local record as read inside the write transaction, and
		// only when the local record is still at the version the
		// caller based its choice on. An edit landing between the
		// caller's read and this transaction fails the version
		// condition instead of being silently overwritten.
		const derive = (
			conflictRaw: unknown,
			currentRaw: unknown
		): { resolved: T; entry: OutboxEntry } => {
			const conflict = conflictRaw as ConflictEntry | undefined | null;
			if (conflict === undefined || conflict === null || conflict.serverRecord === undefined) {
				throw new Error('[repository] this conflict was already resolved');
			}
			const classifiedServer = classifySyncRecord(conflict.serverRecord);
			if (classifiedServer === null) {
				throw new Error('[repository] the stored conflict is unreadable, so it was kept');
			}
			const current = readExisting(currentRaw);
			if (current === null) {
				throw new Error('[repository] this record is no longer on this device, so the conflict was kept');
			}
			if (current.version !== expectedLocalVersion) {
				throw new Error('[repository] this record changed again before the choice was saved; review it and choose again');
			}
			const resolved = validate(
				resolveConflictRecord(
					{ localRecord: current as unknown as SyncRecord, serverRecord: classifiedServer.record },
					choice,
					nowIso
				) as unknown as T
			);
			const entry: OutboxEntry = {
				queueId: createQueueId(),
				recordId: resolved.id,
				entity: kind,
				storeName,
				version: resolved.version,
				queuedAt: nowIso,
				record: resolved as unknown as SyncRecord
			};
			return { resolved, entry };
		};
		const resolved = await transactStores<T>(
			[storeName, 'conflicts', 'outbox'],
			'readwrite',
			async (tx) => {
				const conflictStore = tx.objectStore('conflicts');
				const recordStore = tx.objectStore(storeName);
				const outboxStore = tx.objectStore('outbox');
				const conflictRaw = await idbRequest(conflictStore.get(conflictRecordId));
				const currentRaw = await idbRequest(recordStore.get(conflictRecordId));
				const derived = derive(conflictRaw, currentRaw);
				const row = (await idbRequest(outboxStore.get(derived.resolved.id))) as StoredOutboxRow | undefined;
				await idbRequest(recordStore.put(derived.resolved));
				await idbRequest(outboxStore.put(appendOutboxEntry(row, derived.entry)));
				await idbRequest(conflictStore.delete(conflictRecordId));
				return derived.resolved;
			},
			async () => {
				const conflictRaw = await getStore<ConflictEntry>('conflicts').get(conflictRecordId);
				const derived = derive(conflictRaw, await base.get(conflictRecordId));
				const outboxStore = getStore<StoredOutboxRow>('outbox');
				await getStore<T>(storeName).put(derived.resolved);
				await outboxStore.put(appendOutboxEntry(await outboxStore.get(derived.resolved.id), derived.entry));
				await getStore<ConflictEntry>('conflicts').delete(conflictRecordId);
				return derived.resolved;
			}
		);
		notifyLocalMutation();
		return resolved;
	}

	async function putFromServer(record: T): Promise<{ record: T; applied: boolean }> {
		const parsed = validate(record);
		// Re-check inside the write transaction: the pull plan was
		// computed earlier, and a local edit may have landed (and
		// queued an outbox entry) since. Any queued entry, a newer
		// local version, or an equal version with different payload
		// all mean this server copy raced a local edit and must not
		// overwrite it; the local write will be judged by the next
		// push instead. Refusals report applied:false so the sync
		// engine never advances its pull cursor past them.
		const raced = (existing: T | null): boolean =>
			existing !== null &&
			(existing.version > parsed.version ||
				(existing.version === parsed.version &&
					!syncRecordsEqual(existing as never, parsed as never)));
		return transactStores<{ record: T; applied: boolean }>(
			[storeName, 'outbox'],
			'readwrite',
			async (tx) => {
				const recordStore = tx.objectStore(storeName);
				const row = (await idbRequest(tx.objectStore('outbox').get(parsed.id))) as StoredOutboxRow | undefined;
				const existing = readExisting(await idbRequest(recordStore.get(parsed.id)));
				if (outboxRowEntries(row).length > 0) return { record: existing ?? parsed, applied: false };
				if (raced(existing)) return { record: existing as T, applied: false };
				await idbRequest(recordStore.put(parsed));
				return { record: parsed, applied: true };
			},
			async () => {
				const row = await getStore<StoredOutboxRow>('outbox').get(parsed.id);
				const existing = await base.get(parsed.id);
				if (outboxRowEntries(row).length > 0 || raced(existing)) {
					return { record: existing ?? parsed, applied: false };
				}
				await getStore<T>(storeName).put(parsed);
				return { record: parsed, applied: true };
			}
		);
	}
	async function deleteRecord(id: string): Promise<T | null> {
		const existing = await base.get(id);
		if (existing === null || existing.deletedAt !== null) return existing;
		const now = new Date().toISOString();
		return put({
			...existing,
			deletedAt: now,
			updatedAt: now,
			version: existing.version + 1
		});
	}

	return {
		...base,
		put,
		putFromServer,
		resolveConflict,
		listAll: () => baseAll.list(),
		delete: deleteRecord
	};
}

/** Diagnostic marker for /storage-proof. Web-local shape built from the
 * shared primitives; not a sync record, so no tombstone semantics. */
export const ProofMarkerSchema = v.strictObject({
	id: UuidSchema,
	at: IsoDateTimeSchema,
	shell: v.string()
});
export type ProofMarker = v.InferOutput<typeof ProofMarkerSchema>;

export function createProofMarkerRepository(
	options: RepositoryOptions = {}
): Repository<ProofMarker> {
	return createRepository<ProofMarker>('proofMarkers', ProofMarkerSchema, options);
}

export const proofMarkers: Repository<ProofMarker> = createProofMarkerRepository();

/** Device-local UI-state row for the uiState store (DB v3, see
 * ui-state.ts). Web-local shape like ProofMarker: not a sync record
 * (never backed up, never synced, no tombstone semantics), cleared by
 * delete-everything through STORE_NAMES. The per-key value shape is
 * validated by the caller-provided schema in ui-state.ts. */
export const UiStateRowSchema = v.strictObject({
	key: v.pipe(v.string(), v.minLength(1)),
	value: v.unknown(),
	updatedAt: IsoDateTimeSchema
});
export type UiStateRow = v.InferOutput<typeof UiStateRowSchema>;

export const uiStateRows: Repository<UiStateRow> = createRepository<UiStateRow>(
	'uiState',
	UiStateRowSchema
);
export const workouts = createSyncRepository<Workout>('workouts', WorkoutSchema);
export const sets = createSyncRepository<WorkoutSet>('sets', WorkoutSetSchema);
export const routines = createSyncRepository<Routine>('routines', RoutineSchema);
export const routineDays = createSyncRepository<RoutineDay>('routineDays', RoutineDaySchema);
export const routineExercises = createSyncRepository<RoutineExercise>(
	'routineExercises',
	RoutineExerciseSchema
);
export const customExercises = createSyncRepository<CustomExercise>(
	'customExercises',
	CustomExerciseSchema
);
export const bodyRecords = createSyncRepository<BodyRecord>('bodyRecords', BodyRecordSchema);
export const photos = createSyncRepository<Photo>('photos', PhotoSchema);
export const journalEntries = createSyncRepository<JournalEntry>(
	'journalEntries',
	JournalEntrySchema
);
export const places = createSyncRepository<Place>('places', PlaceSchema);
export const profiles = createSyncRepository<Profile>('profiles', ProfileSchema);
/** Device-local AI-draft provenance: a plain (non-sync) repository,
 * so writes never queue outbox entries and the record never syncs. */
export const aiPlanDrafts = createRepository<AIPlanDraftRecord>(
	'aiPlanDrafts',
	AIPlanDraftRecordSchema
);