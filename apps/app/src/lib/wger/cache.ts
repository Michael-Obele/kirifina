import type { WgerAttribution, WgerExerciseRef, WgerImageRef } from './api.ts';

/**
 * Local-only wger metadata and image cache. Records live in their own
 * IndexedDB database (see cache-store.ts), never in a synced store, a
 * backup or an export. Every image keeps its attribution fields beside
 * the blob, so a cached picture can always name its author and licence
 * even when the API is unreachable.
 *
 * The backend is an interface: the real IndexedDB adapter lives in
 * cache-store.ts and the tests drive an in-memory one, so round-trip
 * and eviction logic is exercised without a browser.
 */

export type WgerCacheStoreName = 'exercises' | 'images';

export interface WgerCacheBackend {
	getAll(store: WgerCacheStoreName): Promise<unknown[]>;
	get(store: WgerCacheStoreName, key: string): Promise<unknown | undefined>;
	put(store: WgerCacheStoreName, record: unknown): Promise<void>;
	delete(store: WgerCacheStoreName, key: string): Promise<void>;
	clear(store: WgerCacheStoreName): Promise<void>;
}

export interface WgerCachedImageMeta {
	id: number;
	imageUrl: string;
	thumbnailUrl: string;
	isMain: boolean;
	attribution: WgerAttribution;
	/** Cache key of the downloaded blob, or null when not downloaded yet. */
	cacheKey: string | null;
}

export interface WgerCachedVideoMeta {
	id: number;
	videoUrl: string;
	thumbnailUrl: string | null;
	isMain: boolean;
	attribution: WgerAttribution;
}

export interface WgerCachedExerciseRecord {
	/** instanceUrl + '#' + wger exercise id */
	key: string;
	instanceUrl: string;
	wgerId: number;
	name: string;
	category: string | null;
	attribution: WgerAttribution;
	images: WgerCachedImageMeta[];
	/** Video links only (never downloaded). Rows cached before videos
	 * were recorded parse as an empty list. */
	videos: WgerCachedVideoMeta[];
	fetchedAt: string;
}

export interface WgerCachedImageRecord {
	/** The image URL is the key: the same picture is cached once. */
	key: string;
	instanceUrl: string;
	exerciseId: number;
	exerciseName: string;
	imageUrl: string;
	thumbnailUrl: string;
	blob: Blob;
	bytes: number;
	author: string;
	licenceShortName: string;
	licenceUrl: string;
	sourceUrl: string;
	fetchedAt: string;
	lastUsedAt: string;
}

export interface WgerCacheLimits {
	maxImages: number;
	maxImageBytes: number;
	maxExercises: number;
}

export const DEFAULT_WGER_CACHE_LIMITS: WgerCacheLimits = {
	maxImages: 120,
	maxImageBytes: 48 * 1024 * 1024,
	maxExercises: 200
};

export function exerciseCacheKey(instanceUrl: string, wgerId: number): string {
	return instanceUrl + '#' + String(wgerId);
}

function isAttribution(value: unknown): value is WgerAttribution {
	if (typeof value !== 'object' || value === null) return false;
	const row = value as Record<string, unknown>;
	return (
		typeof row.author === 'string' &&
		typeof row.licenceShortName === 'string' &&
		typeof row.licenceUrl === 'string'
	);
}

function isImageMeta(value: unknown): value is WgerCachedImageMeta {
	if (typeof value !== 'object' || value === null) return false;
	const row = value as Record<string, unknown>;
	return (
		typeof row.id === 'number' &&
		typeof row.imageUrl === 'string' &&
		typeof row.thumbnailUrl === 'string' &&
		typeof row.isMain === 'boolean' &&
		isAttribution(row.attribution) &&
		(row.cacheKey === null || typeof row.cacheKey === 'string')
	);
}

function isVideoMeta(value: unknown): value is WgerCachedVideoMeta {
	if (typeof value !== 'object' || value === null) return false;
	const row = value as Record<string, unknown>;
	return (
		typeof row.id === 'number' &&
		typeof row.videoUrl === 'string' &&
		typeof row.isMain === 'boolean' &&
		(row.thumbnailUrl === null || typeof row.thumbnailUrl === 'string') &&
		isAttribution(row.attribution)
	);
}

/** Defensive parse of one stored exercise row; null means corrupt. */
export function parseCachedExercise(raw: unknown): WgerCachedExerciseRecord | null {
	if (typeof raw !== 'object' || raw === null) return null;
	const row = raw as Record<string, unknown>;
	if (typeof row.key !== 'string' || row.key.length === 0) return null;
	if (typeof row.instanceUrl !== 'string' || row.instanceUrl.length === 0) return null;
	if (typeof row.wgerId !== 'number') return null;
	if (typeof row.name !== 'string' || row.name.length === 0) return null;
	if (!isAttribution(row.attribution)) return null;
	if (!Array.isArray(row.images) || !row.images.every(isImageMeta)) return null;
	if (row.videos !== undefined && (!Array.isArray(row.videos) || !row.videos.every(isVideoMeta))) {
		return null;
	}
	if (typeof row.fetchedAt !== 'string') return null;
	return {
		key: row.key,
		instanceUrl: row.instanceUrl,
		wgerId: row.wgerId,
		name: row.name,
		category: typeof row.category === 'string' ? row.category : null,
		attribution: row.attribution,
		images: row.images,
		videos: Array.isArray(row.videos) ? row.videos : [],
		fetchedAt: row.fetchedAt
	};
}

/** Defensive parse of one stored image row; null means corrupt. */
export function parseCachedImage(raw: unknown): WgerCachedImageRecord | null {
	if (typeof raw !== 'object' || raw === null) return null;
	const row = raw as Record<string, unknown>;
	if (typeof row.key !== 'string' || row.key.length === 0) return null;
	if (!(row.blob instanceof Blob)) return null;
	if (typeof row.imageUrl !== 'string' || typeof row.thumbnailUrl !== 'string') return null;
	if (typeof row.bytes !== 'number' || row.bytes !== row.blob.size) return null;
	if (typeof row.author !== 'string' || typeof row.licenceShortName !== 'string') return null;
	if (typeof row.licenceUrl !== 'string') return null;
	if (typeof row.lastUsedAt !== 'string' || typeof row.fetchedAt !== 'string') return null;
	return {
		key: row.key,
		instanceUrl: typeof row.instanceUrl === 'string' ? row.instanceUrl : '',
		exerciseId: typeof row.exerciseId === 'number' ? row.exerciseId : 0,
		exerciseName: typeof row.exerciseName === 'string' ? row.exerciseName : '',
		imageUrl: row.imageUrl,
		thumbnailUrl: row.thumbnailUrl,
		blob: row.blob,
		bytes: row.bytes,
		author: row.author,
		licenceShortName: row.licenceShortName,
		licenceUrl: row.licenceUrl,
		sourceUrl: typeof row.sourceUrl === 'string' ? row.sourceUrl : row.imageUrl,
		fetchedAt: row.fetchedAt,
		lastUsedAt: row.lastUsedAt
	};
}

export function cachedExerciseFromRef(
	instanceUrl: string,
	exercise: WgerExerciseRef,
	nowIso: string
): WgerCachedExerciseRecord {
	return {
		key: exerciseCacheKey(instanceUrl, exercise.id),
		instanceUrl,
		wgerId: exercise.id,
		name: exercise.name,
		category: exercise.category,
		attribution: exercise.attribution,
		images: exercise.images.map((image) => ({
			id: image.id,
			imageUrl: image.imageUrl,
			thumbnailUrl: image.thumbnailUrl,
			isMain: image.isMain,
			attribution: image.attribution,
			cacheKey: null
		})),
		videos: exercise.videos.map((video) => ({
			id: video.id,
			videoUrl: video.videoUrl,
			thumbnailUrl: video.thumbnailUrl,
			isMain: video.isMain,
			attribution: video.attribution
		})),
		fetchedAt: nowIso
	};
}

export function cachedImageFromRef(
	instanceUrl: string,
	exercise: WgerExerciseRef,
	image: WgerImageRef,
	blob: Blob,
	nowIso: string
): WgerCachedImageRecord {
	return {
		key: image.imageUrl,
		instanceUrl,
		exerciseId: exercise.id,
		exerciseName: exercise.name,
		imageUrl: image.imageUrl,
		thumbnailUrl: image.thumbnailUrl,
		blob,
		bytes: blob.size,
		author: image.attribution.author,
		licenceShortName: image.attribution.licenceShortName,
		licenceUrl: image.attribution.licenceUrl,
		sourceUrl: image.imageUrl,
		fetchedAt: nowIso,
		lastUsedAt: nowIso
	};
}

export class WgerMediaCache {
	#backend: WgerCacheBackend;
	#limits: WgerCacheLimits;
	#now: () => Date;

	constructor(
		backend: WgerCacheBackend,
		limits: WgerCacheLimits = DEFAULT_WGER_CACHE_LIMITS,
		now: () => Date = () => new Date()
	) {
		this.#backend = backend;
		this.#limits = limits;
		this.#now = now;
	}

	async putExercise(record: WgerCachedExerciseRecord): Promise<void> {
		await this.#backend.put('exercises', record);
		await this.evict();
	}

	async getExercise(key: string): Promise<WgerCachedExerciseRecord | null> {
		return parseCachedExercise(await this.#backend.get('exercises', key));
	}

	/** Every valid cached exercise for one instance, newest first. */
	async listExercises(instanceUrl?: string): Promise<WgerCachedExerciseRecord[]> {
		const rows = await this.#backend.getAll('exercises');
		const out: WgerCachedExerciseRecord[] = [];
		for (const raw of rows) {
			const parsed = parseCachedExercise(raw);
			if (parsed === null) continue;
			if (instanceUrl !== undefined && parsed.instanceUrl !== instanceUrl) continue;
			out.push(parsed);
		}
		out.sort((a, b) => (a.fetchedAt < b.fetchedAt ? 1 : a.fetchedAt > b.fetchedAt ? -1 : 0));
		return out;
	}

	async putImage(record: WgerCachedImageRecord): Promise<void> {
		await this.#backend.put('images', record);
		await this.evict();
	}

	async getImage(key: string): Promise<WgerCachedImageRecord | null> {
		return parseCachedImage(await this.#backend.get('images', key));
	}

	async listImages(instanceUrl?: string): Promise<WgerCachedImageRecord[]> {
		const rows = await this.#backend.getAll('images');
		const out: WgerCachedImageRecord[] = [];
		for (const raw of rows) {
			const parsed = parseCachedImage(raw);
			if (parsed === null) continue;
			if (instanceUrl !== undefined && parsed.instanceUrl !== instanceUrl) continue;
			out.push(parsed);
		}
		return out;
	}

	/** Mark an image as just used, so eviction drops colder pictures first. */
	async touchImage(key: string): Promise<void> {
		const record = await this.getImage(key);
		if (record === null) return;
		await this.#backend.put('images', { ...record, lastUsedAt: this.#now().toISOString() });
	}

	async clear(): Promise<void> {
		await this.#backend.clear('exercises');
		await this.#backend.clear('images');
	}

	/** Enforce both caps, oldest-used images first and oldest exercise
	 * metadata first. Returns the deleted keys for the caller to log or
	 * assert on. */
	async evict(): Promise<string[]> {
		const removed: string[] = [];
		const images = await this.listImages();
		images.sort((a, b) =>
			a.lastUsedAt < b.lastUsedAt ? -1 : a.lastUsedAt > b.lastUsedAt ? 1 : a.key.localeCompare(b.key)
		);
		let totalBytes = images.reduce((sum, image) => sum + image.bytes, 0);
		let count = images.length;
		for (const image of images) {
			if (count <= this.#limits.maxImages && totalBytes <= this.#limits.maxImageBytes) break;
			await this.#backend.delete('images', image.key);
			removed.push(image.key);
			count -= 1;
			totalBytes -= image.bytes;
		}
		const exercises = await this.listExercises();
		if (exercises.length > this.#limits.maxExercises) {
			for (const exercise of exercises.slice(this.#limits.maxExercises)) {
				await this.#backend.delete('exercises', exercise.key);
				removed.push(exercise.key);
			}
		}
		return removed;
	}
}

/** Minimal in-memory backend for tests and for non-IndexedDB fallbacks. */
export function createMemoryWgerCacheBackend(
	seed: Partial<Record<WgerCacheStoreName, unknown[]>> = {}
): WgerCacheBackend & { rows: Record<WgerCacheStoreName, unknown[]> } {
	const rows: Record<WgerCacheStoreName, unknown[]> = {
		exercises: [...(seed.exercises ?? [])],
		images: [...(seed.images ?? [])]
	};
	const keyOf = (record: unknown): string | null => {
		if (typeof record !== 'object' || record === null) return null;
		const key = (record as Record<string, unknown>).key;
		return typeof key === 'string' ? key : null;
	};
	return {
		rows,
		async getAll(store) {
			return [...rows[store]];
		},
		async get(store, key) {
			return rows[store].find((record) => keyOf(record) === key);
		},
		async put(store, record) {
			const key = keyOf(record);
			if (key === null) throw new Error('cached records need a key');
			const index = rows[store].findIndex((existing) => keyOf(existing) === key);
			if (index >= 0) rows[store][index] = record;
			else rows[store].push(record);
		},
		async delete(store, key) {
			rows[store] = rows[store].filter((record) => keyOf(record) !== key);
		},
		async clear(store) {
			rows[store] = [];
		}
	};
}

export interface WgerImageSource {
	fetchImage(url: string): Promise<Blob>;
}

export interface CacheImagesOptions {
	maxImages?: number;
	now?: () => Date;
}

/** Download and cache images for matched exercises, best effort: one
 * broken picture is skipped, never failing the whole section, and the
 * cap keeps a long match list from pulling the whole instance. */
export async function cacheImagesForExercises(
	cache: WgerMediaCache,
	source: WgerImageSource,
	instanceUrl: string,
	exercises: readonly WgerExerciseRef[],
	options: CacheImagesOptions = {}
): Promise<WgerCachedImageRecord[]> {
	const maxImages = options.maxImages ?? 8;
	const now = options.now ?? (() => new Date());
	const done: WgerCachedImageRecord[] = [];
	for (const exercise of exercises) {
		for (const image of exercise.images) {
			if (done.length >= maxImages) return done;
			const existing = await cache.getImage(image.imageUrl);
			if (existing !== null) {
				await cache.touchImage(existing.key);
				done.push(existing);
				continue;
			}
			try {
				const blob = await source.fetchImage(image.imageUrl);
				const record = cachedImageFromRef(instanceUrl, exercise, image, blob, now().toISOString());
				await cache.putImage(record);
				done.push(record);
			} catch {
				// One unavailable picture is skipped; the rest still load.
			}
		}
	}
	return done;
}
