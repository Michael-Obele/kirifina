import { describe, expect, test } from 'bun:test';
import { ServerClient, ServerClientError, validateServerUrl } from './server-client';
import { observeConnection, runSyncTransition } from './wiring';

describe('validateServerUrl transport security', () => {
	test('https is accepted for any host', () => {
		expect(validateServerUrl('https://sync.example.com')).toEqual({
			ok: true,
			url: 'https://sync.example.com'
		});
	});

	test('plain http is accepted only for loopback hosts', () => {
		expect(validateServerUrl('http://localhost:3000').ok).toBe(true);
		expect(validateServerUrl('http://127.0.0.1:3000').ok).toBe(true);
		expect(validateServerUrl('http://[::1]:3000').ok).toBe(true);
		const remote = validateServerUrl('http://sync.example.com');
		expect(remote.ok).toBe(false);
		if (!remote.ok) expect(remote.message).toContain('https');
	});

	test('the client constructor rejects cleartext remote servers', () => {
		expect(() => new ServerClient({ baseUrl: 'http://sync.example.com' })).toThrow(
			ServerClientError
		);
	});
});

describe('observeConnection states', () => {
	test('a non-unreachable failure is unverified, not unreachable', async () => {
		const client = {
			baseUrl: 'https://sync.example.com',
			me: async () => {
				throw new ServerClientError('bad reply', { code: 'invalid_response', status: 200 });
			}
		} as unknown as ServerClient;
		expect(await observeConnection(client)).toEqual({ kind: 'unverified' });
	});

	test('a network failure stays unreachable', async () => {
		const client = {
			baseUrl: 'https://sync.example.com',
			me: async () => {
				throw new ServerClientError('no route', { code: 'unreachable', unreachable: true });
			}
		} as unknown as ServerClient;
		expect(await observeConnection(client)).toEqual({ kind: 'unreachable' });
	});
});

describe('request timeout', () => {
	test('a request that never answers times out as unreachable', async () => {
		const hangingFetch: typeof fetch = (_input, init) =>
			new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
			});
		const client = new ServerClient({
			baseUrl: 'https://sync.example.com',
			fetchImpl: hangingFetch,
			timeoutMs: 20
		});
		const err = await client.me().catch((cause: unknown) => cause);
		expect(err).toBeInstanceOf(ServerClientError);
		expect((err as ServerClientError).code).toBe('timeout');
		expect((err as ServerClientError).unreachable).toBe(true);
	});

	test('a trickling response body times out during parsing, not after headers', async () => {
		const tricklingFetch: typeof fetch = (_input, init) =>
			Promise.resolve(
				new Response(
					new ReadableStream({
						start(controller) {
							controller.enqueue(new TextEncoder().encode('{"id":"acct-1","em'));
							init?.signal?.addEventListener('abort', () => {
								try {
									controller.error(new Error('aborted'));
								} catch {
									// already closed
								}
							});
						}
					}),
					{ status: 200, headers: { 'content-type': 'application/json' } }
				)
			);
		const client = new ServerClient({
			baseUrl: 'https://sync.example.com',
			fetchImpl: tricklingFetch,
			timeoutMs: 30
		});
		const err = await client.me().catch((cause: unknown) => cause);
		expect(err).toBeInstanceOf(ServerClientError);
		expect((err as ServerClientError).code).toBe('timeout');
		expect((err as ServerClientError).unreachable).toBe(true);
	});

	test('observeConnection is serialized behind an in-flight sync transition', async () => {
		let release: (() => void) | null = null;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const transition = runSyncTransition(async () => {
			await gate;
		});
		let meCalls = 0;
		const client = {
			baseUrl: 'https://sync.example.com',
			me: async () => {
				meCalls += 1;
				throw new ServerClientError('no route', { code: 'unreachable', unreachable: true });
			}
		} as unknown as ServerClient;
		const observed = observeConnection(client);
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(meCalls).toBe(0);
		release?.();
		expect(await observed).toEqual({ kind: 'unreachable' });
		expect(meCalls).toBe(1);
		await transition;
	});
});
describe('AI consent and draft-plan client', () => {
	const consentState = { consented: true, grantedAt: '2026-12-10T08:00:00.000Z', revokedAt: null };
	const draftFixture = {
		name: 'Three day plan',
		constraintsClaimed: [],
		days: [
			{
				name: 'Day 1',
				rationale: 'Compound first.',
				exercises: [
					{ exerciseId: 'exercise-squat', targetSets: 3, targetReps: 5, targetDurationSec: null }
				]
			}
		]
	};
	const planRequest = {
		goal: 'Get stronger',
		daysPerWeek: 1,
		equipment: ['barbell'],
		places: [],
		experience: 'intermediate' as const,
		constraintsText: '',
		exerciseIds: ['exercise-squat'],
		recentTrainingSummary: 'No finished workouts in the last 28 days on this device.',
		approvedSummary: 'No finished workouts in the last 28 days on this device.'
	};

	function recordingFetch(
		responder: (call: { url: string; init?: RequestInit }) => Response
	): { fetchImpl: typeof fetch; calls: Array<{ url: string; init?: RequestInit }> } {
		const calls: Array<{ url: string; init?: RequestInit }> = [];
		const fetchImpl: typeof fetch = (input, init) => {
			const url = String(input);
			calls.push({ url, init });
			return Promise.resolve(responder({ url, init }));
		};
		return { fetchImpl, calls };
	}

	test('getAIConsent parses the stored state', async () => {
		const { fetchImpl, calls } = recordingFetch(
			() => new Response(JSON.stringify(consentState), { status: 200, headers: { 'content-type': 'application/json' } })
		);
		const client = new ServerClient({ baseUrl: 'https://sync.example.com', fetchImpl });
		expect(await client.getAIConsent()).toEqual(consentState);
		expect(calls[0].url).toBe('https://sync.example.com/api/ai/consent');
		expect(calls[0].init?.method).toBe('GET');
	});

	test('setAIConsent posts the choice and parses the new state', async () => {
		const revoked = { consented: false, grantedAt: null, revokedAt: '2026-12-10T09:00:00.000Z' };
		const { fetchImpl, calls } = recordingFetch(
			() => new Response(JSON.stringify(revoked), { status: 200, headers: { 'content-type': 'application/json' } })
		);
		const client = new ServerClient({ baseUrl: 'https://sync.example.com', fetchImpl });
		expect(await client.setAIConsent(false)).toEqual(revoked);
		expect(JSON.parse(String(calls[0].init?.body))).toEqual({ consented: false });
	});

	test('draftPlan sends the validated request and returns the validated draft', async () => {
		const { fetchImpl, calls } = recordingFetch(
			() => new Response(JSON.stringify({ draft: draftFixture }), { status: 200, headers: { 'content-type': 'application/json' } })
		);
		const client = new ServerClient({ baseUrl: 'https://sync.example.com', fetchImpl });
		const draft = await client.draftPlan(planRequest);
		expect(draft.name).toBe('Three day plan');
		expect(calls[0].url).toBe('https://sync.example.com/api/ai/draft-plan');
		const sent = JSON.parse(String(calls[0].init?.body)) as Record<string, unknown>;
		expect(sent.exerciseIds).toEqual(['exercise-squat']);
		expect(sent.approvedSummary).toBe(sent.recentTrainingSummary);
	});

	test('structured AI errors keep their code, status and message', async () => {
		const { fetchImpl } = recordingFetch(
			() =>
				new Response(
					JSON.stringify({ error: { code: 'ai_refused', message: 'The AI provider declined to draft this plan.' } }),
					{ status: 422, headers: { 'content-type': 'application/json' } }
				)
		);
		const client = new ServerClient({ baseUrl: 'https://sync.example.com', fetchImpl });
		const err = await client.draftPlan(planRequest).catch((cause: unknown) => cause);
		expect(err).toBeInstanceOf(ServerClientError);
		expect((err as ServerClientError).code).toBe('ai_refused');
		expect((err as ServerClientError).status).toBe(422);
		expect((err as ServerClientError).message).toContain('declined');
	});

	test('a malformed draft reply becomes invalid_response, never a partial draft', async () => {
		const { fetchImpl } = recordingFetch(
			() => new Response(JSON.stringify({ draft: { name: 'broken' } }), { status: 200, headers: { 'content-type': 'application/json' } })
		);
		const client = new ServerClient({ baseUrl: 'https://sync.example.com', fetchImpl });
		const err = await client.draftPlan(planRequest).catch((cause: unknown) => cause);
		expect(err).toBeInstanceOf(ServerClientError);
		expect((err as ServerClientError).code).toBe('invalid_response');
	});
});
