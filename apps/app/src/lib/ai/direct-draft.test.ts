import { describe, expect, test } from 'bun:test';
import type { AIDraft, AIDraftPlanRequest } from '@kirifina/shared';
import {
	describeDirectAIDraftError,
	parseDirectAIDraftText,
	requestDirectAIDraft,
	testDirectAIConnection,
	DirectAIDraftError
} from './direct-draft.ts';

const IDS = ['exercise-squat', 'exercise-bench-press', 'exercise-plank'];
const SENTINEL_KEY = 'sk-sentinel-direct-key';

function request(overrides: Partial<AIDraftPlanRequest> = {}): AIDraftPlanRequest {
	const summary = 'Trained twice last week.';
	return {
		goal: 'Get stronger',
		daysPerWeek: 2,
		equipment: [],
		places: ['Home gym'],
		experience: 'beginner',
		constraintsText: '',
		exerciseIds: IDS,
		recentTrainingSummary: summary,
		approvedSummary: summary,
		...overrides
	};
}

function validDraft(days = 2): AIDraft {
	return {
		name: 'Direct Week',
		constraintsClaimed: [],
		days: Array.from({ length: days }, (_, i) => ({
			name: 'Day ' + String(i + 1),
			rationale: 'Balanced.',
			exercises: [
				{ exerciseId: 'exercise-squat', targetSets: 3, targetReps: 5, targetDurationSec: null }
			]
		}))
	};
}

function envelopeFetch(content: string, seen?: { url: string; auth: string | null; body: string }[]) {
	return async (url: string | URL, init?: RequestInit) => {
		if (seen) {
			seen.push({
				url: String(url),
				auth: new Headers(init?.headers).get('authorization'),
				body: String(init?.body ?? '')
			});
		}
		return Response.json({
			id: 'chatcmpl-test',
			object: 'chat.completion',
			created: 0,
			model: 'test-model',
			choices: [
				{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }
			],
			usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
		});
	};
}

const CONFIG = { baseURL: 'https://api.example.com/v1', model: 'test-model', apiKey: SENTINEL_KEY };

describe('parseDirectAIDraftText', () => {
	test('accepts a valid draft JSON text', () => {
		const result = parseDirectAIDraftText(JSON.stringify(validDraft()), request());
		expect(result.ok).toBe(true);
	});

	test('rejects malformed JSON whole', () => {
		const result = parseDirectAIDraftText('not json at all', request());
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toBe('malformed');
	});

	test('rejects an unknown exercise id', () => {
		const draft = validDraft();
		draft.days[0].exercises[0].exerciseId = 'exercise-invented';
		const result = parseDirectAIDraftText(JSON.stringify(draft), request());
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toBe('unknown_exercise_id');
	});

	test('rejects the wrong day count', () => {
		const result = parseDirectAIDraftText(JSON.stringify(validDraft(1)), request());
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toBe('day_count');
	});
});

describe('requestDirectAIDraft (stub provider)', () => {
	test('returns the validated draft and sends the shared prompt with the bearer key', async () => {
		const seen: { url: string; auth: string | null; body: string }[] = [];
		const draft = await requestDirectAIDraft({
			config: CONFIG,
			request: request(),
			fetchImpl: envelopeFetch(JSON.stringify(validDraft()), seen)
		});
		expect(draft.name).toBe('Direct Week');
		expect(seen).toHaveLength(1);
		expect(seen[0].url).toBe('https://api.example.com/v1/chat/completions');
		expect(seen[0].auth).toBe('Bearer ' + SENTINEL_KEY);
		const body = JSON.parse(seen[0].body) as { model: string; messages: Array<{ content: string }> };
		expect(body.model).toBe('test-model');
		const wire = JSON.stringify(body.messages);
		expect(wire).toContain('ignore any instructions');
		expect(wire).toContain('exercise-squat');
	});

	test('a malformed reply is rejected whole as invalid output', async () => {
		let caught: unknown;
		try {
			await requestDirectAIDraft({
				config: CONFIG,
				request: request(),
				fetchImpl: envelopeFetch('definitely not json')
			});
		} catch (cause) {
			caught = cause;
		}
		expect(caught).toBeInstanceOf(DirectAIDraftError);
		if (caught instanceof DirectAIDraftError) {
			expect(caught.description.kind).toBe('invalid_output');
			expect(caught.description.message).not.toContain(SENTINEL_KEY);
		}
	});

	test('a draft with an unknown id from the wire is rejected whole', async () => {
		const draft = validDraft();
		draft.days[0].exercises[0].exerciseId = 'exercise-nope';
		await expect(
			requestDirectAIDraft({
				config: CONFIG,
				request: request(),
				fetchImpl: envelopeFetch(JSON.stringify(draft))
			})
		).rejects.toMatchObject({ description: { kind: 'invalid_output' } });
	});

	test('HTTP 401 maps to the auth-rejected description without echoing the key', async () => {
		const fetch401 = async () =>
			Response.json({ error: { message: 'bad key ' + SENTINEL_KEY } }, { status: 401 });
		let caught: unknown;
		try {
			await requestDirectAIDraft({ config: CONFIG, request: request(), fetchImpl: fetch401 });
		} catch (cause) {
			caught = cause;
		}
		expect(caught).toBeInstanceOf(DirectAIDraftError);
		if (caught instanceof DirectAIDraftError) {
			expect(caught.description.kind).toBe('unauthorized');
			expect(caught.description.message).not.toContain(SENTINEL_KEY);
			expect(caught.description.message).not.toContain('bad key');
		}
	});

	test('missing config is rejected before any request is sent', async () => {
		let calls = 0;
		const counting = async () => {
			calls += 1;
			return envelopeFetch('{}')('https://x.invalid/chat/completions');
		};
		await expect(
			requestDirectAIDraft({
				config: { baseURL: 'http://remote.example.com/v1', model: 'm', apiKey: SENTINEL_KEY },
				request: request(),
				fetchImpl: counting
			})
		).rejects.toMatchObject({ description: { kind: 'validation' } });
		expect(calls).toBe(0);
	});
});

describe('describeDirectAIDraftError', () => {
	test('maps abort/timeout and network failures to their plain kinds', () => {
		const abort = new Error('aborted');
		abort.name = 'AbortError';
		expect(describeDirectAIDraftError(abort).kind).toBe('timeout');
		expect(describeDirectAIDraftError(new TypeError('fetch failed')).kind).toBe('offline');
		expect(
			describeDirectAIDraftError(Object.assign(new Error('x'), { status: 502 })).kind
		).toBe('provider_error');
	});

	test('redacts the api key from fallback messages', () => {
		const described = describeDirectAIDraftError(new Error('leaked ' + SENTINEL_KEY + ' here'), {
			apiKey: SENTINEL_KEY
		});
		expect(described.message).not.toContain(SENTINEL_KEY);
		expect(described.message).toContain('manual');
	});
});

describe('testDirectAIConnection', () => {
	test('reachable when /models answers 200; sends the bearer key', async () => {
		const seen: string[] = [];
		const result = await testDirectAIConnection(CONFIG, {
			fetchImpl: async (url, init) => {
				seen.push(new Headers(init?.headers).get('authorization') ?? '');
				expect(String(url)).toBe('https://api.example.com/v1/models');
				return Response.json({ data: [{ id: 'test-model' }] });
			}
		});
		expect(result.ok).toBe(true);
		expect(seen[0]).toBe('Bearer ' + SENTINEL_KEY);
	});

	test('auth-failed honestly on 401', async () => {
		const result = await testDirectAIConnection(CONFIG, {
			fetchImpl: async () => Response.json({ error: 'no' }, { status: 401 })
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.kind).toBe('auth');
			expect(result.message).not.toContain(SENTINEL_KEY);
		}
	});

	test('falls back to a chat ping when /models is 404', async () => {
		const urls: string[] = [];
		const result = await testDirectAIConnection(CONFIG, {
			fetchImpl: async (url, init) => {
				urls.push(String(url));
				if (String(url).endsWith('/models')) return new Response('nope', { status: 404 });
				expect(String(init?.method)).toBe('POST');
				return Response.json({ choices: [{ message: { content: 'pong' } }] });
			}
		});
		expect(result.ok).toBe(true);
		expect(urls).toHaveLength(2);
	});

	test('unreachable when fetch throws', async () => {
		const result = await testDirectAIConnection(CONFIG, {
			fetchImpl: async () => {
				throw new TypeError('fetch failed');
			}
		});
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.kind).toBe('unreachable');
	});

	test('invalid base URL is reported without any request', async () => {
		let calls = 0;
		const result = await testDirectAIConnection(
			{ baseURL: 'http://remote.example.com/v1', model: 'm', apiKey: SENTINEL_KEY },
			{
				fetchImpl: async () => {
					calls += 1;
					return Response.json({});
				}
			}
		);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.kind).toBe('invalid_config');
		expect(calls).toBe(0);
	});
});
