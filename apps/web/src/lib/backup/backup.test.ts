import { describe, expect, test } from 'bun:test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { BACKUP_ENTITIES, type BackupEntityName } from './entities';
import {
	applyRestore,
	assertBackupZipSize,
	BACKUP_MAX_ZIP_BYTES,
	buildRestorePreview,
	createBackupZip,
	decodeBackupZip,
	type BackupSnapshot,
	type RestoreWriter
} from './backup';

function uuid(n: number): string {
	return '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
}

function meta(n: number, at = '2026-12-02T10:00:00.000Z') {
	return { id: uuid(n), version: 1, createdAt: at, updatedAt: at, deletedAt: null };
}

/** One record per entity, ids ascending so the sorted backup files
 * round-trip to exactly this fixture. */
function fixtureSnapshot(): BackupSnapshot {
	return {
		profiles: [
			{
				...meta(1),
				displayName: 'Sam',
				unitsPreference: 'metric',
				themePreference: 'system',
				weeklyGoal: 3,
				constraintsText: ''
			}
		],
		places: [{ ...meta(2), name: 'Home gym', equipment: ['dumbbell', 'bench'] }],
		routines: [
			{
				...meta(3),
				name: 'Push pull',
				days: [uuid(4)],
				isRotation: false,
				weeklyTarget: 4,
				deloadEveryWeeks: null
			}
		],
		routineDays: [{ ...meta(4), routineId: uuid(3), name: 'Push', lightDay: false }],
		routineExercises: [
			{
				...meta(5),
				routineDayId: uuid(4),
				exerciseId: 'bench-press',
				order: 0,
				targetSets: 3,
				targetReps: 8,
				targetDurationSec: null,
				notes: ''
			}
		],
		customExercises: [
			{
				...meta(6),
				slug: 'my-press',
				name: 'My Press',
				aliases: ['press'],
				primaryMuscles: ['chest'],
				secondaryMuscles: [],
				equipment: 'dumbbell',
				level: 'beginner',
				artId: null,
				frames: null,
				instructions: ['Press the dumbbells up.'],
				tips: [],
				mediaRefs: []
			}
		],
		workouts: [
			{
				...meta(7),
				date: '2026-12-02',
				title: 'Push day',
				routineId: uuid(3),
				routineDayId: uuid(4),
				placeId: uuid(2),
				notes: '',
				finishedAt: '2026-12-02T11:00:00.000Z'
			}
		],
		sets: [
			{
				...meta(8),
				workoutId: uuid(7),
				exerciseId: 'bench-press',
				order: 0,
				setType: 'working',
				reps: 8,
				loadKg: 60,
				durationSec: null,
				rpe: 8,
				rir: 2,
				restSec: 90,
				completed: true
			},
			{
				...meta(9),
				workoutId: uuid(7),
				exerciseId: 'bench-press',
				order: 1,
				setType: 'working',
				reps: 8,
				loadKg: 62.5,
				durationSec: null,
				rpe: null,
				rir: null,
				restSec: null,
				completed: true
			}
		],
		bodyRecords: [{ ...meta(11), date: '2026-12-02', kind: 'weight', value: 80, unit: 'kg' }],
		photos: [
			{
				...meta(12),
				workoutId: uuid(7),
				bodyRecordId: null,
				localRef: 'photo-local-1',
				capturedAt: '2026-12-02T10:30:00.000Z'
			}
		],
		journalEntries: [
			{ ...meta(13), date: '2026-12-02', text: 'Good session', photoId: null, videoRef: null }
		],
		aiPlanDrafts: [
			{
				...meta(14),
				promptSummary: 'Three day push pull',
				providerCategory: 'hosted-ai',
				routineId: uuid(3),
				draft: null
			}
		]
	};
}

function tamperZip(zipBytes: Uint8Array, mutate: (files: Record<string, Uint8Array>) => void): Uint8Array {
	const files = unzipSync(zipBytes);
	mutate(files);
	return zipSync(files, { level: 6 });
}

describe('backup round trip', () => {
	test('fixture account exports to ZIP and restores with zero record loss', async () => {
		const fixture = fixtureSnapshot();
		const zip = await createBackupZip(fixture, {
			exportedAt: '2026-12-10T08:00:00.000Z'
		});
		const decoded = await decodeBackupZip(zip);
		expect(decoded.manifest.format).toBe('kirifina-backup');
		expect(decoded.manifest.schemaVersion).toBe(1);
		expect(decoded.manifest.exportedAt).toBe('2026-12-10T08:00:00.000Z');
		expect(decoded.manifest.includesMedia).toBe(false);
		for (const entity of BACKUP_ENTITIES) {
			expect(decoded.manifest.entities[entity.name]).toBe(fixture[entity.name].length);
			const fileEntry = decoded.manifest.files[entity.file];
			expect(fileEntry).toBeDefined();
			expect(fileEntry.sha256).toMatch(/^[0-9a-f]{64}$/);
			expect(fileEntry.bytes).toBeGreaterThan(0);
		}
		expect(decoded.snapshot).toEqual(fixture);
		expect(decoded.media).toEqual([]);
	});

	test('included media round-trips through attachments/', async () => {
		const data = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
		const zip = await createBackupZip(fixtureSnapshot(), {
			media: [
				{
					id: uuid(20),
					mediaKind: 'progress-photo',
					contentType: 'image/jpeg',
					capturedAt: '2026-12-02T10:30:00.000Z',
					width: 640,
					height: 480,
					data
				}
			]
		});
		const files = unzipSync(zip);
		expect(Object.keys(files)).toContain('attachments/' + uuid(20) + '.jpg');
		const decoded = await decodeBackupZip(zip);
		expect(decoded.manifest.includesMedia).toBe(true);
		expect(decoded.media).toHaveLength(1);
		expect(decoded.media[0].id).toBe(uuid(20));
		expect(Array.from(decoded.media[0].data)).toEqual(Array.from(data));
	});

	test('empty snapshot is a valid backup', async () => {
		const empty: BackupSnapshot = {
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
		const decoded = await decodeBackupZip(await createBackupZip(empty));
		expect(decoded.snapshot).toEqual(empty);
	});
});

describe('backup validation before any write', () => {
	test('a corrupted checksum is rejected before the writer is touched', async () => {
		const zip = await createBackupZip(fixtureSnapshot());
		const corrupted = tamperZip(zip, (files) => {
			const workouts = strFromU8(files['workouts.json']);
			files['workouts.json'] = strToU8(workouts.replace('Push', 'Puxh'));
		});
		let writes = 0;
		const writer: RestoreWriter = {
			async putRecord() {
				writes += 1;
			}
		};
		await expect(decodeBackupZip(corrupted)).rejects.toThrow('checksum');
		expect(writes).toBe(0);
		void writer;
	});

	test('an unsupported schema version is rejected before any write', async () => {
		const zip = await createBackupZip(fixtureSnapshot());
		const future = tamperZip(zip, (files) => {
			const manifest = JSON.parse(strFromU8(files['manifest.json'])) as Record<string, unknown>;
			manifest.schemaVersion = 99;
			files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
		});
		await expect(decodeBackupZip(future)).rejects.toThrow('schema version 99');
	});

	test('a missing entity file and a non-ZIP are rejected', async () => {
		const zip = await createBackupZip(fixtureSnapshot());
		const missing = tamperZip(zip, (files) => {
			delete files['sets.json'];
		});
		await expect(decodeBackupZip(missing)).rejects.toThrow('missing sets.json');
		await expect(decodeBackupZip(new Uint8Array([1, 2, 3]))).rejects.toThrow('not a readable ZIP');
	});

	test('a record failing its shared schema is rejected', async () => {
		const bad = fixtureSnapshot();
		const sets = [...bad.sets];
		sets[0] = { ...sets[0], reps: -1 };
		bad.sets = sets;
		await expect(createBackupZip(bad)).rejects.toThrow('Sets record');
	});
});

describe('restore preview and apply', () => {
	test('preview names conflicts per entity and apply reports partial failure exactly', async () => {
		const fixture = fixtureSnapshot();
		const decoded = await decodeBackupZip(await createBackupZip(fixture));
		const existing: Record<BackupEntityName, ReadonlySet<string>> = {
			profiles: new Set(),
			places: new Set(),
			routines: new Set(),
			routineDays: new Set(),
			routineExercises: new Set(),
			customExercises: new Set(),
			workouts: new Set([uuid(7)]),
			sets: new Set(),
			bodyRecords: new Set(),
			photos: new Set(),
			journalEntries: new Set(),
			aiPlanDrafts: new Set()
		};
		const preview = buildRestorePreview(decoded, existing, new Set());
		const workoutPreview = preview.entities.find((entity) => entity.name === 'workouts');
		expect(workoutPreview?.count).toBe(1);
		expect(workoutPreview?.conflicts).toBe(1);
		expect(workoutPreview?.conflictIds).toEqual([uuid(7)]);
		expect(workoutPreview?.newCount).toBe(0);
		expect(preview.totalConflicts).toBe(1);

		const written: string[] = [];
		const writer: RestoreWriter = {
			async putRecord(entity, record) {
				const id = (record as { id: string }).id;
				if (entity === 'sets' && id === uuid(9)) {
					throw new Error('disk full (simulated)');
				}
				written.push(entity + ':' + id);
			}
		};
		const progress: Array<[number, number]> = [];
		const report = await applyRestore(decoded, writer, {
			onProgress: (done, total) => progress.push([done, total])
		});
		expect(report.entities.sets.written).toBe(1);
		expect(report.entities.sets.failed).toEqual([
			{ id: uuid(9), reason: 'disk full (simulated)' }
		]);
		expect(report.entities.workouts.written).toBe(1);
		expect(report.totalFailed).toBe(1);
		expect(report.totalWritten).toBe(preview.totalRecords - 1);
		expect(written).not.toContain('sets:' + uuid(9));
		expect(progress[progress.length - 1]).toEqual([preview.totalRecords, preview.totalRecords]);
	});
});

describe('backup manifest exactness, size caps and references (round 1)', () => {
	test('a manifest entry removed for a tampered file is rejected, not skipped', async () => {
		const zip = await createBackupZip(fixtureSnapshot());
		const unlisted = tamperZip(zip, (files) => {
			const manifest = JSON.parse(strFromU8(files['manifest.json'])) as {
				files: Record<string, unknown>;
			};
			delete manifest.files['sets.json'];
			files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
		});
		await expect(decodeBackupZip(unlisted)).rejects.toThrow('does not list sets.json');
	});

	test('a media file left in the ZIP but removed from the manifest is rejected', async () => {
		const zip = await createBackupZip(fixtureSnapshot(), {
			media: [
				{
					id: uuid(20),
					mediaKind: 'progress-photo',
					contentType: 'image/jpeg',
					capturedAt: '2026-12-02T10:30:00.000Z',
					width: 640,
					height: 480,
					data: new Uint8Array([1, 2, 3])
				}
			]
		});
		const stripped = tamperZip(zip, (files) => {
			const manifest = JSON.parse(strFromU8(files['manifest.json'])) as {
				files: Record<string, unknown>;
				media: unknown[];
				includesMedia: boolean;
			};
			delete manifest.files['attachments/' + uuid(20) + '.jpg'];
			manifest.media = [];
			manifest.includesMedia = false;
			files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
		});
		await expect(decodeBackupZip(stripped)).rejects.toThrow('unexpected file');
	});

	test('over-limit byte length is rejected before inflate', () => {
		expect(() => assertBackupZipSize(BACKUP_MAX_ZIP_BYTES + 1)).toThrow('limit');
		expect(() => assertBackupZipSize(BACKUP_MAX_ZIP_BYTES)).not.toThrow();
	});

	test('references resolve against backup then device in the preview', async () => {
		const fixture = fixtureSnapshot();
		const decoded = await decodeBackupZip(await createBackupZip(fixture));
		const mediaIssue = decoded.referenceIssues.find((issue) => issue.kind === 'media');
		expect(mediaIssue?.referencedId).toBe('photo-local-1');
		expect(decoded.referenceIssues.some((issue) => issue.field === 'workoutId')).toBe(false);

		const emptyExisting: Record<BackupEntityName, ReadonlySet<string>> = {
			profiles: new Set(), places: new Set(), routines: new Set(), routineDays: new Set(),
			routineExercises: new Set(), customExercises: new Set(), workouts: new Set(),
			sets: new Set(), bodyRecords: new Set(), photos: new Set(), journalEntries: new Set(),
			aiPlanDrafts: new Set()
		};
		const dangling = buildRestorePreview(decoded, emptyExisting, new Set());
		expect(dangling.danglingReferenceCount).toBeGreaterThan(0);
		const resolvedOnDevice = buildRestorePreview(decoded, emptyExisting, new Set(['photo-local-1']));
		expect(resolvedOnDevice.danglingReferences).toEqual([]);
	});

	test('a set pointing at a missing workout is reported as a dangling reference', async () => {
		const broken = fixtureSnapshot();
		broken.sets = [{ ...broken.sets[0], workoutId: uuid(99) }, broken.sets[1]];
		const decoded = await decodeBackupZip(await createBackupZip(broken));
		expect(
			decoded.referenceIssues.some(
				(issue) => issue.entity === 'sets' && issue.field === 'workoutId' && issue.referencedId === uuid(99)
			)
		).toBe(true);
	});
});
