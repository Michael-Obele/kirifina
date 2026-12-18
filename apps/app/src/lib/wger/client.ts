import { validateWgerInstanceUrl } from '../ai/secure-key-store.ts';
import {
	WGER_ENGLISH_LANGUAGE_ID,
	WGER_MAX_PAGE_SIZE,
	exerciseMediaCounts,
	hasExerciseMedia,
	parseExerciseImagePage,
	parseExerciseInfoPage,
	type WgerAttribution,
	type WgerExerciseInfoPage,
	type WgerExerciseRef,
	type WgerImageRef
} from './api.ts';
import { rankMatchesByMedia, type ExerciseMatch } from './match.ts';

/**
 * Typed wger API client (optional media source). Public reads need no
 * key; a key, when saved, is sent only to the configured instance as
 * `Authorization: Token <key>` and never to image hosts. Every failure
 * is reported with an honest kind so the UI can say what happened:
 * unreachable, auth failed, rate limited or invalid response.
 *
 * The client keeps the key in a private field, so serializing an
 * instance (JSON.stringify, console.log of own properties) cannot leak
 * it; error messages are built without it too.
 */

export type WgerErrorKind =
	| 'invalid-url'
	| 'unreachable'
	| 'auth'
	| 'rate-limited'
	| 'invalid-response';

export class WgerError extends Error {
	readonly kind: WgerErrorKind;
	readonly status: number | null;

	constructor(kind: WgerErrorKind, message: string, status: number | null = null) {
		super(message);
		this.name = 'WgerError';
		this.kind = kind;
		this.status = status;
	}
}

/** Honest, key-free copy for any wger failure. */
export function describeWgerError(cause: unknown): string {
	if (cause instanceof WgerError) {
		switch (cause.kind) {
			case 'invalid-url':
				return cause.message;
			case 'auth':
				return 'wger rejected the API key. Check the key in your wger account settings, or remove it to browse public exercises.';
			case 'rate-limited':
				return 'wger is rate limiting this device. Wait a minute, then try again.';
			case 'unreachable':
				return 'wger could not be reached from this device. Check the internet connection and the instance URL, then try again.';
			case 'invalid-response':
				return 'wger answered with something Kirifina could not read. The instance URL may be wrong, or the server may run a different wger version.';
		}
	}
	// Unknown failures get fixed copy: an arbitrary error message could
	// echo request details, and the key must never reach the screen.
	return 'The wger request failed before it could finish. Try again.';
}

export type WgerFetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface WgerClientOptions {
	instanceUrl: string;
	apiKey?: string;
	/** Test seam: defaults to the global fetch. */
	fetch?: WgerFetchLike;
	timeoutMs?: number;
}

export interface WgerPageOptions {
	limit?: number;
	offset?: number;
	language?: number;
	signal?: AbortSignal;
}

export interface WgerSearchOptions extends WgerPageOptions {
	/** Pages fetched at most, so one search can never walk a huge instance. */
	maxPages?: number;
	/** Stop as soon as this many matches are found, once one has media. */
	minMatches?: number;
	matchLimit?: number;
	/** Matched exercises whose authoritative image list is checked at
	 * most (0 disables it). Answers are cached per client. */
	imageFallbackLimit?: number;
}

export interface WgerSearchResult {
	matches: ExerciseMatch<WgerExerciseRef>[];
	/** Exercises inspected across the fetched pages. */
	scanned: number;
	/** The instance's reported total exercise count. */
	count: number;
	pagesFetched: number;
	/** True when every page was read (pagination ended). */
	complete: boolean;
}

export interface WgerConnectionResult {
	ok: boolean;
	message: string;
	exerciseCount?: number;
	errorKind?: WgerErrorKind;
}

export const WGER_DEFAULT_TIMEOUT_MS = 12_000;
/** Largest image accepted into the local cache (6 MiB). */
export const WGER_MAX_IMAGE_BYTES = 6 * 1024 * 1024;

function clampLimit(limit: number): number {
	if (!Number.isFinite(limit)) return 20;
	return Math.min(WGER_MAX_PAGE_SIZE, Math.max(1, Math.trunc(limit)));
}

function clampOffset(offset: number): number {
	if (!Number.isFinite(offset)) return 0;
	return Math.max(0, Math.trunc(offset));
}

/** Offset from a page's `next` link, without ever following the link's
 * host: a self-hosted instance (or a stub in tests) stays the only host
 * that receives requests. */
export function nextPageOffset(next: string | null): number | null {
	if (next === null) return null;
	try {
		const url = new URL(next, 'https://wger.invalid');
		const raw = url.searchParams.get('offset');
		if (raw === null || raw.trim() === '') return null;
		const offset = Number(raw);
		if (!Number.isFinite(offset) || offset < 0) return null;
		return Math.trunc(offset);
	} catch {
		return null;
	}
}

export class WgerClient {
	readonly instanceUrl: string;
	#apiKey: string;
	#fetch: WgerFetchLike;
	#timeoutMs: number;
	/** Authoritative image lists already asked for, by wger exercise id. */
	#imageCache = new Map<number, WgerImageRef[]>();

	constructor(options: WgerClientOptions) {
		const validated = validateWgerInstanceUrl(options.instanceUrl);
		if (!validated.ok) throw new WgerError('invalid-url', validated.message);
		this.instanceUrl = validated.url;
		this.#apiKey = (options.apiKey ?? '').trim();
		this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
		this.#timeoutMs = options.timeoutMs ?? WGER_DEFAULT_TIMEOUT_MS;
	}

	get hasApiKey(): boolean {
		return this.#apiKey.length > 0;
	}

	async #request(path: string, init: RequestInit = {}): Promise<Response> {
		const controller = new AbortController();
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			controller.abort();
		}, this.#timeoutMs);
		const onAbort = () => controller.abort();
		init.signal?.addEventListener('abort', onAbort, { once: true });
		const headers = new Headers(init.headers);
		headers.set('accept', 'application/json');
		if (this.#apiKey.length > 0) headers.set('authorization', 'Token ' + this.#apiKey);
		try {
			const response = await this.#fetch(this.instanceUrl + path, {
				...init,
				headers,
				signal: controller.signal
			});
			if (response.status === 401 || response.status === 403) {
				throw new WgerError(
					'auth',
					'wger did not accept the request (HTTP ' + response.status + ').',
					response.status
				);
			}
			if (response.status === 429) {
				throw new WgerError('rate-limited', 'wger is rate limiting requests (HTTP 429).', 429);
			}
			if (!response.ok) {
				throw new WgerError(
					'invalid-response',
					'wger answered HTTP ' + response.status + '.',
					response.status
				);
			}
			return response;
		} catch (cause) {
			if (cause instanceof WgerError) throw cause;
			if (timedOut) {
				throw new WgerError(
					'unreachable',
					'wger did not answer within ' + Math.round(this.#timeoutMs / 1000) + ' seconds.'
				);
			}
			if (init.signal?.aborted === true) {
				throw new WgerError('unreachable', 'The wger request was cancelled.');
			}
			throw new WgerError('unreachable', 'wger could not be reached from this device.');
		} finally {
			clearTimeout(timer);
			init.signal?.removeEventListener('abort', onAbort);
		}
	}

	async fetchExerciseInfoPage(options: WgerPageOptions = {}): Promise<WgerExerciseInfoPage> {
		const limit = clampLimit(options.limit ?? 20);
		const offset = clampOffset(options.offset ?? 0);
		const language = options.language ?? WGER_ENGLISH_LANGUAGE_ID;
		const response = await this.#request(
			'/api/v2/exerciseinfo/?language=' +
				language +
				'&limit=' +
				limit +
				'&offset=' +
				offset,
			{ signal: options.signal }
		);
		let raw: unknown;
		try {
			raw = await response.json();
		} catch {
			throw new WgerError('invalid-response', 'wger answered with something that is not JSON.');
		}
		try {
			return parseExerciseInfoPage(raw, { instanceUrl: this.instanceUrl, language });
		} catch (cause) {
			throw new WgerError(
				'invalid-response',
				'wger answered with an unexpected shape: ' +
					(cause instanceof Error ? cause.message : String(cause))
			);
		}
	}

	/** The authoritative image list for one exercise (exerciseimage
	 * endpoint). Read once per client and cached, including an empty
	 * answer, so a bare exercise is never asked for twice. Only the first
	 * page is read: this is a bounded fallback, not a crawl. */
	async fetchExerciseImages(
		exerciseId: number,
		options: { signal?: AbortSignal; attribution?: WgerAttribution } = {}
	): Promise<WgerImageRef[]> {
		const cached = this.#imageCache.get(exerciseId);
		if (cached !== undefined) return cached;
		const response = await this.#request(
			'/api/v2/exerciseimage/?exercise=' + exerciseId + '&limit=' + WGER_MAX_PAGE_SIZE,
			{ signal: options.signal }
		);
		let raw: unknown;
		try {
			raw = await response.json();
		} catch {
			throw new WgerError('invalid-response', 'wger answered with something that is not JSON.');
		}
		let images: WgerImageRef[];
		try {
			images = parseExerciseImagePage(raw, {
				instanceUrl: this.instanceUrl,
				attribution: options.attribution
			}).images;
		} catch (cause) {
			throw new WgerError(
				'invalid-response',
				'wger answered with an unexpected shape: ' +
					(cause instanceof Error ? cause.message : String(cause))
			);
		}
		this.#imageCache.set(exerciseId, images);
		return images;
	}

	/** Check the authoritative image list for the top matches that the
	 * exerciseinfo payload reported as bare, then rank again. Best
	 * effort: a failing lookup leaves that match exactly as reported. */
	async #withAuthoritativeImages(
		query: string,
		seen: Map<number, WgerExerciseRef>,
		options: { matchLimit: number; imageFallbackLimit: number; signal?: AbortSignal }
	): Promise<ExerciseMatch<WgerExerciseRef>[]> {
		let budget = options.imageFallbackLimit;
		const ranked = rankMatchesByMedia(query, [...seen.values()], exerciseMediaCounts, {
			limit: options.matchLimit
		});
		for (const match of ranked) {
			if (budget <= 0) break;
			const exercise = match.exercise;
			if (exercise.images.length > 0) continue;
			if (!this.#imageCache.has(exercise.id)) budget -= 1;
			try {
				const images = await this.fetchExerciseImages(exercise.id, {
					signal: options.signal,
					attribution: exercise.attribution
				});
				if (images.length > 0) seen.set(exercise.id, { ...exercise, images });
			} catch {
				// Best effort: the name search already succeeded.
			}
		}
		return rankMatchesByMedia(query, [...seen.values()], exerciseMediaCounts, {
			limit: options.matchLimit
		});
	}

	/** Search by name over exerciseinfo pages. wger has no name filter on
	 * that endpoint, so this pages through results and ranks them locally.
	 * Media-bearing matches rank first, and paging continues past
	 * minMatches while no match has media, so a later page can supply
	 * pictures. Stops at maxPages regardless. */
	async searchExercisesByName(
		name: string,
		options: WgerSearchOptions = {}
	): Promise<WgerSearchResult> {
		const query = name.trim();
		const limit = clampLimit(options.limit ?? WGER_MAX_PAGE_SIZE);
		const maxPages = Math.max(1, Math.trunc(options.maxPages ?? 4));
		const minMatches = Math.max(1, Math.trunc(options.minMatches ?? 3));
		const matchLimit = options.matchLimit ?? 8;
		const imageFallbackLimit = Math.max(0, Math.trunc(options.imageFallbackLimit ?? 2));
		if (query.length === 0) {
			return { matches: [], scanned: 0, count: 0, pagesFetched: 0, complete: true };
		}
		const seen = new Map<number, WgerExerciseRef>();
		let offset = clampOffset(options.offset ?? 0);
		let count = 0;
		let pagesFetched = 0;
		let complete = false;
		for (let page = 0; page < maxPages; page += 1) {
			const result = await this.fetchExerciseInfoPage({
				limit,
				offset,
				language: options.language,
				signal: options.signal
			});
			pagesFetched += 1;
			count = result.count;
			for (const exercise of result.exercises) seen.set(exercise.id, exercise);
			const matches = rankMatchesByMedia(query, [...seen.values()], exerciseMediaCounts, {
				limit: matchLimit
			});
			if (matches.length >= minMatches && matches.some((match) => hasExerciseMedia(match.exercise))) {
				return {
					matches: await this.#withAuthoritativeImages(query, seen, {
						matchLimit,
						imageFallbackLimit,
						signal: options.signal
					}),
					scanned: seen.size,
					count,
					pagesFetched,
					complete: false
				};
			}
			const nextOffset = nextPageOffset(result.next);
			if (nextOffset === null) {
				complete = true;
				break;
			}
			offset = nextOffset;
		}
		return {
			matches: await this.#withAuthoritativeImages(query, seen, {
				matchLimit,
				imageFallbackLimit,
				signal: options.signal
			}),
			scanned: seen.size,
			count,
			pagesFetched,
			complete
		};
	}

	/** Download one image with no API key attached. Only http(s) URLs of
	 * an image content type under the size cap are accepted. */
	async fetchImage(url: string): Promise<Blob> {
		let parsed: URL;
		try {
			parsed = new URL(url);
		} catch {
			throw new WgerError('invalid-response', 'That wger image address is not valid.');
		}
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
			throw new WgerError('invalid-response', 'That wger image address is not http(s).');
		}
		const controller = new AbortController();
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			controller.abort();
		}, this.#timeoutMs);
		try {
			const response = await this.#fetch(parsed.toString(), {
				headers: { accept: 'image/*' },
				signal: controller.signal
			});
			if (!response.ok) {
				throw new WgerError(
					response.status === 429 ? 'rate-limited' : 'invalid-response',
					'Downloading a wger image failed (HTTP ' + response.status + ').',
					response.status
				);
			}
			const contentType = response.headers.get('content-type') ?? '';
			if (!contentType.startsWith('image/')) {
				throw new WgerError('invalid-response', 'wger returned a file that is not an image.');
			}
			const declaredLength = Number(response.headers.get('content-length'));
			if (Number.isFinite(declaredLength) && declaredLength > WGER_MAX_IMAGE_BYTES) {
				throw new WgerError('invalid-response', 'That wger image is larger than 6 MB.');
			}
			const blob = await response.blob();
			if (blob.size > WGER_MAX_IMAGE_BYTES) {
				throw new WgerError('invalid-response', 'That wger image is larger than 6 MB.');
			}
			return blob;
		} catch (cause) {
			if (cause instanceof WgerError) throw cause;
			if (timedOut) {
				throw new WgerError('unreachable', 'The wger image download timed out.');
			}
			throw new WgerError('unreachable', 'The wger image could not be downloaded.');
		} finally {
			clearTimeout(timer);
		}
	}

	/** Probe the instance (and the key, when one is set). The key check
	 * uses wger's userprofile endpoint, which answers 403 for a missing or
	 * invalid token; instances without that endpoint fall back to the
	 * public exercise check instead of reporting a false failure. */
	async testConnection(): Promise<WgerConnectionResult> {
		if (this.hasApiKey) {
			try {
				await this.#request('/api/v2/userprofile/');
			} catch (cause) {
				if (cause instanceof WgerError && cause.kind === 'auth') {
					return { ok: false, message: describeWgerError(cause), errorKind: cause.kind };
				}
				if (!(cause instanceof WgerError && cause.status === 404)) {
					const kind = cause instanceof WgerError ? cause.kind : 'unreachable';
					return { ok: false, message: describeWgerError(cause), errorKind: kind };
				}
			}
		}
		try {
			const page = await this.fetchExerciseInfoPage({ limit: 1 });
			return {
				ok: true,
				message:
					'Connected to wger: ' +
					page.count +
					' exercises available' +
					(this.hasApiKey ? ' and the API key was accepted.' : ' (no API key needed for public exercises).'),
				exerciseCount: page.count
			};
		} catch (cause) {
			const kind = cause instanceof WgerError ? cause.kind : 'unreachable';
			return { ok: false, message: describeWgerError(cause), errorKind: kind };
		}
	}
}
