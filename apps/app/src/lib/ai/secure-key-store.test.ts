import { describe, expect, test } from 'bun:test';
import {
	createCapacitorDirectAIStore,
	createWebDirectAIStore,
	directAIConfigProblem,
	directAIStorageWarning,
	DIRECT_AI_PROVIDER_STORAGE_KEY,
	detectDirectAIPlatformKind,
	isDirectAIConfigured,
	parseDirectAIConfig,
	toPublicDirectAIConfig,
	validateDirectAIBaseUrl,
	type DirectAIProviderConfig,
	type StorageLike
} from './secure-key-store.ts';

const SENTINEL_KEY = 'sk-sentinel-secret-key-12345';

function memoryStorage(): StorageLike & { map: Map<string, string> } {
	const map = new Map<string, string>();
	return {
		map,
		getItem: (key) => map.get(key) ?? null,
		setItem: (key, value) => {
			map.set(key, value);
		},
		removeItem: (key) => {
			map.delete(key);
		}
	};
}

const DIRECT: DirectAIProviderConfig = {
	mode: 'direct',
	baseURL: 'https://api.example.com/v1',
	model: 'some-model',
	apiKey: SENTINEL_KEY,
	directConsentGranted: true
};

describe('web secure-store fallback', () => {
	test('round-trips the full config under the kirifina:ai-direct-provider key', async () => {
		const storage = memoryStorage();
		const store = createWebDirectAIStore(storage);
		expect(store.kind).toBe('web');
		expect(await store.get()).toMatchObject({ mode: 'server', apiKey: '' });
		await store.set(DIRECT);
		expect(storage.map.has(DIRECT_AI_PROVIDER_STORAGE_KEY)).toBe(true);
		expect(await store.get()).toEqual(DIRECT);
		await store.remove();
		expect(storage.map.has(DIRECT_AI_PROVIDER_STORAGE_KEY)).toBe(false);
		expect(await store.get()).toMatchObject({ mode: 'server', apiKey: '' });
	});

	test('corrupt stored data falls back to server-mode defaults instead of throwing', async () => {
		const storage = memoryStorage();
		storage.setItem(DIRECT_AI_PROVIDER_STORAGE_KEY, 'not-json{');
		const store = createWebDirectAIStore(storage);
		expect(await store.get()).toMatchObject({ mode: 'server', baseURL: '', apiKey: '' });
		expect(parseDirectAIConfig('{"mode":"direct"}')).toMatchObject({ mode: 'direct', apiKey: '' });
		expect(parseDirectAIConfig(null)).toMatchObject({ mode: 'server' });
	});

	test('tauri kind keeps the web backend but reports the tauri limitation', async () => {
		const storage = memoryStorage();
		const store = createWebDirectAIStore(storage, 'tauri');
		expect(store.kind).toBe('tauri');
		await store.set(DIRECT);
		expect((await store.get()).apiKey).toBe(SENTINEL_KEY);
		expect(directAIStorageWarning('tauri')).toContain('does not yet use the operating system');
		expect(directAIStorageWarning('tauri')).toContain('local storage');
	});

	test('web warning is honest about browser-profile access', () => {
		expect(directAIStorageWarning('web')).toContain('Anyone with access to this browser profile can read it');
		expect(directAIStorageWarning('capacitor')).toContain('Android Keystore');
	});
});

describe('capacitor secure store', () => {
	test('round-trips through the Keystore-backed ports', async () => {
		const backing = new Map<string, string>();
		const store = createCapacitorDirectAIStore({
			getItem: async (key) => backing.get(key) ?? null,
			setItem: async (key, value) => {
				backing.set(key, value);
			},
			removeItem: async (key) => {
				backing.delete(key);
			}
		});
		expect(store.kind).toBe('capacitor');
		await store.set(DIRECT);
		expect(await store.get()).toEqual(DIRECT);
		await store.remove();
		expect(backing.size).toBe(0);
	});
});

describe('platform detection', () => {
	test('capacitor native wins, then tauri globals, then web', () => {
		expect(detectDirectAIPlatformKind({ isNativePlatform: true, hasTauriInternals: false })).toBe('capacitor');
		expect(detectDirectAIPlatformKind({ isNativePlatform: false, hasTauriInternals: true })).toBe('tauri');
		expect(detectDirectAIPlatformKind({ isNativePlatform: false, hasTauriInternals: false })).toBe('web');
	});
});

describe('redaction', () => {
	test('the public config never contains the API key value', () => {
		const pub = toPublicDirectAIConfig(DIRECT);
		expect(pub.apiKeyConfigured).toBe(true);
		expect('apiKey' in pub).toBe(false);
		expect(JSON.stringify(pub)).not.toContain(SENTINEL_KEY);
	});

	test('config problem messages never contain the API key', () => {
		const bad: DirectAIProviderConfig = { ...DIRECT, baseURL: 'http://remote.example.com/v1' };
		const problem = directAIConfigProblem(bad);
		expect(problem).not.toBeNull();
		expect(problem ?? '').not.toContain(SENTINEL_KEY);
		expect(directAIConfigProblem(DIRECT)).toBeNull();
		expect(isDirectAIConfigured(DIRECT)).toBe(true);
		expect(isDirectAIConfigured({ ...DIRECT, apiKey: '' })).toBe(false);
	});
});

describe('validateDirectAIBaseUrl', () => {
	test('accepts https with a path and normalizes trailing slash / suffixes', () => {
		expect(validateDirectAIBaseUrl('https://api.example.com/v1')).toEqual({ ok: true, url: 'https://api.example.com/v1' });
		expect(validateDirectAIBaseUrl('https://api.example.com/v1/')).toEqual({ ok: true, url: 'https://api.example.com/v1' });
		expect(validateDirectAIBaseUrl('https://api.example.com/v1/chat/completions')).toEqual({ ok: true, url: 'https://api.example.com/v1' });
		expect(validateDirectAIBaseUrl('https://api.openai.com/v1')).toEqual({ ok: true, url: 'https://api.openai.com/v1' });
	});

	test('allows plain http only for loopback hosts', () => {
		expect(validateDirectAIBaseUrl('http://localhost:8787/v1').ok).toBe(true);
		expect(validateDirectAIBaseUrl('http://127.0.0.1:11434/v1').ok).toBe(true);
		expect(validateDirectAIBaseUrl('http://api.example.com/v1').ok).toBe(false);
	});

	test('rejects credentials, query, fragment and non-http schemes', () => {
		expect(validateDirectAIBaseUrl('https://user:pass@api.example.com/v1').ok).toBe(false);
		expect(validateDirectAIBaseUrl('https://api.example.com/v1?key=x').ok).toBe(false);
		expect(validateDirectAIBaseUrl('https://api.example.com/v1#frag').ok).toBe(false);
		expect(validateDirectAIBaseUrl('ftp://api.example.com/v1').ok).toBe(false);
		expect(validateDirectAIBaseUrl('not a url').ok).toBe(false);
		expect(validateDirectAIBaseUrl('').ok).toBe(false);
	});
});

describe('mode selection persistence', () => {
	test('mode round-trips and defaults to server', async () => {
		const storage = memoryStorage();
		const store = createWebDirectAIStore(storage);
		await store.set({ ...DIRECT, mode: 'direct', directConsentGranted: false });
		expect((await store.get()).mode).toBe('direct');
		await store.set({ ...DIRECT, mode: 'server' });
		expect((await store.get()).mode).toBe('server');
	});
});
