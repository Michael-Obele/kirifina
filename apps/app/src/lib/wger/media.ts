import type { WgerExerciseRef } from './api.ts';
import {
	cacheImagesForExercises,
	cachedExerciseFromRef,
	type WgerCachedImageRecord,
	type WgerImageSource,
	type WgerMediaCache
} from './cache.ts';
import { WgerError, describeWgerError, type WgerErrorKind } from './client.ts';
import { rankMatches } from './match.ts';

/**
 * Load orchestration for the "wger media" section on an exercise
 * surface. Kept out of the component so online, offline, empty and
 * error behaviour is unit-tested without a browser, and so a wger
 * problem can never leak into the logging path: this function only
 * reads and writes the local media cache.
 */

export type WgerMediaState = 'matches' | 'empty' | 'offline-cached' | 'offline-none' | 'error';

export interface WgerMediaResult {
	state: WgerMediaState;
	/** Matched wger exercises, newest fetch first. */
	exercises: WgerExerciseRef[];
	/** Cached pictures ready to display (blobs with attribution). */
	images: WgerCachedImageRecord[];
	message: string;
	errorKind?: WgerErrorKind;
}

/** The slice of WgerClient this module needs; tests inject a fake. */
export interface WgerMediaSource extends WgerImageSource {
	readonly instanceUrl: string;
	searchExercisesByName(name: string): Promise<{
		matches: { exercise: WgerExerciseRef; score: number }[];
	}>;
}

export interface LoadWgerMediaOptions {
	cache: WgerMediaCache;
	/** The configured instance, so cached rows stay scoped to it. */
	instanceUrl: string;
	online: boolean;
	/** Null when offline or not configured. */
	client?: WgerMediaSource | null;
	now?: () => Date;
	maxImages?: number;
	/** Matched exercises whose images are downloaded (cap on traffic). */
	maxExercisesWithImages?: number;
}

async function cachedImagesFor(
	cache: WgerMediaCache,
	exercises: readonly WgerExerciseRef[],
	maxImages: number
): Promise<WgerCachedImageRecord[]> {
	const out: WgerCachedImageRecord[] = [];
	for (const exercise of exercises) {
		for (const image of exercise.images) {
			if (out.length >= maxImages) return out;
			const record = await cache.getImage(image.imageUrl);
			if (record !== null) out.push(record);
		}
	}
	return out;
}

export async function loadWgerMediaForExercise(
	name: string,
	options: LoadWgerMediaOptions
): Promise<WgerMediaResult> {
	const query = name.trim();
	if (query.length === 0) {
		return { state: 'empty', exercises: [], images: [], message: 'Pick an exercise to see wger media.' };
	}
	const now = options.now ?? (() => new Date());
	const maxImages = options.maxImages ?? 8;
	const cache = options.cache;
	const cachedRecords = await cache.listExercises(options.instanceUrl);
	const cachedMatches = rankMatches(
		query,
		cachedRecords.map((record) => ({ id: record.wgerId, name: record.name }))
	).map((match) => {
		const record = cachedRecords.find((row) => row.wgerId === match.exercise.id);
		return record;
	});
	const cachedExercises: WgerExerciseRef[] = [];
	for (const record of cachedMatches) {
		if (record === undefined) continue;
		cachedExercises.push({
			id: record.wgerId,
			name: record.name,
			category: record.category,
			attribution: record.attribution,
			images: record.images.map((image) => ({
				id: image.id,
				imageUrl: image.imageUrl,
				thumbnailUrl: image.thumbnailUrl,
				isMain: image.isMain,
				attribution: image.attribution
			})),
			videos: record.videos.map((video) => ({
				id: video.id,
				videoUrl: video.videoUrl,
				thumbnailUrl: video.thumbnailUrl,
				isMain: video.isMain,
				attribution: video.attribution
			}))
		});
	}
	const cachedImages = await cachedImagesFor(cache, cachedExercises, maxImages);

	if (!options.online || options.client === undefined || options.client === null) {
		if (cachedImages.length > 0) {
			return {
				state: 'offline-cached',
				exercises: cachedExercises,
				images: cachedImages,
				message: 'Offline: showing wger media saved on this device.'
			};
		}
		return {
			state: 'offline-none',
			exercises: cachedExercises,
			images: [],
			message:
				cachedExercises.length > 0
					? 'Offline: wger matched this exercise before, but no pictures are saved on this device.'
					: 'Offline: no wger media is saved on this device for this exercise.'
		};
	}

	let matches: WgerExerciseRef[];
	try {
		const result = await options.client.searchExercisesByName(query);
		matches = result.matches.map((match) => match.exercise);
	} catch (cause) {
		const kind = cause instanceof WgerError ? cause.kind : 'unreachable';
		const suffix =
			cachedImages.length > 0 ? ' Showing the media saved on this device.' : '';
		return {
			state: 'error',
			exercises: cachedExercises,
			images: cachedImages,
			message: describeWgerError(cause) + suffix,
			errorKind: kind
		};
	}

	if (matches.length === 0) {
		return {
			state: 'empty',
			exercises: [],
			images: [],
			message: 'No wger exercise matches “' + query + '”.'
		};
	}

	const nowIso = now().toISOString();
	for (const match of matches) {
		await cache.putExercise(cachedExerciseFromRef(options.instanceUrl, match, nowIso));
	}
	// Only matches that actually have pictures are worth downloading:
	// a bare exercise would just burn the traffic cap.
	const withPictures = matches.filter((match) => match.images.length > 0);
	const images = await cacheImagesForExercises(
		cache,
		options.client,
		options.instanceUrl,
		withPictures.slice(0, options.maxExercisesWithImages ?? 2),
		{ maxImages, now }
	);
	const cachedKeys = new Map(images.map((image) => [image.imageUrl, image.key]));
	for (const match of matches) {
		const record = cachedExerciseFromRef(options.instanceUrl, match, nowIso);
		record.images = record.images.map((image) => ({
			...image,
			cacheKey: cachedKeys.get(image.imageUrl) ?? null
		}));
		await cache.putExercise(record);
	}
	return {
		state: 'matches',
		exercises: matches,
		images,
		message: describeWgerMediaMatches(matches)
	};
}

/**
 * Honest summary of what wger actually has for the matched exercises:
 * pictures when any exist, videos-only when that is all there is, and a
 * plain "no pictures yet" otherwise. Never claims media that is absent.
 */
export function describeWgerMediaMatches(exercises: readonly WgerExerciseRef[]): string {
	const total = exercises.length;
	const withPictures = exercises.filter((exercise) => exercise.images.length > 0).length;
	const withVideosOnly = exercises.filter(
		(exercise) => exercise.images.length === 0 && exercise.videos.length > 0
	).length;
	const lead = total === 1 ? '1 wger exercise matches' : total + ' wger exercises match';
	if (withPictures > 0) return lead + ', ' + withPictures + ' with pictures.';
	if (withVideosOnly > 0) return lead + ', with videos only.';
	return lead + ', but wger has no pictures for them yet.';
}
