import * as v from 'valibot';
import {
	NonEmptyStringSchema,
	PullResponseSchema,
	PushResponseSchema,
	type PullResponse,
	type PushResponse,
	type SyncRecord
} from '@kirifina/shared';

/**
 * HTTP client for the optional Kirifina server (M6-T2). Talks to the
 * Better Auth email routes and the sync/account endpoints over plain
 * HTTPS JSON, validating every response with the shared Valibot
 * schemas before the engine may act on it: a client trusts no server
 * payload without schema validation (plan/architecture.md, Boundaries).
 *
 * Sessions: the server sets an httpOnly session cookie. In the browser
 * the cookie jar owns it (credentials: 'include') and this code never
 * sees, stores or logs a token. Non-browser callers (tests, the Bun
 * integration drill) inject a cookieHeader provider so each simulated
 * client keeps its own jar. Passwords go only into the request body
 * and are never logged or included in error messages.
 */

export interface ServerClientOptions {
	baseUrl: string;
	fetchImpl?: typeof fetch;
	cookieHeader?: () => string | null;
	/** Per-request timeout in milliseconds (default 15000). */
	timeoutMs?: number;
}

export const DEFAULT_REQUEST_TIMEOUT_MS = 15000;

/** Loopback hosts that may use plain http (local development only):
 * localhost and subdomains, 127.0.0.0/8, and ::1. Every other host
 * must be https, because passwords and session cookies travel with
 * the request and must never go over cleartext. */
export function isLoopbackHost(hostname: string): boolean {
	const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
	if (host === 'localhost' || host.endsWith('.localhost')) return true;
	if (host === '::1') return true;
	const parts = host.split('.');
	return parts.length === 4 && parts[0] === '127' && parts.every((p) => /^\d+$/.test(p));
}

export class ServerClientError extends Error {
	readonly status: number | null;
	readonly code: string;
	/** True when the request never reached a server (network failure,
	 * DNS, refused connection): the observed state is 'unreachable'. */
	readonly unreachable: boolean;
	constructor(message: string, init: { status?: number | null; code?: string; unreachable?: boolean } = {}) {
		super(message);
		this.name = 'ServerClientError';
		this.status = init.status ?? null;
		this.code = init.code ?? 'request_failed';
		this.unreachable = init.unreachable ?? false;
	}
}

export interface ServerUser {
	id: string;
	email: string;
	name: string;
}

const ServerUserSchema = v.strictObject({
	id: NonEmptyStringSchema,
	email: NonEmptyStringSchema,
	name: v.string()
});

export type ServerUrlValidation =
	| { ok: true; url: string }
	| { ok: false; message: string };

/* Validate an entered server URL: http(s) origin only, no credentials,
   path, query or fragment, because every endpoint path is appended to
   the origin. Returns the normalized origin (no trailing slash). */
export function validateServerUrl(input: string): ServerUrlValidation {
	const trimmed = input.trim();
	if (trimmed === '') return { ok: false, message: 'Enter the server address, for example http://localhost:3000.' };
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		return { ok: false, message: 'That is not a valid address. Enter it like http://localhost:3000.' };
	}
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		return { ok: false, message: 'The server address must start with http:// or https://.' };
	}
	if (parsed.protocol === 'http:' && !isLoopbackHost(parsed.hostname)) {
		return {
			ok: false,
			message:
				'The server address must use https:// (plain http:// is only allowed for localhost), so your password and session stay encrypted.'
		};
	}
	if (parsed.username !== '' || parsed.password !== '') {
		return { ok: false, message: 'Remove the username and password from the address; sign-in handles credentials.' };
	}
	if (parsed.pathname !== '/' && parsed.pathname !== '') {
		return { ok: false, message: 'Enter only the server origin, without a path, for example http://localhost:3000.' };
	}
	if (parsed.search !== '' || parsed.hash !== '') {
		return { ok: false, message: 'Remove the query and fragment from the server address.' };
	}
	return { ok: true, url: parsed.origin };
}

function describeErrorBody(body: unknown): { code: string; message: string | null } {
	if (typeof body !== 'object' || body === null) return { code: 'request_failed', message: null };
	const error = (body as { error?: unknown }).error;
	if (typeof error !== 'object' || error === null) return { code: 'request_failed', message: null };
	const fields = error as { code?: unknown; message?: unknown };
	return {
		code: typeof fields.code === 'string' ? fields.code : 'request_failed',
		message: typeof fields.message === 'string' ? fields.message : null
	};
}

export class ServerClient {
	readonly baseUrl: string;
	readonly #fetchImpl: typeof fetch;
	readonly #cookieHeader: (() => string | null) | undefined;
	readonly #timeoutMs: number;

	constructor(options: ServerClientOptions) {
		const validated = validateServerUrl(options.baseUrl);
		if (!validated.ok) throw new ServerClientError(validated.message, { code: 'invalid_server_url' });
		this.baseUrl = validated.url;
		this.#fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
		this.#cookieHeader = options.cookieHeader;
		this.#timeoutMs =
			typeof options.timeoutMs === 'number' && options.timeoutMs > 0
				? options.timeoutMs
				: DEFAULT_REQUEST_TIMEOUT_MS;
	}

	async #request(path: string, init: RequestInit = {}): Promise<Response> {
		const headers = new Headers(init.headers);
		if (init.body !== undefined && !headers.has('content-type')) {
			headers.set('content-type', 'application/json');
		}
		const cookie = this.#cookieHeader?.();
		if (cookie !== null && cookie !== undefined && cookie !== '') {
			headers.set('cookie', cookie);
		}
		const controller = new AbortController();
		const callerSignal = init.signal ?? undefined;
		const onCallerAbort = () => controller.abort(callerSignal?.reason);
		if (callerSignal !== undefined) {
			if (callerSignal.aborted) controller.abort(callerSignal.reason);
			else callerSignal.addEventListener('abort', onCallerAbort, { once: true });
		}
		const timer = setTimeout(() => controller.abort(), this.#timeoutMs);
		let response: Response;
		try {
			response = await this.#fetchImpl(this.baseUrl + path, {
				...init,
				headers,
				credentials: 'include',
				signal: controller.signal
			});
		} catch {
			if (controller.signal.aborted && callerSignal === undefined) {
				throw new ServerClientError(
					'The server at ' + this.baseUrl + ' did not answer in time.',
					{ code: 'timeout', unreachable: true }
				);
			}
			throw new ServerClientError('Could not reach the server at ' + this.baseUrl + '.', {
				code: 'unreachable',
				unreachable: true
			});
		} finally {
			clearTimeout(timer);
			if (callerSignal !== undefined) callerSignal.removeEventListener('abort', onCallerAbort);
		}
		return response;
	}

	async #json<T>(path: string, init: RequestInit, parse: (data: unknown) => T, fallbackMessage: string): Promise<T> {
		const response = await this.#request(path, init);
		const body: unknown = await response.json().catch(() => null);
		if (!response.ok) {
			const described = describeErrorBody(body);
			throw new ServerClientError(described.message ?? fallbackMessage, {
				status: response.status,
				code: described.code
			});
		}
		try {
			return parse(body);
		} catch {
			throw new ServerClientError('The server sent a reply this device could not check. Nothing was changed.', {
				status: response.status,
				code: 'invalid_response'
			});
		}
	}

	/* Reachability probe for the settings badge: true only when the
	   server answered the health route (any HTTP response counts as
	   observed contact; a throw means unreachable). */
	async probeReachable(): Promise<boolean> {
		try {
			await this.#request('/health', { method: 'GET' });
			return true;
		} catch {
			return false;
		}
	}

	async signUp(email: string, password: string, name: string): Promise<ServerUser> {
		return this.#authUser('/api/auth/sign-up/email', { email, password, name }, 'Sign-up failed. Check the email and password and try again.');
	}

	async signIn(email: string, password: string): Promise<ServerUser> {
		return this.#authUser('/api/auth/sign-in/email', { email, password }, 'Sign-in failed. Check the email and password and try again.');
	}

	async #authUser(path: string, body: unknown, fallback: string): Promise<ServerUser> {
		const parsed = await this.#json<unknown>(path, { method: 'POST', body: JSON.stringify(body) }, (data) => data, fallback);
		const user = (parsed as { user?: unknown } | null)?.user;
		const checked = v.safeParse(ServerUserSchema, user);
		if (checked.success) return { id: checked.output.id, email: checked.output.email, name: checked.output.name };
		/* Older shapes without an embedded user: fall back to /api/me,
		   which only answers with a valid session cookie. */
		const me = await this.me();
		if (me === null) {
			throw new ServerClientError('Sign-in did not return a usable session. Try again.', { code: 'invalid_response' });
		}
		return me;
	}

	async signOut(): Promise<void> {
		const response = await this.#request('/api/auth/sign-out', {
			method: 'POST',
			body: JSON.stringify({})
		});
		if (!response.ok) {
			const body: unknown = await response.json().catch(() => null);
			const described = describeErrorBody(body);
			throw new ServerClientError(described.message ?? 'Sign-out failed.', {
				status: response.status,
				code: described.code
			});
		}
	}

	/* The observed account for the current cookie, or null when the
	   server says there is no session (401). Network failures throw
	   with unreachable set, so callers never show a guessed state. */
	async me(): Promise<ServerUser | null> {
		const response = await this.#request('/api/me', { method: 'GET' });
		if (response.status === 401) return null;
		const body: unknown = await response.json().catch(() => null);
		if (!response.ok) {
			const described = describeErrorBody(body);
			throw new ServerClientError(described.message ?? 'The server could not confirm the sign-in.', {
				status: response.status,
				code: described.code
			});
		}
		const checked = v.safeParse(ServerUserSchema, body);
		if (!checked.success) {
			throw new ServerClientError('The server sent account details this device could not check.', {
				status: response.status,
				code: 'invalid_response'
			});
		}
		return { id: checked.output.id, email: checked.output.email, name: checked.output.name };
	}

	async push(records: readonly SyncRecord[]): Promise<PushResponse> {
		return this.#json(
			'/api/sync/push',
			{ method: 'POST', body: JSON.stringify({ records }) },
			(data) => v.parse(PushResponseSchema, data),
			'Sync upload failed.'
		);
	}

	async pull(since: number): Promise<PullResponse> {
		return this.#json(
			'/api/sync/pull?since=' + String(Math.max(0, Math.trunc(since))),
			{ method: 'GET' },
			(data) => v.parse(PullResponseSchema, data),
			'Sync download failed.'
		);
	}

	async exportBackup(): Promise<Uint8Array> {
		const response = await this.#request('/api/me/export', { method: 'GET' });
		if (!response.ok) {
			const body: unknown = await response.json().catch(() => null);
			const described = describeErrorBody(body);
			throw new ServerClientError(described.message ?? 'Server export failed.', {
				status: response.status,
				code: described.code
			});
		}
		return new Uint8Array(await response.arrayBuffer());
	}

	async deleteAccount(): Promise<void> {
		const parsed = await this.#json<unknown>(
			'/api/me',
			{ method: 'DELETE' },
			(data) => data,
			'Account deletion failed.'
		);
		const deleted = (parsed as { deleted?: unknown } | null)?.deleted;
		if (deleted !== true) {
			throw new ServerClientError('The server did not confirm the deletion, so this device copy was kept.', {
				code: 'invalid_response'
			});
		}
	}
}
