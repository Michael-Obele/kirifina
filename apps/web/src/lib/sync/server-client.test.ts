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