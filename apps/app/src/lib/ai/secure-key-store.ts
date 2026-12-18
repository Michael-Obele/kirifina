import { Capacitor } from '@capacitor/core';
import { SecureStorage } from '@aparajita/capacitor-secure-storage';
import { isLoopbackHost } from '../sync/server-client.ts';

/**
 * On-device storage for the direct (BYOK) AI provider config: mode,
 * base URL, model and API key. The key lives ONLY here — never in
 * IndexedDB sync stores, backups, exports or logs — and each platform
 * uses the strongest store the shell offers:
 *
 * - Capacitor Android: @aparajita/capacitor-secure-storage
 *   (Android Keystore backed).
 * - Tauri desktop: no OS-keyring plugin is adopted in this build
 *   (see directAIStorageWarning), so the web fallback below is used
 *   inside the Tauri WebView profile, with the limitation stated in
 *   the UI copy.
 * - Web: localStorage under a single namespaced key, with the honest
 *   warning that anyone with access to this browser profile can read
 *   it, so a dedicated limited key is recommended.
 */

export type AIDraftMode = 'server' | 'direct';

export interface DirectAIProviderConfig {
	mode: AIDraftMode;
	/** Normalized base URL (no trailing slash, no /chat/completions). */
	baseURL: string;
	model: string;
	apiKey: string;
	/** Consent for direct mode, granted in the draft panel for the
	 * endpoint in baseURL. Device-local only; never synced. */
	directConsentGranted: boolean;
}

export const DEFAULT_DIRECT_AI_CONFIG: DirectAIProviderConfig = {
	mode: 'server',
	baseURL: '',
	model: '',
	apiKey: '',
	directConsentGranted: false
};

/** The single web-storage key for the whole direct config. */
export const DIRECT_AI_PROVIDER_STORAGE_KEY = 'kirifina:ai-direct-provider';

export type DirectAIPlatformKind = 'capacitor' | 'tauri' | 'web';

export interface DirectAIStore {
	readonly kind: DirectAIPlatformKind;
	get(): Promise<DirectAIProviderConfig>;
	set(config: DirectAIProviderConfig): Promise<void>;
	remove(): Promise<void>;
}

export interface StorageLike {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

/** Parse a stored JSON blob defensively: corrupt or partial data
 * yields the server-mode default instead of throwing into the panel. */
export function parseDirectAIConfig(raw: string | null): DirectAIProviderConfig {
	if (raw === null || raw.length === 0) return { ...DEFAULT_DIRECT_AI_CONFIG };
	try {
		const value = JSON.parse(raw) as Record<string, unknown>;
		if (typeof value !== 'object' || value === null) return { ...DEFAULT_DIRECT_AI_CONFIG };
		return {
			mode: value.mode === 'direct' ? 'direct' : 'server',
			baseURL: typeof value.baseURL === 'string' ? value.baseURL : '',
			model: typeof value.model === 'string' ? value.model : '',
			apiKey: typeof value.apiKey === 'string' ? value.apiKey : '',
			directConsentGranted: value.directConsentGranted === true
		};
	} catch {
		return { ...DEFAULT_DIRECT_AI_CONFIG };
	}
}

export function createWebDirectAIStore(
	storage: StorageLike,
	kind: 'web' | 'tauri' = 'web'
): DirectAIStore {
	return {
		kind,
		async get() {
			try {
				return parseDirectAIConfig(storage.getItem(DIRECT_AI_PROVIDER_STORAGE_KEY));
			} catch {
				return { ...DEFAULT_DIRECT_AI_CONFIG };
			}
		},
		async set(config) {
			storage.setItem(DIRECT_AI_PROVIDER_STORAGE_KEY, JSON.stringify(config));
		},
		async remove() {
			storage.removeItem(DIRECT_AI_PROVIDER_STORAGE_KEY);
		}
	};
}

export interface CapacitorSecurePorts {
	getItem(key: string): Promise<string | null>;
	setItem(key: string, value: string): Promise<void>;
	removeItem(key: string): Promise<void>;
}

const defaultCapacitorPorts: CapacitorSecurePorts = {
	getItem: (key) => SecureStorage.getItem(key),
	setItem: (key, value) => SecureStorage.setItem(key, value),
	removeItem: async (key) => {
		await SecureStorage.removeItem(key);
	}
};

export function createCapacitorDirectAIStore(
	ports: CapacitorSecurePorts = defaultCapacitorPorts
): DirectAIStore {
	return {
		kind: 'capacitor',
		async get() {
			try {
				return parseDirectAIConfig(await ports.getItem(DIRECT_AI_PROVIDER_STORAGE_KEY));
			} catch {
				return { ...DEFAULT_DIRECT_AI_CONFIG };
			}
		},
		async set(config) {
			await ports.setItem(DIRECT_AI_PROVIDER_STORAGE_KEY, JSON.stringify(config));
		},
		async remove() {
			await ports.removeItem(DIRECT_AI_PROVIDER_STORAGE_KEY);
		}
	};
}

export interface DirectAIPlatformSignals {
	isNativePlatform: boolean;
	hasTauriInternals: boolean;
}

/** Platform detection following the patterns already in the app:
 * Capacitor.isNativePlatform() (see backup/export-file.ts), and the
 * Tauri v2 globals (__TAURI_INTERNALS__ / __TAURI__) injected into
 * the desktop WebView. No iOS target exists. */
export function detectDirectAIPlatformKind(signals: DirectAIPlatformSignals): DirectAIPlatformKind {
	if (signals.isNativePlatform) return 'capacitor';
	if (signals.hasTauriInternals) return 'tauri';
	return 'web';
}

export function currentDirectAIPlatformSignals(): DirectAIPlatformSignals {
	let hasTauriInternals = false;
	try {
		if (typeof window !== 'undefined') {
			const w = window as unknown as Record<string, unknown>;
			hasTauriInternals = '__TAURI_INTERNALS__' in w || '__TAURI__' in w;
		}
	} catch {
		hasTauriInternals = false;
	}
	return {
		isNativePlatform: Capacitor.isNativePlatform(),
		hasTauriInternals
	};
}

function memoryStorageFallback(): StorageLike {
	const map = new Map<string, string>();
	return {
		getItem: (key) => map.get(key) ?? null,
		setItem: (key, value) => {
			map.set(key, value);
		},
		removeItem: (key) => {
			map.delete(key);
		}
	};
}

function webStorageOrFallback(): StorageLike {
	try {
		if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
	} catch {
		// Access can throw in restricted contexts; fall through.
	}
	return memoryStorageFallback();
}

let cachedStore: DirectAIStore | null = null;

/** The store for this device. Cached after first selection so every
 * caller (settings card, draft panel) shares one backend. */
export function getDirectAIProviderStore(): DirectAIStore {
	if (cachedStore !== null) return cachedStore;
	const kind = detectDirectAIPlatformKind(currentDirectAIPlatformSignals());
	cachedStore =
		kind === 'capacitor'
			? createCapacitorDirectAIStore()
			: createWebDirectAIStore(webStorageOrFallback(), kind === 'tauri' ? 'tauri' : 'web');
	return cachedStore;
}

/** Honest per-platform storage copy for the settings UI. The Tauri
 * limitation is documented here and shown to the user: desktop uses
 * the web fallback until an OS-keyring plugin is adopted. */
export function directAIStorageWarning(kind: DirectAIPlatformKind): string {
	switch (kind) {
		case 'capacitor':
			return 'Stored in this device’s secure storage (Android Keystore) on this device only. It is never synced, included in backups or exports, or logged.';
		case 'tauri':
			return 'Desktop note: this build does not yet use the operating system’s secure keyring, so the key is stored in this app’s local storage on this device. Anyone who can open this app profile on this computer could read it. Use a dedicated, limited key that you can revoke easily.';
		case 'web':
			return 'Stored only in this browser’s local storage on this device. Anyone with access to this browser profile can read it, so use a dedicated, limited key that you can revoke easily. The key is never synced, included in backups or exports, or logged.';
	}
}

export type DirectAIBaseUrlValidation =
	| { ok: true; url: string }
	| { ok: false; message: string };

/**
 * Validate an OpenAI-compatible base URL with the same transport rule
 * as server URLs: https everywhere, plain http only for loopback
 * hosts. Unlike a server origin, a provider base URL may carry a path
 * (commonly /v1); a trailing /chat/completions or /models segment is
 * stripped because the app appends those paths itself. No embedded
 * credentials, query or fragment.
 */
export function validateDirectAIBaseUrl(input: string): DirectAIBaseUrlValidation {
	const trimmed = input.trim();
	if (trimmed === '') {
		return { ok: false, message: 'Enter the base URL of your AI endpoint, for example https://api.example.com/v1.' };
	}
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		return { ok: false, message: 'That is not a valid address. Enter it like https://api.example.com/v1.' };
	}
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		return { ok: false, message: 'The base URL must start with https:// (or http:// for a loopback address on this device).' };
	}
	if (parsed.protocol === 'http:' && !isLoopbackHost(parsed.hostname)) {
		return {
			ok: false,
			message:
				'The base URL must use https:// (plain http:// is only allowed for a loopback address on this device), so your API key stays encrypted.'
		};
	}
	if (parsed.username !== '' || parsed.password !== '') {
		return { ok: false, message: 'Remove the username and password from the base URL; the API key field below sends the key.' };
	}
	if (parsed.search !== '' || parsed.hash !== '') {
		return { ok: false, message: 'Remove the query and fragment from the base URL.' };
	}
	let p = parsed.pathname.replace(/\/+$/, '');
	if (p.endsWith('/chat/completions')) p = p.slice(0, -'/chat/completions'.length);
	else if (p.endsWith('/models')) p = p.slice(0, -'/models'.length);
	p = p.replace(/\/+$/, '');
	return { ok: true, url: parsed.origin + p };
}

/** True when the three direct fields are present and the base URL is
 * valid, regardless of mode. Direct drafting additionally requires
 * mode === 'direct' at the call site. */
export function isDirectAIConfigured(config: DirectAIProviderConfig): boolean {
	return (
		config.model.trim().length > 0 &&
		config.apiKey.trim().length > 0 &&
		validateDirectAIBaseUrl(config.baseURL).ok
	);
}

/** The first plain problem with a direct config, or null when usable.
 * Messages never include the API key. */
export function directAIConfigProblem(config: DirectAIProviderConfig): string | null {
	const validated = validateDirectAIBaseUrl(config.baseURL);
	if (!validated.ok) return validated.message;
	if (config.model.trim().length === 0) return 'Enter the model name your endpoint expects.';
	if (config.model.trim().length > 200) return 'Keep the model name under 200 characters.';
	if (config.apiKey.trim().length === 0) return 'Enter your API key, or switch back to Server mode.';
	return null;
}

/** Log/export-safe view of the config: the API key value is absent by
 * construction (only whether one is set), so serializing this object
 * can never leak the key into logs, backups or exports. */
export interface PublicDirectAIConfig {
	mode: AIDraftMode;
	baseURL: string;
	model: string;
	apiKeyConfigured: boolean;
	directConsentGranted: boolean;
}

export function toPublicDirectAIConfig(config: DirectAIProviderConfig): PublicDirectAIConfig {
	return {
		mode: config.mode,
		baseURL: config.baseURL,
		model: config.model,
		apiKeyConfigured: config.apiKey.trim().length > 0,
		directConsentGranted: config.directConsentGranted
	};
}
