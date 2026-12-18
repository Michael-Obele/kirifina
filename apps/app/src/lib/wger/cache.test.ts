import { describe, expect, test } from 'bun:test';
import type { WgerExerciseRef } from './api.ts';
import {
	DEFAULT_WGER_CACHE_LIMITS,
	WgerMediaCache,
	cacheImagesForExercises,
	cachedExerciseFromRef,
	cachedImageFromRef,
	createMemoryWgerCacheBackend,
	exerciseCacheKey,
	parseCachedExercise,
	parseCachedImage,
	type WgerCacheLimits,
	type WgerCachedImageRecord
} from './cache.ts';

const INSTANCE = 'https://wger.de';
const NOW = '2026-12-18T10:00:00.000Z';

function exerciseRef(): WgerExerciseRef {
	return {
		id: 50,
		name: 'Barbell Triceps Extension',
		category: 'Arms',
		attribution: { author: 'sevae', licenceShortName: 'CC-BY-SA 4', licenceUrl: 'https://cc' },
		images: [
			{
				id: 359,
				imageUrl: 'https://wger.de/media/50/a.png',
				thumbnailUrl: 'https://wger.de/media/50/a.400.png',
				isMain: true,
				attribution: { author: 'Franpol', licenceShortName: 'CC-BY-SA 4', licenceUrl: 'https://cc' }
			}
		],
		videos: []
	};
}

function blob(size: number): Blob {
	return new Blob([new Uint8Array(size).fill(1)], { type: 'image/png' });
}

function imageRecord(overrides: Partial<WgerCachedImageRecord> = {}): WgerCachedImageRecord {
	const base = cachedImageFromRef(INSTANCE, exerciseRef(), exerciseRef().images[0], blob(4), NOW);
	return { ...base, ...overrides };
}

function limits(overrides: Partial<WgerCacheLimits> = {}): WgerCacheLimits {
	return { ...DEFAULT_WGER_CACHE_LIMITS, ...overrides };
}

describe('cache record parsing', () => {
	test('round-trips an exercise with its attribution through the backend', async () => {
		const backend = createMemoryWgerCacheBackend();
		const cache = new WgerMediaCache(backend);
		const record = cachedExerciseFromRef(INSTANCE, exerciseRef(), NOW);
		await cache.putExercise(record);
		const got = await cache.getExercise(exerciseCacheKey(INSTANCE, 50));
		expect(got).toEqual(record);
		expect(got?.images[0].attribution).toEqual({
			author: 'Franpol',
			licenceShortName: 'CC-BY-SA 4',
			licenceUrl: 'https://cc'
		});
		expect(backend.rows.exercises).toHaveLength(1);
	});

	test('round-trips videos and still parses rows cached before videos existed', async () => {
		const backend = createMemoryWgerCacheBackend();
		const cache = new WgerMediaCache(backend);
		const exercise: WgerExerciseRef = {
			...exerciseRef(),
			images: [],
			videos: [
				{
					id: 7,
					videoUrl: 'https://wger.de/media/v.mp4',
					thumbnailUrl: null,
					isMain: true,
					attribution: { author: 'A', licenceShortName: 'CC', licenceUrl: '' }
				}
			]
		};
		await cache.putExercise(cachedExerciseFromRef(INSTANCE, exercise, NOW));
		const got = await cache.getExercise(exerciseCacheKey(INSTANCE, 50));
		expect(got?.videos).toEqual(exercise.videos);

		const legacy = { ...cachedExerciseFromRef(INSTANCE, exerciseRef(), NOW) } as Record<string, unknown>;
		delete legacy.videos;
		expect(parseCachedExercise(legacy)?.videos).toEqual([]);
		expect(parseCachedExercise({ ...legacy, videos: [{ id: 'x' }] })).toBeNull();
	});

	test('round-trips an image blob with author and licence beside it', async () => {
		const backend = createMemoryWgerCacheBackend();
		const cache = new WgerMediaCache(backend);
		const record = imageRecord();
		await cache.putImage(record);
		const got = await cache.getImage(record.key);
		expect(got?.blob.size).toBe(4);
		expect(got?.author).toBe('Franpol');
		expect(got?.licenceShortName).toBe('CC-BY-SA 4');
		expect(got?.lastUsedAt).toBe(NOW);
	});

	test('corrupt rows are rejected and skipped by list', async () => {
		expect(parseCachedExercise(null)).toBeNull();
		expect(parseCachedExercise({ key: 'x', instanceUrl: INSTANCE, wgerId: 1, name: 'x' })).toBeNull();
		expect(parseCachedImage({ key: 'x', blob: 'not a blob' })).toBeNull();
		const backend = createMemoryWgerCacheBackend({
			exercises: [{ key: 'broken' }, null, cachedExerciseFromRef(INSTANCE, exerciseRef(), NOW)],
			images: [{ key: 'broken' }, imageRecord()]
		});
		const cache = new WgerMediaCache(backend);
		expect(await cache.listExercises(INSTANCE)).toHaveLength(1);
		expect(await cache.listImages()).toHaveLength(1);
	});

	test('list filters by instance so two wger servers never mix', async () => {
		const backend = createMemoryWgerCacheBackend();
		const cache = new WgerMediaCache(backend);
		await cache.putExercise(cachedExerciseFromRef(INSTANCE, exerciseRef(), NOW));
		await cache.putExercise(cachedExerciseFromRef('https://wger.local', exerciseRef(), NOW));
		expect(await cache.listExercises(INSTANCE)).toHaveLength(1);
		expect(await cache.listExercises()).toHaveLength(2);
	});
});

describe('cache eviction', () => {
	test('evicts the oldest-used image when the count cap is exceeded', async () => {
		let clock = 0;
		const cache = new WgerMediaCache(
			createMemoryWgerCacheBackend(),
			limits({ maxImages: 2 }),
			() => new Date(Date.UTC(2026, 11, 18, 0, 0, clock++))
		);
		await cache.putImage(imageRecord({ key: 'a', lastUsedAt: '2026-12-01T00:00:00.000Z' }));
		await cache.putImage(imageRecord({ key: 'b', lastUsedAt: '2026-12-02T00:00:00.000Z' }));
		await cache.putImage(imageRecord({ key: 'c', lastUsedAt: '2026-12-03T00:00:00.000Z' }));
		const remaining = (await cache.listImages()).map((image) => image.key).sort();
		expect(remaining).toEqual(['b', 'c']);
	});

	test('evicts by total bytes as well as count', async () => {
		const cache = new WgerMediaCache(createMemoryWgerCacheBackend(), limits({ maxImageBytes: 10 }));
		await cache.putImage(imageRecord({ key: 'old', blob: blob(6), bytes: 6, lastUsedAt: '2026-12-01T00:00:00.000Z' }));
		await cache.putImage(imageRecord({ key: 'new', blob: blob(6), bytes: 6, lastUsedAt: '2026-12-02T00:00:00.000Z' }));
		const remaining = await cache.listImages();
		expect(remaining.map((image) => image.key)).toEqual(['new']);
	});

	test('touching an image makes it survive the next eviction', async () => {
		const cache = new WgerMediaCache(
			createMemoryWgerCacheBackend(),
			limits({ maxImages: 2 }),
			() => new Date('2026-12-18T12:00:00.000Z')
		);
		await cache.putImage(imageRecord({ key: 'a', lastUsedAt: '2026-12-01T00:00:00.000Z' }));
		await cache.putImage(imageRecord({ key: 'b', lastUsedAt: '2026-12-02T00:00:00.000Z' }));
		await cache.touchImage('a');
		await cache.putImage(imageRecord({ key: 'c', lastUsedAt: '2026-12-03T00:00:00.000Z' }));
		const remaining = (await cache.listImages()).map((image) => image.key).sort();
		expect(remaining).toEqual(['a', 'c']);
	});

	test('caps exercise metadata and reports the removed keys', async () => {
		const cache = new WgerMediaCache(createMemoryWgerCacheBackend(), limits({ maxExercises: 1 }));
		await cache.putExercise({
			...cachedExerciseFromRef(INSTANCE, exerciseRef(), '2026-12-01T00:00:00.000Z')
		});
		await cache.putExercise({
			...cachedExerciseFromRef('https://wger.local', { ...exerciseRef(), id: 51 }, '2026-12-02T00:00:00.000Z')
		});
		const remaining = await cache.listExercises();
		expect(remaining).toHaveLength(1);
		expect(remaining[0].fetchedAt).toBe('2026-12-02T00:00:00.000Z');
		const removed = await cache.evict();
		expect(removed).toEqual([]);
	});

	test('clear empties both stores', async () => {
		const backend = createMemoryWgerCacheBackend();
		const cache = new WgerMediaCache(backend);
		await cache.putExercise(cachedExerciseFromRef(INSTANCE, exerciseRef(), NOW));
		await cache.putImage(imageRecord());
		await cache.clear();
		expect(backend.rows.exercises).toEqual([]);
		expect(backend.rows.images).toEqual([]);
	});
});

describe('cacheImagesForExercises', () => {
	test('reuses cached images, skips broken downloads, respects the cap', async () => {
		const cache = new WgerMediaCache(createMemoryWgerCacheBackend());
		const exercise = exerciseRef();
		const second: WgerExerciseRef = {
			...exercise,
			id: 51,
			name: 'Bench Press',
			images: [
				{ ...exercise.images[0], id: 400, imageUrl: 'https://wger.de/media/51/b.png' },
				{ ...exercise.images[0], id: 401, imageUrl: 'https://wger.de/media/51/c.png' }
			]
		};
		const requested: string[] = [];
		const source = {
			async fetchImage(url: string): Promise<Blob> {
				requested.push(url);
				if (url.endsWith('b.png')) throw new Error('404');
				return blob(3);
			}
		};
		// Seed one image so it is reused without a download.
		await cache.putImage(cachedImageFromRef(INSTANCE, exercise, exercise.images[0], blob(2), NOW));
		const done = await cacheImagesForExercises(cache, source, INSTANCE, [exercise, second], {
			maxImages: 2,
			now: () => new Date(NOW)
		});
		expect(done.map((image) => image.imageUrl)).toEqual([
			'https://wger.de/media/50/a.png',
			'https://wger.de/media/51/c.png'
		]);
		expect(requested).toEqual(['https://wger.de/media/51/b.png', 'https://wger.de/media/51/c.png']);
	});
});
