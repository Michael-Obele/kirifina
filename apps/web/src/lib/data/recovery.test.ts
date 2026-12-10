import { describe, expect, test } from 'bun:test';
import { createBackupZip, decodeBackupZip, type BackupSnapshot, type DecodedBackup } from '../backup/backup';
import { evaluateDatabaseHealth, checkStoresHealth, type StoreHealth } from './store-health';
import { restoreFromBackupIntoRecoveredStore, startFreshStore, type RecoveryDeps } from './recovery';

function uuid(n: number): string {
	return '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
}

function meta(n: number) {
	const at = '2026-12-02T10:00:00.000Z';
	return { id: uuid(n), version: 1, createdAt: at, updatedAt: at, deletedAt: null };
}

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
		places: [],
		routines: [],
		routineDays: [],
		routineExercises: [],
		customExercises: [],
		workouts: [
			{
				...meta(7),
				date: '2026-12-02',
				title: 'Push day',
				routineId: null,
				routineDayId: null,
				placeId: null,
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
			}
		],
		bodyRecords: [],
		photos: [],
		journalEntries: [],
		aiPlanDrafts: []
	};
}

async function decodedFixture(): Promise<DecodedBackup> {
	const zip = await createBackupZip(fixtureSnapshot(), {
		exportedAt: '2026-12-10T08:00:00.000Z'
	});
	return decodeBackupZip(zip);
}

/** Fake device store: junk rows while "corrupt", empty after reset. */
class FakeDevice {
	records = new Map<string, unknown>();
	healthy = false;
	resetCalls = 0;

	constructor() {
		this.records.set('junk-workout', { id: 'junk-workout', title: 'Unreadable' });
	}

	deps(): RecoveryDeps {
		return {
			resetStore: async () => {
				this.resetCalls += 1;
				this.records.clear();
				this.healthy = true;
			},
			createWriter: () => ({
				putRecord: async (entity, record) => {
					const id = (record as { id: string }).id;
					this.records.set(entity + ':' + id, record);
				}
			}),
			verifyHealth: async (): Promise<StoreHealth> =>
				evaluateDatabaseHealth(
					'Kirifina records store',
					{ version: this.healthy ? 1 : 2, storeNames: ['workouts', 'sets'] },
					1,
					['workouts', 'sets']
				)
		};
	}
}

describe('corrupt-store recovery', () => {
	test('version mismatch offers recovery before anything is touched', async () => {
		const device = new FakeDevice();
		const health = await checkStoresHealth([
			{
				database: 'Kirifina records store',
				expectedVersion: 1,
				expectedStores: ['workouts', 'sets'],
				open: async () => ({ version: 2, storeNames: ['workouts', 'sets'] })
			}
		]);
		expect(health.status).toBe('recovery');
		expect(device.records.has('junk-workout')).toBe(true);
		expect(device.resetCalls).toBe(0);
	});

	test('restore from backup: reset, records back, store opens', async () => {
		const device = new FakeDevice();
		const decoded = await decodedFixture();

		const result = await restoreFromBackupIntoRecoveredStore(decoded, device.deps());

		expect(result.health).toEqual({ status: 'ok' });
		expect(result.report.totalWritten).toBe(3);
		expect(result.report.totalFailed).toBe(0);
		expect(device.resetCalls).toBe(1);
		expect(device.records.has('junk-workout')).toBe(false);
		expect(device.records.has('profiles:' + uuid(1))).toBe(true);
		expect(device.records.has('workouts:' + uuid(7))).toBe(true);
		expect(device.records.has('sets:' + uuid(8))).toBe(true);
	});

	test('fresh start: store empty but opens', async () => {
		const device = new FakeDevice();
		const deps = device.deps();

		const health = await startFreshStore({
			resetStore: deps.resetStore,
			verifyHealth: deps.verifyHealth
		});

		expect(health).toEqual({ status: 'ok' });
		expect(device.records.size).toBe(0);
		expect(device.resetCalls).toBe(1);
	});

	test('a failed reset writes nothing', async () => {
		const device = new FakeDevice();
		const decoded = await decodedFixture();
		let writes = 0;
		let error: unknown = null;
		try {
			await restoreFromBackupIntoRecoveredStore(decoded, {
				resetStore: async () => {
					throw new Error('another tab is using the store');
				},
				createWriter: () => ({
					putRecord: async () => {
						writes += 1;
					}
				}),
				verifyHealth: async () => ({ status: 'ok' })
			});
		} catch (cause) {
			error = cause;
		}
		expect(error instanceof Error ? error.message : '').toContain('another tab');
		expect(writes).toBe(0);
		expect(device.records.has('junk-workout')).toBe(true);
	});

	test('a partial restore is not reported as recovered', async () => {
		const device = new FakeDevice();
		const decoded = await decodedFixture();
		const deps = device.deps();
		const result = await restoreFromBackupIntoRecoveredStore(decoded, {
			resetStore: deps.resetStore,
			createWriter: () => ({
				putRecord: async (entity, record) => {
					if (entity === 'sets') throw new Error('disk full (simulated)');
					const id = (record as { id: string }).id;
					device.records.set(entity + ':' + id, record);
				}
			}),
			verifyHealth: deps.verifyHealth
		});
		expect(result.health).toEqual({ status: 'ok' });
		expect(result.report.totalFailed).toBe(1);
		expect(result.recovered).toBe(false);
		expect(result.report.entities.sets.failed).toEqual([
			{ id: uuid(8), reason: 'disk full (simulated)' }
		]);
	});

	test('a clean restore is reported as recovered', async () => {
		const device = new FakeDevice();
		const decoded = await decodedFixture();
		const result = await restoreFromBackupIntoRecoveredStore(decoded, device.deps());
		expect(result.recovered).toBe(true);
	});
});
