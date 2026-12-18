import * as v from 'valibot';

/**
 * wger API shapes, validated at the boundary with Valibot before any
 * screen or cache sees them. Only the fields Kirifina reads are
 * validated; unknown fields are ignored, so a newer wger release keeps
 * working. Nothing here touches the network or storage.
 */

/** wger language id for English translations. */
export const WGER_ENGLISH_LANGUAGE_ID = 2;

export const WGER_DEFAULT_PAGE_SIZE = 20;
export const WGER_MAX_PAGE_SIZE = 100;

const WgerTranslationSchema = v.object({
	language: v.number(),
	name: v.string()
});

const WgerLicenseSchema = v.object({
	id: v.optional(v.number()),
	full_name: v.optional(v.nullable(v.string())),
	short_name: v.optional(v.nullable(v.string())),
	url: v.optional(v.nullable(v.string()))
});

const WgerThumbnailsSchema = v.optional(
	v.nullable(
		v.object({
			small: v.optional(v.nullable(v.string())),
			medium: v.optional(v.nullable(v.string()))
		})
	)
);

const WgerImageSchema = v.object({
	id: v.number(),
	image: v.string(),
	thumbnails: WgerThumbnailsSchema,
	is_main: v.optional(v.boolean(), false),
	license_title: v.optional(v.nullable(v.string())),
	license_object_url: v.optional(v.nullable(v.string())),
	license_author: v.optional(v.nullable(v.string()))
});

const WgerVideoSchema = v.object({
	id: v.number(),
	video: v.string(),
	thumbnail: v.optional(v.nullable(v.string())),
	is_main: v.optional(v.boolean(), false),
	license_title: v.optional(v.nullable(v.string())),
	license_object_url: v.optional(v.nullable(v.string())),
	license_author: v.optional(v.nullable(v.string()))
});

const WgerCategorySchema = v.object({
	id: v.optional(v.number()),
	name: v.string()
});

export const WgerExerciseInfoSchema = v.object({
	id: v.number(),
	category: v.optional(v.nullable(WgerCategorySchema)),
	license: v.optional(v.nullable(WgerLicenseSchema)),
	license_author: v.optional(v.nullable(v.string())),
	images: v.optional(v.array(WgerImageSchema), []),
	videos: v.optional(v.array(WgerVideoSchema), []),
	translations: v.array(WgerTranslationSchema)
});

export const WgerExerciseInfoPageSchema = v.object({
	count: v.number(),
	next: v.nullable(v.string()),
	previous: v.optional(v.nullable(v.string())),
	results: v.array(WgerExerciseInfoSchema)
});

export type WgerExerciseInfoPageRaw = v.InferOutput<typeof WgerExerciseInfoPageSchema>;

/** The authoritative per-exercise image list (exerciseimage endpoint).
 * count/next are optional because this is a best-effort extra read: a
 * missing envelope field must not throw away usable image entries. */
export const WgerExerciseImagePageSchema = v.object({
	count: v.optional(v.number(), 0),
	next: v.optional(v.nullable(v.string()), null),
	previous: v.optional(v.nullable(v.string())),
	results: v.array(WgerImageSchema)
});

/** Attribution carried with every image: the licence name and link plus
 * the author, all as the API reports them. Absent fields fall back to
 * the exercise-level licence and author, never to an invented value. */
export interface WgerAttribution {
	author: string;
	licenceShortName: string;
	licenceUrl: string;
}

export interface WgerImageRef {
	id: number;
	/** Full-size image URL (absolute against the instance). */
	imageUrl: string;
	/** Smallest available thumbnail, else the full image. */
	thumbnailUrl: string;
	isMain: boolean;
	attribution: WgerAttribution;
}

export interface WgerVideoRef {
	id: number;
	/** Video URL (absolute against the instance). */
	videoUrl: string;
	/** Optional poster thumbnail, else null (never the video itself). */
	thumbnailUrl: string | null;
	isMain: boolean;
	attribution: WgerAttribution;
}

export interface WgerExerciseRef {
	id: number;
	name: string;
	category: string | null;
	attribution: WgerAttribution;
	images: WgerImageRef[];
	videos: WgerVideoRef[];
}

export interface WgerExerciseInfoPage {
	count: number;
	next: string | null;
	exercises: WgerExerciseRef[];
}

export interface WgerExerciseImagePage {
	count: number;
	next: string | null;
	images: WgerImageRef[];
}

/** Picture and video counts for one exercise, as the UI shows them. */
export interface WgerMediaCounts {
	pictures: number;
	videos: number;
}

export function exerciseMediaCounts(exercise: {
	images: readonly unknown[];
	videos?: readonly unknown[];
}): WgerMediaCounts {
	return { pictures: exercise.images.length, videos: exercise.videos?.length ?? 0 };
}

/** True when wger actually has something to show for this exercise. */
export function hasExerciseMedia(exercise: {
	images: readonly unknown[];
	videos?: readonly unknown[];
}): boolean {
	const counts = exerciseMediaCounts(exercise);
	return counts.pictures > 0 || counts.videos > 0;
}

function nonEmpty(value: string | null | undefined): string | null {
	if (typeof value !== 'string') return null;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : null;
}

/** Resolve a possibly relative API media URL against the instance. Only
 * http(s) URLs are accepted, so a malicious payload cannot smuggle a
 * javascript: or data: URL into an <img src> or a fetch. */
export function resolveMediaUrl(instanceUrl: string, rawUrl: string): string | null {
	const trimmed = rawUrl.trim();
	if (trimmed.length === 0) return null;
	let parsed: URL;
	try {
		parsed = new URL(trimmed, instanceUrl);
	} catch {
		return null;
	}
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
	return parsed.toString();
}

/** The English (or first named) translation, or null when none has a name. */
export function exerciseName(
	translations: readonly { language: number; name: string }[],
	language = WGER_ENGLISH_LANGUAGE_ID
): string | null {
	const preferred = translations.find((t) => t.language === language && nonEmpty(t.name) !== null);
	if (preferred) return preferred.name.trim();
	for (const translation of translations) {
		const name = nonEmpty(translation.name);
		if (name !== null) return name;
	}
	return null;
}

export function attributionFor(
	image: { license_title?: string | null; license_object_url?: string | null; license_author?: string | null },
	exercise: {
		license_author?: string | null;
		license?: { short_name?: string | null; full_name?: string | null; url?: string | null } | null;
		/** Last resort when the image entry carries no licence fields of
		 * its own, e.g. the matched exercise's attribution. */
		attribution?: WgerAttribution;
	}
): WgerAttribution {
	return {
		author:
			nonEmpty(image.license_author) ??
			nonEmpty(exercise.license_author) ??
			exercise.attribution?.author ??
			'Unknown author',
		licenceShortName:
			nonEmpty(image.license_title) ??
			nonEmpty(exercise.license?.short_name) ??
			nonEmpty(exercise.license?.full_name) ??
			exercise.attribution?.licenceShortName ??
			'Unknown licence',
		licenceUrl:
			nonEmpty(image.license_object_url) ??
			nonEmpty(exercise.license?.url) ??
			exercise.attribution?.licenceUrl ??
			''
	};
}

/** Validate and map one exerciseinfo page. Throws with the Valibot issues
 * on a malformed payload; the client turns that into an honest
 * invalid-response error. */
export function parseExerciseInfoPage(
	raw: unknown,
	options: { instanceUrl: string; language?: number }
): WgerExerciseInfoPage {
	const page = v.parse(WgerExerciseInfoPageSchema, raw);
	const language = options.language ?? WGER_ENGLISH_LANGUAGE_ID;
	const exercises: WgerExerciseRef[] = [];
	for (const item of page.results) {
		const name = exerciseName(item.translations, language);
		if (name === null) continue;
		const images: WgerImageRef[] = [];
		for (const image of item.images ?? []) {
			const imageUrl = resolveMediaUrl(options.instanceUrl, image.image);
			if (imageUrl === null) continue;
			const thumbnail =
				resolveMediaUrl(options.instanceUrl, image.thumbnails?.medium ?? '') ??
				resolveMediaUrl(options.instanceUrl, image.thumbnails?.small ?? '') ??
				imageUrl;
			images.push({
				id: image.id,
				imageUrl,
				thumbnailUrl: thumbnail,
				isMain: image.is_main ?? false,
				attribution: attributionFor(image, item)
			});
		}
		const videos: WgerVideoRef[] = [];
		for (const video of item.videos ?? []) {
			const videoUrl = resolveMediaUrl(options.instanceUrl, video.video);
			if (videoUrl === null) continue;
			videos.push({
				id: video.id,
				videoUrl,
				thumbnailUrl: resolveMediaUrl(options.instanceUrl, video.thumbnail ?? ''),
				isMain: video.is_main ?? false,
				attribution: attributionFor(video, item)
			});
		}
		exercises.push({
			id: item.id,
			name,
			category: item.category?.name ?? null,
			attribution: attributionFor({}, item),
			images,
			videos
		});
	}
	return { count: page.count, next: page.next, exercises };
}

/** Validate and map one exerciseimage page (the authoritative image
 * list for a single exercise). Unusable image URLs are dropped; the
 * exercise's attribution fills in when an image entry has none. */
export function parseExerciseImagePage(
	raw: unknown,
	options: { instanceUrl: string; attribution?: WgerAttribution }
): WgerExerciseImagePage {
	const page = v.parse(WgerExerciseImagePageSchema, raw);
	const images: WgerImageRef[] = [];
	for (const image of page.results) {
		const imageUrl = resolveMediaUrl(options.instanceUrl, image.image);
		if (imageUrl === null) continue;
		const thumbnail =
			resolveMediaUrl(options.instanceUrl, image.thumbnails?.medium ?? '') ??
			resolveMediaUrl(options.instanceUrl, image.thumbnails?.small ?? '') ??
			imageUrl;
		images.push({
			id: image.id,
			imageUrl,
			thumbnailUrl: thumbnail,
			isMain: image.is_main ?? false,
			attribution: attributionFor(image, { attribution: options.attribution })
		});
	}
	return { count: page.count, next: page.next, images };
}
