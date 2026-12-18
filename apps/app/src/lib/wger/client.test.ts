import { describe, expect, test } from 'bun:test';
import { validateWgerInstanceUrl, toPublicWgerProviderConfig } from '../ai/secure-key-store.ts';
import pageFixture from './fixtures/exerciseinfo-page.json';
import {
	WGER_MAX_IMAGE_BYTES,
	WgerClient,
	WgerError,
	describeWgerError,
	nextPageOffset,
	type WgerFetchLike
} from './client.ts';

const SENTINEL_KEY = 'wger-sentinel-key-98765';
const INSTANCE = 'https://wger.example.com';

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});
}

interface RecordedCall {
	url: string;
	init?: RequestInit;
}

function recordingFetch(
	handler: (url: string, init?: RequestInit) => Response | Promise<Response>
): { fetchLike: WgerFetchLike; calls: RecordedCall[] } {
	const calls: RecordedCall[] = [];
	return {
		calls,
		fetchLike: async (url, init) => {
			calls.push({ url, init });
			return handler(url, init);
		}
	};
}

function clientWith(
	handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
	options: { apiKey?: string; timeoutMs?: number } = {}
) {
	const recorder = recordingFetch(handler);
	const client = new WgerClient({
		instanceUrl: INSTANCE,
		apiKey: options.apiKey,
		timeoutMs: options.timeoutMs,
		fetch: recorder.fetchLike
	});
	return { client, calls: recorder.calls };
}

function secondPage() {
	return {
		count: 988,
		next: null,
		previous: 'https://wger.de/api/v2/exerciseinfo/?language=2&limit=100',
		results: [
			{
				id: 51,
				translations: [{ language: 2, name: 'Barbell Bench Press' }],
				images: []
			}
		]
	};
}

describe('fetchExerciseInfoPage', () => {
	test('calls the configured instance with language, limit and offset', async () => {
		const { client, calls } = clientWith(() => jsonResponse(pageFixture));
		const page = await client.fetchExerciseInfoPage({ limit: 100, offset: 0 });
		expect(page.count).toBe(988);
		expect(page.exercises.length).toBeGreaterThanOrEqual(2);
		expect(calls).toHaveLength(1);
		expect(calls[0].url).toBe(INSTANCE + '/api/v2/exerciseinfo/?language=2&limit=100&offset=0');
	});

	test('clamps a silly limit and offset instead of sending them', async () => {
		const { client, calls } = clientWith(() => jsonResponse(pageFixture));
		await client.fetchExerciseInfoPage({ limit: 10_000, offset: -5 });
		expect(calls[0].url).toContain('limit=100');
		expect(calls[0].url).toContain('offset=0');
	});

	test('maps malformed JSON and malformed shapes to invalid-response', async () => {
		const badJson = clientWith(() => new Response('not json', { status: 200 }));
		await expect(badJson.client.fetchExerciseInfoPage()).rejects.toMatchObject({
			kind: 'invalid-response'
		});

		const badShape = clientWith(() => jsonResponse({ count: 1, next: null, results: [{ id: 'x' }] }));
		const error = await badShape.client.fetchExerciseInfoPage().catch((cause: unknown) => cause);
		expect(error).toBeInstanceOf(WgerError);
		expect((error as WgerError).kind).toBe('invalid-response');
		expect((error as WgerError).message).not.toContain(SENTINEL_KEY);
	});
});

describe('honest error kinds', () => {
	test('403 and 401 are auth failures, 429 is rate limited, 500 is invalid response', async () => {
		for (const status of [401, 403]) {
			const { client } = clientWith(() => jsonResponse({ detail: 'Invalid token.' }, status));
			await expect(client.fetchExerciseInfoPage()).rejects.toMatchObject({ kind: 'auth', status });
		}
		const limited = clientWith(() => jsonResponse({ detail: 'throttled' }, 429));
		await expect(limited.client.fetchExerciseInfoPage()).rejects.toMatchObject({
			kind: 'rate-limited',
			status: 429
		});
		const broken = clientWith(() => jsonResponse({ detail: 'boom' }, 500));
		await expect(broken.client.fetchExerciseInfoPage()).rejects.toMatchObject({
			kind: 'invalid-response',
			status: 500
		});
	});

	test('a network failure is unreachable, and so is a timeout', async () => {
		const offline = clientWith(() => {
			throw new TypeError('Failed to fetch');
		});
		expect(await offline.client.fetchExerciseInfoPage().catch((cause: unknown) => cause)).toMatchObject({
			kind: 'unreachable'
		});

		const hanging: WgerFetchLike = (_url, init) =>
			new Promise((_resolve, reject) => {
				init?.signal?.addEventListener('abort', () =>
					reject(new DOMException('Aborted', 'AbortError'))
				);
			});
		const slow = new WgerClient({ instanceUrl: INSTANCE, fetch: hanging, timeoutMs: 10 });
		const error = await slow.fetchExerciseInfoPage().catch((cause: unknown) => cause);
		expect(error).toBeInstanceOf(WgerError);
		expect((error as WgerError).kind).toBe('unreachable');
		expect((error as WgerError).message).toContain('did not answer');
	});

	test('user copy is honest per kind and never contains the key', () => {
		expect(describeWgerError(new WgerError('auth', 'x'))).toContain('rejected the API key');
		expect(describeWgerError(new WgerError('rate-limited', 'x'))).toContain('rate limiting');
		expect(describeWgerError(new WgerError('unreachable', 'x'))).toContain('could not be reached');
		expect(describeWgerError(new WgerError('invalid-response', 'x'))).toContain('could not read');
		expect(describeWgerError(new Error('weird ' + SENTINEL_KEY))).not.toContain(SENTINEL_KEY);
	});
});

describe('searchExercisesByName', () => {
	test('pages locally and rebuilds the next URL against the instance, never the next link host', async () => {
		const { client, calls } = clientWith((url) => {
			if (url.includes('/exerciseimage/')) return jsonResponse({ count: 0, next: null, results: [] });
			if (url.includes('offset=100')) return jsonResponse(secondPage());
			return jsonResponse(pageFixture);
		});
		const result = await client.searchExercisesByName('Barbell Bench Press', {
			limit: 100,
			minMatches: 1
		});
		// The first page has no plausible match, so the second page is read;
		// its match has no media, so paging ends and the image list is checked.
		const infoCalls = calls.filter((call) => call.url.includes('/exerciseinfo/'));
		expect(infoCalls).toHaveLength(2);
		const second = infoCalls[1];
		expect(second.url.startsWith(INSTANCE + '/api/v2/exerciseinfo/')).toBe(true);
		expect(second.url).toContain('offset=100');
		expect(second.url).not.toContain('wger.de');
		expect(result.matches[0].exercise.name).toBe('Barbell Bench Press');
		expect(result.pagesFetched).toBe(2);
		const imageCalls = calls.filter((call) => call.url.includes('/exerciseimage/'));
		expect(imageCalls).toHaveLength(1);
		expect(imageCalls[0].url).toContain('exercise=51');

		const all = await client.searchExercisesByName('Barbell Bench Press', {
			limit: 100,
			minMatches: 3
		});
		expect(calls.filter((call) => call.url.includes('/exerciseinfo/'))).toHaveLength(4);
		// The image list for exercise 51 is cached, so no second request.
		expect(calls.filter((call) => call.url.includes('/exerciseimage/'))).toHaveLength(1);
		expect(all.matches.some((match) => match.exercise.name === 'Barbell Bench Press')).toBe(true);
		expect(all.complete).toBe(true);
	});

	test('keeps paging while matches are bare, then prefers the picture-bearing one', async () => {
		const barePage = {
			count: 3,
			next: 'https://wger.de/api/v2/exerciseinfo/?language=2&limit=100&offset=100',
			results: [{ id: 70, translations: [{ language: 2, name: 'Bench Press' }], images: [] }]
		};
		const picturePage = {
			count: 3,
			next: null,
			results: [
				{
					id: 71,
					translations: [{ language: 2, name: 'Barbell Bench Press' }],
					images: [{ id: 900, image: 'https://wger.de/media/71.png', thumbnails: {}, is_main: true }]
				}
			]
		};
		const { client, calls } = clientWith((url) => {
			if (url.includes('/exerciseimage/')) return jsonResponse({ count: 0, next: null, results: [] });
			if (url.includes('offset=100')) return jsonResponse(picturePage);
			return jsonResponse(barePage);
		});
		const result = await client.searchExercisesByName('bench press', {
			limit: 100,
			minMatches: 1
		});
		// minMatches was already reached on page 1, but nothing had media.
		expect(result.pagesFetched).toBe(2);
		expect(calls.filter((call) => call.url.includes('/exerciseinfo/'))).toHaveLength(2);
		expect(result.matches[0].exercise.id).toBe(71);
		expect(result.matches[0].exercise.images).toHaveLength(1);
	});

	test('never reads more than maxPages, even when every match is bare', async () => {
		const { client, calls } = clientWith((url) => {
			if (url.includes('/exerciseimage/')) return jsonResponse({ count: 0, next: null, results: [] });
			const current = Number(new URL(url).searchParams.get('offset'));
			return jsonResponse({
				count: 1000,
				next: 'https://wger.de/api/v2/exerciseinfo/?language=2&limit=100&offset=' + (current + 100),
				results: [
					{ id: 100 + current, translations: [{ language: 2, name: 'Bench Press ' + current }], images: [] }
				]
			});
		});
		const result = await client.searchExercisesByName('bench press', {
			limit: 100,
			maxPages: 2,
			minMatches: 1,
			imageFallbackLimit: 0
		});
		expect(result.pagesFetched).toBe(2);
		expect(result.complete).toBe(false);
		expect(calls.filter((call) => call.url.includes('/exerciseinfo/'))).toHaveLength(2);
	});

	test('the authoritative image fallback is used once per exercise and cached', async () => {
		const info = {
			count: 1,
			next: null,
			results: [{ id: 80, translations: [{ language: 2, name: 'Squat' }], images: [] }]
		};
		const images = {
			count: 1,
			next: null,
			results: [
				{
					id: 500,
					exercise: 80,
					image: 'https://wger.de/media/80.png',
					thumbnails: { medium: 'https://wger.de/media/80.400.png' },
					is_main: true,
					license_author: 'Ada'
				}
			]
		};
		const { client, calls } = clientWith((url) =>
			url.includes('/exerciseimage/') ? jsonResponse(images) : jsonResponse(info)
		);
		const imageCalls = () => calls.filter((call) => call.url.includes('/exerciseimage/')).length;
		const first = await client.searchExercisesByName('squat', { limit: 100, minMatches: 1 });
		expect(first.matches[0].exercise.images).toHaveLength(1);
		expect(first.matches[0].exercise.images[0].thumbnailUrl).toBe('https://wger.de/media/80.400.png');
		expect(imageCalls()).toBe(1);
		await client.searchExercisesByName('squat', { limit: 100, minMatches: 1 });
		expect(imageCalls()).toBe(1);
		expect(await client.fetchExerciseImages(80)).toHaveLength(1);
		expect(imageCalls()).toBe(1);
	});

	test('an empty authoritative answer is cached too', async () => {
		const { client, calls } = clientWith(() => jsonResponse({ count: 0, next: null, results: [] }));
		expect(await client.fetchExerciseImages(90)).toEqual([]);
		expect(await client.fetchExerciseImages(90)).toEqual([]);
		expect(calls).toHaveLength(1);
	});

	test('ranks a picture-bearing match above a better name match without pictures', async () => {
		const page = {
			count: 2,
			next: null,
			results: [
				{ id: 60, translations: [{ language: 2, name: 'Bench Press' }], images: [] },
				{
					id: 61,
					translations: [{ language: 2, name: 'Bench Press Dumbbell Fly' }],
					images: [{ id: 1, image: 'https://wger.de/media/61.png' }]
				}
			]
		};
		const { client } = clientWith((url) =>
			url.includes('/exerciseimage/')
				? jsonResponse({ count: 0, next: null, results: [] })
				: jsonResponse(page)
		);
		const result = await client.searchExercisesByName('bench press', {
			limit: 100,
			minMatches: 1,
			imageFallbackLimit: 0
		});
		expect(result.matches[0].exercise.id).toBe(61);
	});

	test('an empty query makes no request', async () => {
		const { client, calls } = clientWith(() => jsonResponse(pageFixture));
		const result = await client.searchExercisesByName('   ');
		expect(calls).toHaveLength(0);
		expect(result.matches).toEqual([]);
	});

	test('nextPageOffset reads only the offset parameter', () => {
		expect(nextPageOffset('https://wger.de/api/v2/exerciseinfo/?limit=100&offset=200')).toBe(200);
		expect(nextPageOffset(null)).toBeNull();
		expect(nextPageOffset('not a url')).toBeNull();
		expect(nextPageOffset('https://wger.de/api/v2/exerciseinfo/?limit=100')).toBeNull();
	});
});

describe('key handling and redaction', () => {
	test('the key is sent only to the instance, never to image hosts', async () => {
		const { client, calls } = clientWith(
			(url) =>
				url.includes('/media/')
					? new Response(new Blob(['png']), { status: 200, headers: { 'content-type': 'image/png' } })
					: jsonResponse(pageFixture),
			{ apiKey: SENTINEL_KEY }
		);
		await client.fetchExerciseInfoPage();
		const apiHeaders = new Headers(calls[0].init?.headers);
		expect(apiHeaders.get('authorization')).toBe('Token ' + SENTINEL_KEY);

		await client.fetchImage('https://wger.de/media/exercise-images/50/a.png');
		const imageHeaders = new Headers(calls[1].init?.headers);
		expect(imageHeaders.get('authorization')).toBeNull();
	});

	test('the key never appears in an error message or a serialized client', async () => {
		const { client } = clientWith(() => jsonResponse({ detail: 'Invalid token.' }, 403), {
			apiKey: SENTINEL_KEY
		});
		const error = await client.fetchExerciseInfoPage().catch((cause: unknown) => cause);
		expect(String(error)).not.toContain(SENTINEL_KEY);
		expect(JSON.stringify(error)).not.toContain(SENTINEL_KEY);
		expect(JSON.stringify(client)).not.toContain(SENTINEL_KEY);
		expect(
			JSON.stringify(
				toPublicWgerProviderConfig({
					instanceUrl: INSTANCE,
					apiKey: SENTINEL_KEY,
					enabled: true
				})
			)
		).not.toContain(SENTINEL_KEY);
	});
});

describe('fetchImage', () => {
	test('returns an image blob and enforces the content type and size cap', async () => {
		const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
		const { client } = clientWith(
			() => new Response(png, { status: 200, headers: { 'content-type': 'image/png' } })
		);
		const blob = await client.fetchImage('https://wger.de/media/a.png');
		expect(blob.size).toBe(png.length);

		const html = clientWith(
			() => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } })
		);
		await expect(html.client.fetchImage('https://wger.de/media/a.png')).rejects.toMatchObject({
			kind: 'invalid-response'
		});

		const huge = clientWith(
			() =>
				new Response('x', {
					status: 200,
					headers: {
						'content-type': 'image/png',
						'content-length': String(WGER_MAX_IMAGE_BYTES + 1)
					}
				})
		);
		await expect(huge.client.fetchImage('https://wger.de/media/a.png')).rejects.toMatchObject({
			kind: 'invalid-response'
		});

		await expect(client.fetchImage('javascript:alert(1)')).rejects.toBeInstanceOf(WgerError);
	});
});

describe('testConnection', () => {
	test('without a key it checks the public exercise endpoint', async () => {
		const { client, calls } = clientWith(() => jsonResponse(pageFixture));
		const result = await client.testConnection();
		expect(result.ok).toBe(true);
		expect(result.exerciseCount).toBe(988);
		expect(calls[0].url).toContain('limit=1');
	});

	test('with a key it checks userprofile, and reports a rejected key honestly', async () => {
		const accepted = clientWith(
			(url) =>
				url.includes('userprofile')
					? jsonResponse({ username: 'me' })
					: jsonResponse(pageFixture),
			{ apiKey: SENTINEL_KEY }
		);
		const ok = await accepted.client.testConnection();
		expect(ok.ok).toBe(true);
		expect(ok.message).toContain('API key was accepted');
		expect(ok.message).not.toContain(SENTINEL_KEY);

		const rejected = clientWith(
			(url) =>
				url.includes('userprofile')
					? jsonResponse({ detail: 'Invalid token.' }, 403)
					: jsonResponse(pageFixture),
			{ apiKey: SENTINEL_KEY }
		);
		const failed = await rejected.client.testConnection();
		expect(failed.ok).toBe(false);
		expect(failed.errorKind).toBe('auth');
	});

	test('an instance without userprofile falls back to the public check', async () => {
		const { client } = clientWith(
			(url) =>
				url.includes('userprofile') ? jsonResponse({ detail: 'nope' }, 404) : jsonResponse(pageFixture),
			{ apiKey: SENTINEL_KEY }
		);
		const result = await client.testConnection();
		expect(result.ok).toBe(true);
	});
});

describe('instance URL rule', () => {
	test('https everywhere, plain http only for loopback, no credentials', () => {
		expect(validateWgerInstanceUrl('https://wger.de')).toEqual({ ok: true, url: 'https://wger.de' });
		expect(validateWgerInstanceUrl('https://wger.de/api/v2/')).toEqual({
			ok: true,
			url: 'https://wger.de'
		});
		expect(validateWgerInstanceUrl('http://localhost:8000')).toEqual({
			ok: true,
			url: 'http://localhost:8000'
		});
		expect(validateWgerInstanceUrl('http://127.0.0.1:8000/wger/').ok).toBe(true);
		expect(validateWgerInstanceUrl('http://wger.de').ok).toBe(false);
		expect(validateWgerInstanceUrl('https://user:pass@wger.de').ok).toBe(false);
		expect(validateWgerInstanceUrl('https://wger.de/?key=1').ok).toBe(false);
		expect(validateWgerInstanceUrl('ftp://wger.de').ok).toBe(false);
		expect(validateWgerInstanceUrl('not a url').ok).toBe(false);
	});
});
