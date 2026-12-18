import { describe, expect, test } from 'bun:test';
import { exerciseMediaCounts, type WgerExerciseRef } from './api.ts';
import {
	WgerMediaCache,
	cachedExerciseFromRef,
	cachedImageFromRef,
	createMemoryWgerCacheBackend
} from './cache.ts';
import { WgerError } from './client.ts';
import {
	describeWgerMediaMatches,
	loadWgerMediaForExercise,
	type WgerMediaSource
} from './media.ts';

const INSTANCE = 'https://wger.de';
const NOW = () => new Date('2026-12-18T10:00:00.000Z');

function ref(id: number, name: string, imageId = id * 10): WgerExerciseRef {
	return {
		id,
		name,
		category: null,
		attribution: { author: 'Author ' + id, licenceShortName: 'CC-BY-SA 4', licenceUrl: 'https://cc' },
		images: [
			{
				id: imageId,
				imageUrl: 'https://wger.de/media/' + id + '.png',
				thumbnailUrl: 'https://wger.de/media/' + id + '.400.png',
				isMain: true,
				attribution: { author: 'Author ' + id, licenceShortName: 'CC-BY-SA 4', licenceUrl: 'https://cc' }
			}
		],
		videos: []
	};
}

function bareRef(id: number, name: string): WgerExerciseRef {
	return { ...ref(id, name), images: [] };
}

function videoRef(id: number, name: string): WgerExerciseRef {
	return {
		...bareRef(id, name),
		videos: [
			{
				id: id * 100,
				videoUrl: 'https://wger.de/media/' + id + '.mp4',
				thumbnailUrl: null,
				isMain: true,
				attribution: { author: 'Author ' + id, licenceShortName: 'CC-BY-SA 4', licenceUrl: 'https://cc' }
			}
		]
	};
}

function source(exercises: WgerExerciseRef[], fail?: Error): WgerMediaSource & { requests: string[] } {
	const requests: string[] = [];
	return {
		requests,
		instanceUrl: INSTANCE,
		async searchExercisesByName(name) {
			if (fail) throw fail;
			const { rankMatches } = await import('./match.ts');
			return { matches: rankMatches(name, exercises) };
		},
		async fetchImage(url) {
			requests.push(url);
			return new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
		}
	};
}

function cache(): WgerMediaCache {
	return new WgerMediaCache(createMemoryWgerCacheBackend(), undefined, NOW);
}

describe('loadWgerMediaForExercise online', () => {
	test('keeps only name matches, caches their metadata and images', async () => {
		const mediaCache = cache();
		const client = source([ref(51, 'Barbell Bench Press'), ref(3, 'Squat')]);
		const result = await loadWgerMediaForExercise('bench press', {
			cache: mediaCache,
			instanceUrl: INSTANCE,
			online: true,
			client,
			now: NOW
		});
		expect(result.state).toBe('matches');
		expect(result.exercises.map((exercise) => exercise.name)).toEqual(['Barbell Bench Press']);
		expect(result.images).toHaveLength(1);
		expect(result.images[0].author).toBe('Author 51');
		expect(client.requests).toEqual(['https://wger.de/media/51.png']);
		const cached = await mediaCache.listExercises(INSTANCE);
		expect(cached.map((exercise) => exercise.name)).toEqual(['Barbell Bench Press']);
		expect(cached[0].images[0].cacheKey).toBe('https://wger.de/media/51.png');
	});

	test('only matches that have pictures are downloaded', async () => {
		const client = source([bareRef(70, 'Bench Press'), ref(52, 'Barbell Bench Press')]);
		const result = await loadWgerMediaForExercise('bench press', {
			cache: cache(),
			instanceUrl: INSTANCE,
			online: true,
			client,
			now: NOW
		});
		expect(result.state).toBe('matches');
		expect(result.exercises).toHaveLength(2);
		expect(client.requests).toEqual(['https://wger.de/media/52.png']);
		expect(result.images.map((image) => image.exerciseId)).toEqual([52]);
	});

	test('a videos-only match reports videos, never imaginary media', async () => {
		const result = await loadWgerMediaForExercise('bench press', {
			cache: cache(),
			instanceUrl: INSTANCE,
			online: true,
			client: source([videoRef(53, 'Barbell Bench Press')]),
			now: NOW
		});
		expect(result.state).toBe('matches');
		expect(result.images).toEqual([]);
		expect(result.message).toBe('1 wger exercise matches, with videos only.');
		expect(exerciseMediaCounts(result.exercises[0])).toEqual({ pictures: 0, videos: 1 });
	});

	test('an honest empty state when nothing matches', async () => {
		const result = await loadWgerMediaForExercise('zzzz', {
			cache: cache(),
			instanceUrl: INSTANCE,
			online: true,
			client: source([ref(51, 'Barbell Bench Press')]),
			now: NOW
		});
		expect(result.state).toBe('empty');
		expect(result.message).toContain('zzzz');
	});
});

describe('loadWgerMediaForExercise offline', () => {
	test('shows cached images without any network call', async () => {
		const mediaCache = cache();
		const exercise = ref(51, 'Barbell Bench Press');
		const seeded = cachedExerciseFromRef(INSTANCE, exercise, NOW().toISOString());
		seeded.images[0].cacheKey = seeded.images[0].imageUrl;
		await mediaCache.putExercise(seeded);
		await mediaCache.putImage(cachedImageFromRef(INSTANCE, exercise, exercise.images[0], new Blob(['x']), NOW().toISOString()));
		const client = source([]);
		const result = await loadWgerMediaForExercise('bench press', {
			cache: mediaCache,
			instanceUrl: INSTANCE,
			online: false,
			client,
			now: NOW
		});
		expect(result.state).toBe('offline-cached');
		expect(result.images).toHaveLength(1);
		expect(client.requests).toEqual([]);
	});

	test('says none are cached when only names were saved', async () => {
		const mediaCache = cache();
		await mediaCache.putExercise({
			key: 'https://wger.de#51',
			instanceUrl: INSTANCE,
			wgerId: 51,
			name: 'Barbell Bench Press',
			category: null,
			attribution: { author: 'A', licenceShortName: 'CC-BY-SA 4', licenceUrl: 'https://cc' },
			images: [],
			videos: [],
			fetchedAt: NOW().toISOString()
		});
		const result = await loadWgerMediaForExercise('bench press', {
			cache: mediaCache,
			instanceUrl: INSTANCE,
			online: false,
			now: NOW
		});
		expect(result.state).toBe('offline-none');
		expect(result.message).toContain('no pictures are saved');
	});

	test('keeps video links in the offline metadata', async () => {
		const mediaCache = cache();
		await mediaCache.putExercise(
			cachedExerciseFromRef(INSTANCE, videoRef(53, 'Barbell Bench Press'), NOW().toISOString())
		);
		const result = await loadWgerMediaForExercise('bench press', {
			cache: mediaCache,
			instanceUrl: INSTANCE,
			online: false,
			now: NOW
		});
		expect(result.state).toBe('offline-none');
		expect(result.exercises[0].videos).toHaveLength(1);
		expect(result.exercises[0].videos[0].videoUrl).toBe('https://wger.de/media/53.mp4');
		expect(result.message).toContain('no pictures are saved');
	});

	test('nothing cached at all is still an honest offline state', async () => {
		const result = await loadWgerMediaForExercise('bench press', {
			cache: cache(),
			instanceUrl: INSTANCE,
			online: false,
			now: NOW
		});
		expect(result.state).toBe('offline-none');
		expect(result.message).toContain('no wger media is saved');
	});
});

describe('describeWgerMediaMatches', () => {
	test('claims pictures only when they exist', () => {
		expect(describeWgerMediaMatches([ref(1, 'A')])).toBe('1 wger exercise matches, 1 with pictures.');
		expect(describeWgerMediaMatches([ref(1, 'A'), ref(2, 'B')])).toBe(
			'2 wger exercises match, 2 with pictures.'
		);
		expect(describeWgerMediaMatches([ref(1, 'A'), bareRef(2, 'B')])).toBe(
			'2 wger exercises match, 1 with pictures.'
		);
		expect(describeWgerMediaMatches([bareRef(1, 'A')])).toBe(
			'1 wger exercise matches, but wger has no pictures for them yet.'
		);
		expect(describeWgerMediaMatches([bareRef(1, 'A'), bareRef(2, 'B')])).toBe(
			'2 wger exercises match, but wger has no pictures for them yet.'
		);
		expect(describeWgerMediaMatches([videoRef(1, 'A')])).toBe(
			'1 wger exercise matches, with videos only.'
		);
		expect(describeWgerMediaMatches([videoRef(1, 'A'), videoRef(2, 'B')])).toBe(
			'2 wger exercises match, with videos only.'
		);
	});
});

describe('loadWgerMediaForExercise failures', () => {
	test('maps a WgerError to an honest message and keeps cached images visible', async () => {
		const mediaCache = cache();
		const exercise = ref(51, 'Barbell Bench Press');
		const seeded = cachedExerciseFromRef(INSTANCE, exercise, NOW().toISOString());
		seeded.images[0].cacheKey = seeded.images[0].imageUrl;
		await mediaCache.putExercise(seeded);
		await mediaCache.putImage(cachedImageFromRef(INSTANCE, exercise, exercise.images[0], new Blob(['x']), NOW().toISOString()));
		const result = await loadWgerMediaForExercise('bench press', {
			cache: mediaCache,
			instanceUrl: INSTANCE,
			online: true,
			client: source([], new WgerError('auth', 'rejected', 403)),
			now: NOW
		});
		expect(result.state).toBe('error');
		expect(result.errorKind).toBe('auth');
		expect(result.message).toContain('rejected the API key');
		expect(result.images).toHaveLength(1);
	});
});
