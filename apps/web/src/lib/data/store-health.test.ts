import { describe, expect, test } from 'bun:test';
import {
	checkStoresHealth,
	evaluateDatabaseHealth,
	type StoreHealth,
	type StoreToCheck
} from './store-health';

function store(partial: Partial<StoreToCheck>): StoreToCheck {
	return {
		database: 'Kirifina records store',
		expectedVersion: 1,
		expectedStores: ['workouts', 'sets'],
		open: async () => ({ version: 1, storeNames: ['workouts', 'sets'] }),
		...partial
	};
}

describe('evaluateDatabaseHealth', () => {
	test('matching version and stores is ok, extra stores included', () => {
		const health = evaluateDatabaseHealth(
			'Kirifina records store',
			{ version: 1, storeNames: ['workouts', 'sets', 'future-store'] },
			1,
			['workouts', 'sets']
		);
		expect(health).toEqual({ status: 'ok' });
	});

	test('version mismatch offers recovery with the found and expected versions', () => {
		const health = evaluateDatabaseHealth(
			'Kirifina records store',
			{ version: 2, storeNames: ['workouts', 'sets'] },
			1,
			['workouts', 'sets']
		);
		expect(health.status).toBe('recovery');
		if (health.status === 'recovery') {
			expect(health.reason).toBe('version-mismatch');
			expect(health.database).toBe('Kirifina records store');
			expect(health.detail).toContain('version 2');
			expect(health.detail).toContain('expects version 1');
		}
	});

	test('missing expected stores offers recovery naming them', () => {
		const health = evaluateDatabaseHealth(
			'Photos and videos store',
			{ version: 1, storeNames: ['blobs'] },
			1,
			['blobs', 'thumbnails']
		);
		expect(health.status).toBe('recovery');
		if (health.status === 'recovery') {
			expect(health.reason).toBe('missing-stores');
			expect(health.detail).toContain('thumbnails');
		}
	});
});

describe('checkStoresHealth', () => {
	test('all stores open and valid is ok', async () => {
		const health = await checkStoresHealth([store({}), store({ database: 'Photos and videos store' })]);
		expect(health).toEqual({ status: 'ok' });
	});

	test('a failed open (newer store version) offers recovery, modifies nothing', async () => {
		const health = await checkStoresHealth([
			store({
				open: async () => {
					throw new Error('VersionError: requested version is lower than existing');
				}
			})
		]);
		expect(health.status).toBe('recovery');
		if (health.status === 'recovery') {
			expect(health.reason).toBe('open-failed');
			expect(health.detail).toContain('VersionError');
		}
	});

	test('a blocked open that never settles is reported as blocked', async () => {
		const health = await checkStoresHealth(
			[
				store({
					open: () => new Promise(() => undefined)
				})
			],
			{ timeoutMs: 10 }
		);
		expect(health.status).toBe('recovery');
		if (health.status === 'recovery') {
			expect(health.reason).toBe('blocked');
			expect(health.detail).toContain('another tab');
		}
	});

	test('second store problem is reported after the first passes', async () => {
		const health = await checkStoresHealth([
			store({}),
			store({
				database: 'Photos and videos store',
				open: async () => ({ version: 3, storeNames: ['blobs'] })
			})
		]);
		expect(health.status).toBe('recovery');
		if (health.status === 'recovery') {
			expect(health.reason).toBe('version-mismatch');
			expect(health.database).toBe('Photos and videos store');
		}
	});

	test('a synchronous opener throw is an open failure, not a crash', async () => {
		const health: StoreHealth = await checkStoresHealth([
			store({
				open: () => {
					throw new Error('no indexedDB here');
				}
			})
		]);
		expect(health.status).toBe('recovery');
		if (health.status === 'recovery') expect(health.reason).toBe('open-failed');
	});
});
