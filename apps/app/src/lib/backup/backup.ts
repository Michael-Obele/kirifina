import * as v from 'valibot';
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import {
	AIPlanDraftRecordSchema,
	BodyRecordSchema,
	CustomExerciseSchema,
	IsoDateTimeSchema,
	JournalEntrySchema,
	NonEmptyStringSchema,
	PhotoSchema,
	PlaceSchema,
	ProfileSchema,
	RoutineDaySchema,
	RoutineExerciseSchema,
	RoutineSchema,
	WorkoutSchema,
	WorkoutSetSchema,
	type AIPlanDraftRecord,
	type BodyRecord,
	type CustomExercise,
	type JournalEntry,
	type Photo,
	type Place,
	type Profile,
	type Routine,
	type RoutineDay,
	type RoutineExercise,
	type Workout,
	type WorkoutSet
} from '@kirifina/shared';
import { BACKUP_ENTITIES, backupEntityLabel, type BackupEntityName } from './entities';

/**
 * ZIP backup encode/decode and restore application (M5-T0).
 *
 * Layout of a backup file:
 *   manifest.json       schema version, exportedAt, per-entity counts,
 *                       SHA-256 checksum and byte size per file, and the
 *                       media list (id, file, kind, content type, size)
 *   <entity>.json       one JSON array per sync entity (see entities.ts)
 *   attachments/<id>.<ext>   local media binaries, only when the user
 *                       chose to include them at export time
 *
 * decodeBackupZip validates the manifest schema version and every file
 * checksum, plus every record against the shared Valibot schemas, and
 * only then returns records a caller may write. Nothing in this module
 * touches IndexedDB: screens go through backup-store.ts, and tests
 * drive restore with an in-memory writer, so a rejected backup can be
 * proven to have written nothing.
 */

export const BACKUP_FORMAT = 'kirifina-backup';
export const BACKUP_SCHEMA_VERSION = 1;

/** Hard ZIP limits for restore (M5 review round 1). A backup is read
 * whole into memory by the restore screens, so both the compressed
 * file and the inflated contents are capped before anything is
 * written: file.size (or the byte length) is rejected up front, and
 * the inflate filter rejects by entry count and declared sizes before
 * fflate materializes entries. The post-inflate totals are checked
 * again, because declared sizes can lie. */
export const BACKUP_MAX_ZIP_BYTES = 512 * 1024 * 1024;
export const BACKUP_MAX_DECOMPRESSED_BYTES = 1024 * 1024 * 1024;
export const BACKUP_MAX_ENTRY_BYTES = 512 * 1024 * 1024;
export const BACKUP_MAX_ENTRIES = 10000;
/** Total media bytes loadMediaForBackup will pull into memory for one
 * backup export. Larger libraries must export without media (or in
 * parts via CSV/FIT) instead of OOMing the WebView. */
export const BACKUP_MAX_MEDIA_TOTAL_BYTES = 512 * 1024 * 1024;

export function formatByteSize(bytes: number): string {
	if (bytes < 1024) return String(bytes) + ' bytes';
	const units = ['KiB', 'MiB', 'GiB'];
	let value = bytes / 1024;
	let unit = units[0];
	for (let i = 1; i < units.length && value >= 1024; i += 1) {
		value /= 1024;
		unit = units[i];
	}
	return value.toFixed(value >= 100 ? 0 : 1) + ' ' + unit;
}

/** Reject an over-limit backup by its byte length before any inflate
 * work. Restore screens call this with file.size before reading the
 * file; decodeBackupZip calls it with the bytes it already holds. */
export function assertBackupZipSize(byteLength: number): void {
	if (byteLength > BACKUP_MAX_ZIP_BYTES) {
		throw new BackupError(
			'That backup file is ' +
				formatByteSize(byteLength) +
				', over the ' +
				formatByteSize(BACKUP_MAX_ZIP_BYTES) +
				' limit for restoring on this device. Nothing was restored.'
		);
	}
}
const LF = String.fromCharCode(10);

export class BackupError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'BackupError';
	}
}

export interface BackupSnapshot {
	profiles: Profile[];
	places: Place[];
	routines: Routine[];
	routineDays: RoutineDay[];
	routineExercises: RoutineExercise[];
	customExercises: CustomExercise[];
	workouts: Workout[];
	sets: WorkoutSet[];
	bodyRecords: BodyRecord[];
	photos: Photo[];
	journalEntries: JournalEntry[];
	aiPlanDrafts: AIPlanDraftRecord[];
}

export type BackupMediaKind = 'progress-photo' | 'journal-photo' | 'journal-video';

export interface BackupMediaInput {
	id: string;
	mediaKind: BackupMediaKind;
	contentType: string;
	capturedAt: string;
	width: number | null;
	height: number | null;
	data: Uint8Array;
}

export interface BackupMediaFile extends BackupMediaInput {}

export interface BackupManifestFile {
	sha256: string;
	bytes: number;
}

export interface BackupManifestMedia {
	id: string;
	file: string;
	mediaKind: BackupMediaKind;
	contentType: string;
	capturedAt: string;
	width: number | null;
	height: number | null;
}

export interface BackupManifest {
	format: string;
	schemaVersion: number;
	exportedAt: string;
	includesMedia: boolean;
	entities: Record<string, number>;
	files: Record<string, BackupManifestFile>;
	media: BackupManifestMedia[];
}

/** One reference inside a backup that points at a record or media id
 * the backup itself does not contain. Decode reports these instead of
 * throwing: on this device the target may still exist (a normal
 * restore keeps device records), so the preview decides what is
 * actually dangling against backup + device. In corrupt-store
 * recovery the device copy is replaced whole, so every entry here is
 * dangling after the restore and the recovery preview warns. */
export interface BackupReferenceIssue {
	entity: BackupEntityName;
	recordId: string;
	field: string;
	referencedId: string;
	/** 'media' when referencedId names a local media binary id. */
	kind: 'record' | 'media';
	/** Entity the reference points at, for record refs. */
	referencedEntity: BackupEntityName | null;
}

export interface DecodedBackup {
	manifest: BackupManifest;
	snapshot: BackupSnapshot;
	media: BackupMediaFile[];
	/** References whose targets are not inside this backup (see
	 * BackupReferenceIssue). Empty for a self-closed backup. */
	referenceIssues: BackupReferenceIssue[];
}

const ENTITY_SCHEMAS: Record<BackupEntityName, v.GenericSchema<any, any>> = {
	profiles: ProfileSchema,
	places: PlaceSchema,
	routines: RoutineSchema,
	routineDays: RoutineDaySchema,
	routineExercises: RoutineExerciseSchema,
	customExercises: CustomExerciseSchema,
	workouts: WorkoutSchema,
	sets: WorkoutSetSchema,
	bodyRecords: BodyRecordSchema,
	photos: PhotoSchema,
	journalEntries: JournalEntrySchema,
	aiPlanDrafts: AIPlanDraftRecordSchema
};

const BackupManifestFileSchema = v.strictObject({
	sha256: v.string(),
	bytes: v.pipe(v.number(), v.integer(), v.minValue(0))
});

const BackupManifestMediaSchema = v.strictObject({
	id: NonEmptyStringSchema,
	file: NonEmptyStringSchema,
	mediaKind: v.picklist(['progress-photo', 'journal-photo', 'journal-video']),
	contentType: v.string(),
	capturedAt: v.string(),
	width: v.nullable(v.number()),
	height: v.nullable(v.number())
});

export const BackupManifestSchema = v.strictObject({
	format: v.literal(BACKUP_FORMAT),
	schemaVersion: v.pipe(v.number(), v.integer(), v.minValue(1)),
	exportedAt: IsoDateTimeSchema,
	includesMedia: v.boolean(),
	entities: v.record(
		v.string(),
		v.pipe(v.number(), v.integer(), v.minValue(0))
	),
	files: v.record(v.string(), BackupManifestFileSchema),
	media: v.array(BackupManifestMediaSchema)
});
export type BackupManifestParsed = v.InferOutput<typeof BackupManifestSchema>;

function recordId(record: unknown): string {
	if (typeof record === 'object' && record !== null && 'id' in record) {
		const id = (record as { id: unknown }).id;
		if (typeof id === 'string' && id.length > 0) return id;
	}
	return '(record without an id)';
}

function validateEntityRecords(
	entity: BackupEntityName,
	records: readonly unknown[]
): unknown[] {
	const schema = ENTITY_SCHEMAS[entity];
	const validated: unknown[] = [];
	const seen = new Set<string>();
	for (const record of records) {
		const parsed = v.safeParse(schema, record);
		if (!parsed.success) {
			const first = parsed.issues[0];
			throw new BackupError(
				backupEntityLabel(entity) +
					' record ' +
					recordId(record) +
					' failed its check: ' +
					(first === undefined ? 'invalid record' : first.message)
			);
		}
		const id = recordId(parsed.output);
		if (seen.has(id)) {
			throw new BackupError(
				backupEntityLabel(entity) + ' contains the record ' + id + ' more than once.'
			);
		}
		seen.add(id);
		validated.push(parsed.output);
	}
	return validated;
}

function sortById(records: readonly unknown[]): unknown[] {
	return [...records].sort((a, b) => {
		const left = recordId(a);
		const right = recordId(b);
		return left < right ? -1 : left > right ? 1 : 0;
	});
}

/** SHA-256 of the given bytes as lowercase hex. Available in browsers
 * and in Bun; used for every file checksum in the manifest. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const copy = new Uint8Array(bytes);
	const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
	let hex = '';
	for (const byte of new Uint8Array(digest)) {
		hex += byte.toString(16).padStart(2, '0');
	}
	return hex;
}

const MEDIA_EXTENSIONS: Record<string, string> = {
	'image/jpeg': 'jpg',
	'image/png': 'png',
	'image/webp': 'webp',
	'image/gif': 'gif',
	'video/mp4': 'mp4',
	'video/webm': 'webm',
	'video/quicktime': 'mov'
};

function mediaExtension(contentType: string): string {
	const base = contentType.split(';')[0].trim().toLowerCase();
	return MEDIA_EXTENSIONS[base] ?? 'bin';
}

function safeMediaFileName(id: string, contentType: string): string {
	const safeId = id.replace(/[^A-Za-z0-9._-]/g, '-');
	return 'attachments/' + safeId + '.' + mediaExtension(contentType);
}

/** Zip a flat map of path -> text or bytes. Shared by the backup, the
 * all-CSVs download and the all-FIT download. */
export function zipFiles(files: Record<string, string | Uint8Array>): Uint8Array {
	const entries: Zippable = {};
	for (const [path, content] of Object.entries(files)) {
		entries[path] = typeof content === 'string' ? strToU8(content) : new Uint8Array(content);
	}
	return zipSync(entries, { level: 6 });
}

export interface CreateBackupOptions {
	exportedAt?: string;
	media?: readonly BackupMediaInput[];
}

/** Build a backup ZIP from a snapshot. Every record is validated with
 * the shared schemas first (the repository already did this on read,
 * and this is the last boundary before the file leaves the device).
 * Media bytes are included only when passed in options.media; callers
 * pass media only when the user explicitly chose to include it. */
export async function createBackupZip(
	snapshot: BackupSnapshot,
	options: CreateBackupOptions = {}
): Promise<Uint8Array> {
	const exportedAt = options.exportedAt ?? new Date().toISOString();
	const media = options.media ?? [];
	const mediaBytesTotal = media.reduce((sum, item) => sum + item.data.length, 0);
	if (mediaBytesTotal > BACKUP_MAX_MEDIA_TOTAL_BYTES) {
		throw new BackupError(
			'The photos and videos total ' +
				formatByteSize(mediaBytesTotal) +
				', over the ' +
				formatByteSize(BACKUP_MAX_MEDIA_TOTAL_BYTES) +
				' limit for one backup. Export the backup without media instead.'
		);
	}
	const files: Record<string, Uint8Array> = {};
	const manifestFiles: Record<string, BackupManifestFile> = {};
	const counts: Record<string, number> = {};
	for (const entity of BACKUP_ENTITIES) {
		const records = sortById(validateEntityRecords(entity.name, snapshot[entity.name]));
		counts[entity.name] = records.length;
		const text = JSON.stringify(records, null, 2) + LF;
		const bytes = strToU8(text);
		files[entity.file] = bytes;
		manifestFiles[entity.file] = { sha256: await sha256Hex(bytes), bytes: bytes.length };
	}
	const manifestMedia: BackupManifestMedia[] = [];
	const seenMedia = new Set<string>();
	for (const item of media) {
		if (seenMedia.has(item.id)) {
			throw new BackupError('Media ' + item.id + ' was listed twice for this backup.');
		}
		seenMedia.add(item.id);
		const file = safeMediaFileName(item.id, item.contentType);
		const data = new Uint8Array(item.data);
		files[file] = data;
		manifestFiles[file] = { sha256: await sha256Hex(data), bytes: data.length };
		manifestMedia.push({
			id: item.id,
			file,
			mediaKind: item.mediaKind,
			contentType: item.contentType,
			capturedAt: item.capturedAt,
			width: item.width,
			height: item.height
		});
	}
	const manifest: BackupManifest = {
		format: BACKUP_FORMAT,
		schemaVersion: BACKUP_SCHEMA_VERSION,
		exportedAt,
		includesMedia: media.length > 0,
		entities: counts,
		files: manifestFiles,
		media: manifestMedia
	};
	files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2) + LF);
	return zipSync(files, { level: 6 });
}

function emptySnapshot(): BackupSnapshot {
	return {
		profiles: [],
		places: [],
		routines: [],
		routineDays: [],
		routineExercises: [],
		customExercises: [],
		workouts: [],
		sets: [],
		bodyRecords: [],
		photos: [],
		journalEntries: [],
		aiPlanDrafts: []
	};
}

/** Media refs stored as bare ids (journal photo/video ids, a photo's
 * localRef) can be checked against the backup media list. Refs stored
 * as device URIs (customExercises.mediaRefs such as
 * "device://media/clip.mp4") name a device-local path, not a backup
 * media id, so they are not flagged here. */
function isBareMediaRef(ref: string): boolean {
	return !ref.includes('://') && !ref.includes('/') && !ref.includes(String.fromCharCode(92));
}

/** Referential closure over the decoded snapshot: every record FK and
 * bare media ref must resolve inside the backup. Anything that does
 * not is reported (never silently dropped and never blocking decode,
 * because a normal restore may still find the target on this device;
 * buildRestorePreview subtracts device ids). */
export function collectReferenceIssues(
	snapshot: BackupSnapshot,
	media: readonly { id: string }[]
): BackupReferenceIssue[] {
	const issues: BackupReferenceIssue[] = [];
	const idsOf = (records: readonly { id: string }[]): Set<string> =>
		new Set(records.map((record) => record.id));
	const routineIds = idsOf(snapshot.routines);
	const routineDayIds = idsOf(snapshot.routineDays);
	const workoutIds = idsOf(snapshot.workouts);
	const placeIds = idsOf(snapshot.places);
	const bodyRecordIds = idsOf(snapshot.bodyRecords);
	const mediaIds = new Set(media.map((item) => item.id));

	const checkRecord = (
		entity: BackupEntityName,
		recordId: string,
		field: string,
		referencedId: string | null,
		targets: ReadonlySet<string>,
		referencedEntity: BackupEntityName
	): void => {
		if (referencedId !== null && referencedId !== '' && !targets.has(referencedId)) {
			issues.push({ entity, recordId, field, referencedId, kind: 'record', referencedEntity });
		}
	};
	const checkMedia = (
		entity: BackupEntityName,
		recordId: string,
		field: string,
		referencedId: string | null
	): void => {
		if (
			referencedId !== null &&
			referencedId !== '' &&
			isBareMediaRef(referencedId) &&
			!mediaIds.has(referencedId)
		) {
			issues.push({ entity, recordId, field, referencedId, kind: 'media', referencedEntity: null });
		}
	};

	for (const routine of snapshot.routines) {
		for (const dayId of routine.days) {
			checkRecord('routines', routine.id, 'days', dayId, routineDayIds, 'routineDays');
		}
	}
	for (const day of snapshot.routineDays) {
		checkRecord('routineDays', day.id, 'routineId', day.routineId, routineIds, 'routines');
	}
	for (const exercise of snapshot.routineExercises) {
		checkRecord('routineExercises', exercise.id, 'routineDayId', exercise.routineDayId, routineDayIds, 'routineDays');
	}
	for (const custom of snapshot.customExercises) {
		for (const ref of custom.mediaRefs) checkMedia('customExercises', custom.id, 'mediaRefs', ref);
	}
	for (const workout of snapshot.workouts) {
		checkRecord('workouts', workout.id, 'routineId', workout.routineId, routineIds, 'routines');
		checkRecord('workouts', workout.id, 'routineDayId', workout.routineDayId, routineDayIds, 'routineDays');
		checkRecord('workouts', workout.id, 'placeId', workout.placeId, placeIds, 'places');
	}
	for (const set of snapshot.sets) {
		checkRecord('sets', set.id, 'workoutId', set.workoutId, workoutIds, 'workouts');
	}
	for (const photo of snapshot.photos) {
		checkRecord('photos', photo.id, 'workoutId', photo.workoutId, workoutIds, 'workouts');
		checkRecord('photos', photo.id, 'bodyRecordId', photo.bodyRecordId, bodyRecordIds, 'bodyRecords');
		checkMedia('photos', photo.id, 'localRef', photo.localRef);
	}
	for (const entry of snapshot.journalEntries) {
		checkMedia('journalEntries', entry.id, 'photoId', entry.photoId);
		checkMedia('journalEntries', entry.id, 'videoRef', entry.videoRef);
	}
	for (const draft of snapshot.aiPlanDrafts) {
		checkRecord('aiPlanDrafts', draft.id, 'routineId', draft.routineId, routineIds, 'routines');
	}
	return issues;
}

/** Plain-language line for one dangling reference, for previews. */
export function describeReferenceIssue(issue: BackupReferenceIssue): string {
	const target =
		issue.kind === 'media'
			? 'media file'
			: backupEntityLabel(issue.referencedEntity ?? issue.entity).toLowerCase() + ' record';
	return (
		backupEntityLabel(issue.entity) +
		' record ' +
		issue.recordId +
		' refers to missing ' +
		target +
		' ' +
		issue.referencedId +
		' (field ' +
		issue.field +
		')'
	);
}

/** Parse and fully validate a backup ZIP. Throws BackupError with a
 * plain reason before returning anything writable: bad manifest,
 * unsupported schema version, a missing file, a size or checksum
 * mismatch, a count mismatch, or a record that fails its shared
 * schema. Callers must not write anything when this throws. */
export async function decodeBackupZip(zipBytes: Uint8Array): Promise<DecodedBackup> {
	assertBackupZipSize(zipBytes.length);
	let files: Record<string, Uint8Array>;
	let entryCount = 0;
	let declaredTotal = 0;
	try {
		files = unzipSync(zipBytes, {
			filter: (info) => {
				entryCount += 1;
				if (entryCount > BACKUP_MAX_ENTRIES) {
					throw new BackupError(
						'The backup ZIP has more than ' + String(BACKUP_MAX_ENTRIES) + ' files. Nothing was restored.'
					);
				}
				if (info.originalSize > BACKUP_MAX_ENTRY_BYTES) {
					throw new BackupError(
						info.name +
							' would expand to ' +
							formatByteSize(info.originalSize) +
							', over the ' +
							formatByteSize(BACKUP_MAX_ENTRY_BYTES) +
							' per-file limit. Nothing was restored.'
					);
				}
				declaredTotal += info.originalSize;
				if (declaredTotal > BACKUP_MAX_DECOMPRESSED_BYTES) {
					throw new BackupError(
						'The backup would expand past ' +
							formatByteSize(BACKUP_MAX_DECOMPRESSED_BYTES) +
							' in total. Nothing was restored.'
					);
				}
				return true;
			}
		});
	} catch (cause) {
		if (cause instanceof BackupError) throw cause;
		throw new BackupError(
			'That file is not a readable ZIP backup. Choose the ZIP file Kirifina exported.'
		);
	}
	{
		const zipPaths = Object.keys(files);
		if (zipPaths.length > BACKUP_MAX_ENTRIES) {
			throw new BackupError(
				'The backup ZIP has more than ' + String(BACKUP_MAX_ENTRIES) + ' files. Nothing was restored.'
			);
		}
		let decompressedTotal = 0;
		for (const path of zipPaths) {
			const size = files[path].length;
			if (size > BACKUP_MAX_ENTRY_BYTES) {
				throw new BackupError(
					path + ' is ' + formatByteSize(size) + ', over the per-file limit. Nothing was restored.'
				);
			}
			decompressedTotal += size;
			if (decompressedTotal > BACKUP_MAX_DECOMPRESSED_BYTES) {
				throw new BackupError(
					'The backup expands past ' +
						formatByteSize(BACKUP_MAX_DECOMPRESSED_BYTES) +
						' in total. Nothing was restored.'
				);
			}
		}
	}
	const manifestBytes = files['manifest.json'];
	if (manifestBytes === undefined) {
		throw new BackupError('This ZIP has no manifest.json, so it is not a Kirifina backup.');
	}
	let manifestRaw: unknown;
	try {
		manifestRaw = JSON.parse(strFromU8(manifestBytes));
	} catch {
		throw new BackupError('The backup manifest could not be read. The file may be damaged.');
	}
	const parsedManifest = v.safeParse(BackupManifestSchema, manifestRaw);
	if (!parsedManifest.success) {
		const first = parsedManifest.issues[0];
		throw new BackupError(
			'The backup manifest failed its check' +
				(first === undefined ? '.' : ': ' + first.message + '.') +
				' Nothing was restored.'
		);
	}
	const manifest = parsedManifest.output as BackupManifest;
	if (manifest.schemaVersion !== BACKUP_SCHEMA_VERSION) {
		throw new BackupError(
			'This backup uses schema version ' +
				String(manifest.schemaVersion) +
				', but this app reads version ' +
				String(BACKUP_SCHEMA_VERSION) +
				'. Update the app, then try again. Nothing was restored.'
		);
	}
	// The manifest file list must be exactly the entity files plus the
	// media files the manifest media list names: a removed entry can
	// no longer smuggle a tampered file past its checksum, and the ZIP
	// itself may hold no file the manifest does not name (other than
	// manifest.json). Every expected file is size + SHA-256 verified.
	if (manifest.includesMedia !== (manifest.media.length > 0)) {
		throw new BackupError(
			'The backup manifest media flag does not match its media list. Nothing was restored.'
		);
	}
	const seenMediaIds = new Set<string>();
	const seenMediaFiles = new Set<string>();
	for (const entry of manifest.media) {
		if (seenMediaIds.has(entry.id) || seenMediaFiles.has(entry.file)) {
			throw new BackupError(
				'The backup manifest lists media ' + entry.id + ' more than once. Nothing was restored.'
			);
		}
		seenMediaIds.add(entry.id);
		seenMediaFiles.add(entry.file);
	}
	const expectedFiles = new Set<string>([
		...BACKUP_ENTITIES.map((entity) => entity.file),
		...manifest.media.map((entry) => entry.file)
	]);
	if (expectedFiles.size !== BACKUP_ENTITIES.length + manifest.media.length) {
		throw new BackupError(
			'The backup manifest lists the same file for more than one entry. Nothing was restored.'
		);
	}
	for (const path of Object.keys(manifest.files)) {
		if (!expectedFiles.has(path)) {
			throw new BackupError(
				'The backup manifest lists unexpected file ' + path + '. Nothing was restored.'
			);
		}
	}
	for (const path of Object.keys(files)) {
		if (path !== 'manifest.json' && !expectedFiles.has(path)) {
			throw new BackupError(
				'The backup ZIP contains unexpected file ' + path + ', which the manifest does not list. Nothing was restored.'
			);
		}
	}
	for (const path of expectedFiles) {
		const expected = manifest.files[path];
		if (expected === undefined) {
			throw new BackupError(
				'The backup manifest does not list ' + path + '. Nothing was restored.'
			);
		}
		const bytes = files[path];
		if (bytes === undefined) {
			throw new BackupError(
				'The backup is missing ' + path + '. Nothing was restored.'
			);
		}
		if (bytes.length !== expected.bytes) {
			throw new BackupError(
				path +
					' has ' +
					String(bytes.length) +
					' bytes but the manifest says ' +
					String(expected.bytes) +
					'. The file may be damaged. Nothing was restored.'
			);
		}
		const actual = await sha256Hex(bytes);
		if (actual !== expected.sha256 || actual !== expected.sha256.toLowerCase()) {
			throw new BackupError(
				path +
					' failed its checksum check, so the backup may be damaged or changed.' +
					' Nothing was restored.'
			);
		}
	}
	const snapshot = emptySnapshot() as Record<BackupEntityName, unknown[]>;
	for (const entity of BACKUP_ENTITIES) {
		const bytes = files[entity.file];
		if (bytes === undefined) {
			throw new BackupError(
				'The backup is missing ' + entity.file + '. Nothing was restored.'
			);
		}
		let raw: unknown;
		try {
			raw = JSON.parse(strFromU8(bytes));
		} catch {
			throw new BackupError(entity.file + ' could not be read as JSON. Nothing was restored.');
		}
		if (!Array.isArray(raw)) {
			throw new BackupError(entity.file + ' is not a list of records. Nothing was restored.');
		}
		const expectedCount = manifest.entities[entity.name];
		if (expectedCount === undefined || expectedCount !== raw.length) {
			throw new BackupError(
				backupEntityLabel(entity.name) +
					' count does not match the manifest (' +
					String(raw.length) +
					' records in the file). Nothing was restored.'
			);
		}
		snapshot[entity.name] = validateEntityRecords(entity.name, raw);
	}
	const media: BackupMediaFile[] = [];
	for (const entry of manifest.media) {
		const bytes = files[entry.file];
		if (bytes === undefined) {
			throw new BackupError(
				'The backup is missing ' + entry.file + '. Nothing was restored.'
			);
		}
		media.push({
			id: entry.id,
			mediaKind: entry.mediaKind,
			contentType: entry.contentType,
			capturedAt: entry.capturedAt,
			width: entry.width,
			height: entry.height,
			data: new Uint8Array(bytes)
		});
	}
	const typedSnapshot = snapshot as BackupSnapshot;
	return {
		manifest,
		snapshot: typedSnapshot,
		media,
		referenceIssues: collectReferenceIssues(typedSnapshot, media)
	};
}

export interface RestorePreviewEntity {
	name: BackupEntityName;
	label: string;
	count: number;
	conflicts: number;
	conflictIds: string[];
	newCount: number;
}

export interface RestorePreview {
	exportedAt: string;
	schemaVersion: number;
	includesMedia: boolean;
	entities: RestorePreviewEntity[];
	mediaCount: number;
	mediaConflicts: number;
	totalRecords: number;
	totalConflicts: number;
	/** References that resolve neither inside the backup nor on this
	 * device (the caller supplies device ids). The preview must show
	 * these; they are not silently restored as dangling. */
	danglingReferences: BackupReferenceIssue[];
	danglingReferenceCount: number;
}

/** Per-entity preview for the confirmation step: how many records the
 * backup holds per entity, and how many ids already exist on this
 * device (those would be replaced by the backup versions). Existing
 * ids are supplied by the caller from the repositories, tombstones
 * included, so nothing about a conflict is hidden. */
export function buildRestorePreview(
	decoded: DecodedBackup,
	existingIds: Record<BackupEntityName, ReadonlySet<string>>,
	existingMediaIds: ReadonlySet<string>
): RestorePreview {
	const entities: RestorePreviewEntity[] = BACKUP_ENTITIES.map((entity) => {
		const records = decoded.snapshot[entity.name] as readonly unknown[];
		const conflicts = records
			.map((record) => recordId(record))
			.filter((id) => existingIds[entity.name].has(id));
		return {
			name: entity.name,
			label: entity.label,
			count: records.length,
			conflicts: conflicts.length,
			conflictIds: conflicts,
			newCount: records.length - conflicts.length
		};
	});
	const mediaConflicts = decoded.media.filter((item) => existingMediaIds.has(item.id)).length;
	const danglingReferences = (decoded.referenceIssues ?? []).filter((issue) =>
		issue.kind === 'media'
			? !existingMediaIds.has(issue.referencedId)
			: issue.referencedEntity === null ||
				!existingIds[issue.referencedEntity].has(issue.referencedId)
	);
	return {
		exportedAt: decoded.manifest.exportedAt,
		schemaVersion: decoded.manifest.schemaVersion,
		includesMedia: decoded.manifest.includesMedia,
		entities,
		mediaCount: decoded.media.length,
		mediaConflicts,
		totalRecords: entities.reduce((sum, entity) => sum + entity.count, 0) + decoded.media.length,
		totalConflicts:
			entities.reduce((sum, entity) => sum + entity.conflicts, 0) + mediaConflicts,
		danglingReferences,
		danglingReferenceCount: danglingReferences.length
	};
}

export interface RestoreWriter {
	putRecord(entity: BackupEntityName, record: unknown): Promise<void>;
	putMedia?(media: BackupMediaFile): Promise<void>;
}

export interface RestoreEntityReport {
	written: number;
	failed: Array<{ id: string; reason: string }>;
}

export interface RestoreReport {
	entities: Record<BackupEntityName, RestoreEntityReport>;
	media: RestoreEntityReport & { skipped: boolean };
	totalWritten: number;
	totalFailed: number;
}

/** Write a validated backup through the caller's writer, one record at
 * a time in restore order. A failed write is recorded with its reason
 * and the restore continues with the next record, so the report can
 * say exactly what was written and what was not. Records already on
 * the device that the backup does not mention are never touched. */
export async function applyRestore(
	decoded: DecodedBackup,
	writer: RestoreWriter,
	options: { onProgress?: (done: number, total: number) => void } = {}
): Promise<RestoreReport> {
	const entities = {} as Record<BackupEntityName, RestoreEntityReport>;
	for (const entity of BACKUP_ENTITIES) {
		entities[entity.name] = { written: 0, failed: [] };
	}
	const mediaReport: RestoreEntityReport & { skipped: boolean } = {
		written: 0,
		failed: [],
		skipped: writer.putMedia === undefined
	};
	const total =
		decoded.media.length +
		BACKUP_ENTITIES.reduce((sum, entity) => sum + decoded.snapshot[entity.name].length, 0);
	let done = 0;
	const reportProgress = () => {
		done += 1;
		options.onProgress?.(done, total);
	};
	for (const entity of BACKUP_ENTITIES) {
		const report = entities[entity.name];
		for (const record of decoded.snapshot[entity.name] as readonly unknown[]) {
			try {
				await writer.putRecord(entity.name, record);
				report.written += 1;
			} catch (cause) {
				report.failed.push({
					id: recordId(record),
					reason: cause instanceof Error ? cause.message : String(cause)
				});
			}
			reportProgress();
		}
	}
	if (writer.putMedia !== undefined) {
		for (const item of decoded.media) {
			try {
				await writer.putMedia(item);
				mediaReport.written += 1;
			} catch (cause) {
				mediaReport.failed.push({
					id: item.id,
					reason: cause instanceof Error ? cause.message : String(cause)
				});
			}
			reportProgress();
		}
	} else {
		for (const item of decoded.media) {
			mediaReport.failed.push({ id: item.id, reason: 'Media restore is not available here.' });
			reportProgress();
		}
	}
	const totalWritten =
		BACKUP_ENTITIES.reduce((sum, entity) => sum + entities[entity.name].written, 0) +
		mediaReport.written;
	const totalFailed =
		BACKUP_ENTITIES.reduce((sum, entity) => sum + entities[entity.name].failed.length, 0) +
		mediaReport.failed.length;
	return { entities, media: mediaReport, totalWritten, totalFailed };
}

export function emptyBackupSnapshot(): BackupSnapshot {
	return emptySnapshot();
}
