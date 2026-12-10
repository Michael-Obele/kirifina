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
	type RoutineExercise,
	type Workout,
	type WorkoutSet
} from '@kirifina/shared';
import { getStore, writeStoresAtomically, type StoreName } from './db';
import { kindForStore } from '../sync/entities';
import type { OutboxEntry } from '../sync/merge';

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
	putFromServer(record: T): Promise<T>;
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
			const entry: OutboxEntry = {
				recordId: parsed.id,
				entity: kind,
				storeName,
				version: parsed.version,
				queuedAt: new Date().toISOString()
			};
			await writeStoresAtomically([
				{ storeName, value: parsed },
				{ storeName: 'outbox', value: entry }
			]);
		} else {
			await getStore<T>(storeName).put(parsed);
		}
		notifyLocalMutation();
		return parsed;
	}

	async function putFromServer(record: T): Promise<T> {
		const parsed = validate(record);
		await getStore<T>(storeName).put(parsed);
		return parsed;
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

	return { ...base, put, putFromServer, listAll: () => baseAll.list(), delete: deleteRecord };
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
export const aiPlanDrafts = createSyncRepository<AIPlanDraftRecord>(
	'aiPlanDrafts',
	AIPlanDraftRecordSchema
);