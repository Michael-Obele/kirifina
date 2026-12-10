import type {
	AIPlanDraftRecord,
	BodyRecord,
	CustomExercise,
	JournalEntry,
	Photo,
	Place,
	Profile,
	Routine,
	RoutineDay,
	RoutineExercise,
	Workout,
	WorkoutSet
} from '@kirifina/shared';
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
	type Repository,
	type SyncRepository
} from '#lib/data/repository.ts';
import { localMedia, type MediaBlobRecord, type MediaKind } from '$lib/body/media-store';
import { BACKUP_ENTITIES, type BackupEntityName } from './entities';
import type {
	BackupMediaFile,
	BackupMediaInput,
	BackupSnapshot,
	DecodedBackup,
	RestoreWriter
} from './backup';

/**
 * The repository boundary for backup and export (M5-T0). Screens call
 * these functions; this module is the only backup code that touches
 * the repositories and the local media store, and it goes through the
 * same validated list()/put() interface as every other screen.
 * Tombstoned records are excluded by the sync repositories' list(),
 * so a backup holds the live device copy; corrupt rows are counted
 * and reported by the caller instead of silently dropped from the
 * export story.
 */

type AnySyncRepository =
	| SyncRepository<Profile>
	| SyncRepository<Place>
	| SyncRepository<Routine>
	| SyncRepository<RoutineDay>
	| SyncRepository<RoutineExercise>
	| SyncRepository<CustomExercise>
	| SyncRepository<Workout>
	| SyncRepository<WorkoutSet>
	| SyncRepository<BodyRecord>
	| SyncRepository<Photo>
	| SyncRepository<JournalEntry>
	| SyncRepository<AIPlanDraftRecord>;

const REPOSITORIES: Record<BackupEntityName, AnySyncRepository> = {
	profiles: profilesRepo,
	places: placesRepo,
	routines: routinesRepo,
	routineDays: routineDaysRepo,
	routineExercises: routineExercisesRepo,
	customExercises: customExercisesRepo,
	workouts: workoutsRepo,
	sets: setsRepo,
	bodyRecords: bodyRecordsRepo,
	photos: photosRepo,
	journalEntries: journalEntriesRepo,
	aiPlanDrafts: aiPlanDraftsRepo
};

export interface LoadedBackup {
	snapshot: BackupSnapshot;
	corruptCount: number;
	mediaCount: number;
}

/** Read the whole live device copy: one list() per entity plus the
 * local media count. Corrupt rows are summed so the screen can warn
 * that those records are not in any export. */
export async function loadBackupSnapshot(): Promise<LoadedBackup> {
	const lists = await Promise.all([
		profilesRepo.list(),
		placesRepo.list(),
		routinesRepo.list(),
		routineDaysRepo.list(),
		routineExercisesRepo.list(),
		customExercisesRepo.list(),
		workoutsRepo.list(),
		setsRepo.list(),
		bodyRecordsRepo.list(),
		photosRepo.list(),
		journalEntriesRepo.list(),
		aiPlanDraftsRepo.list(),
		localMedia.list()
	]);
	const corruptCount =
		lists[0].corrupt.length +
		lists[1].corrupt.length +
		lists[2].corrupt.length +
		lists[3].corrupt.length +
		lists[4].corrupt.length +
		lists[5].corrupt.length +
		lists[6].corrupt.length +
		lists[7].corrupt.length +
		lists[8].corrupt.length +
		lists[9].corrupt.length +
		lists[10].corrupt.length +
		lists[11].corrupt.length +
		lists[12].corruptCount;
	return {
		snapshot: {
			profiles: lists[0].records,
			places: lists[1].records,
			routines: lists[2].records,
			routineDays: lists[3].records,
			routineExercises: lists[4].records,
			customExercises: lists[5].records,
			workouts: lists[6].records,
			sets: lists[7].records,
			bodyRecords: lists[8].records,
			photos: lists[9].records,
			journalEntries: lists[10].records,
			aiPlanDrafts: lists[11].records
		},
		corruptCount,
		mediaCount: lists[12].records.length
	};
}

function toMediaInput(record: MediaBlobRecord, data: Uint8Array): BackupMediaInput {
	return {
		id: record.id,
		mediaKind: record.mediaKind,
		contentType: record.blob.type.length > 0 ? record.blob.type : 'application/octet-stream',
		capturedAt: record.capturedAt,
		width: record.width,
		height: record.height,
		data
	};
}

/** Read every local media binary for a backup the user asked to
 * include media in. Called only on that explicit choice. */
export async function loadMediaForBackup(): Promise<BackupMediaInput[]> {
	const { records } = await localMedia.list();
	const inputs: BackupMediaInput[] = [];
	for (const record of records) {
		const data = new Uint8Array(await record.blob.arrayBuffer());
		inputs.push(toMediaInput(record, data));
	}
	return inputs;
}

/** Which backup ids already exist on this device. get() returns
 * tombstones too, so a record deleted here still counts as a conflict
 * the preview must name instead of overwriting quietly. */
export async function existingIdsFor(decoded: DecodedBackup): Promise<{
	ids: Record<BackupEntityName, ReadonlySet<string>>;
	mediaIds: ReadonlySet<string>;
}> {
	const ids = {} as Record<BackupEntityName, Set<string>>;
	for (const entity of BACKUP_ENTITIES) ids[entity.name] = new Set();
	await Promise.all(
		BACKUP_ENTITIES.map(async (entity) => {
			const repo = REPOSITORIES[entity.name];
			const records = decoded.snapshot[entity.name] as readonly { id: string }[];
			const found = await Promise.all(records.map((record) => repo.get(record.id)));
			found.forEach((record, index) => {
				if (record !== null) ids[entity.name].add(records[index].id);
			});
		})
	);
	const mediaIds = new Set<string>();
	await Promise.all(
		decoded.media.map(async (item) => {
			const existing = await localMedia.get(item.id);
			if (existing !== null) mediaIds.add(item.id);
		})
	);
	return { ids, mediaIds };
}

function toMediaRecord(item: BackupMediaFile): MediaBlobRecord {
	return {
		id: item.id,
		blob: new Blob([new Uint8Array(item.data)], { type: item.contentType }),
		mediaKind: item.mediaKind as MediaKind,
		capturedAt: item.capturedAt,
		width: item.width,
		height: item.height
	};
}

/** The writer applyRestore uses on this device: validated repository
 * put() per record, local media put() per attachment. */
export function createStoreRestoreWriter(): RestoreWriter {
	return {
		async putRecord(entity, record) {
			const repo = REPOSITORIES[entity] as unknown as Repository<unknown>;
			await repo.put(record);
		},
		async putMedia(item) {
			await localMedia.put(toMediaRecord(item));
		}
	};
}
