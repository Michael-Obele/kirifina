import { describe, expect, test } from 'bun:test';
import { ServerClient, ServerClientError, validateServerUrl } from './server-client';
import { observeConnection } from './wiring';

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
});