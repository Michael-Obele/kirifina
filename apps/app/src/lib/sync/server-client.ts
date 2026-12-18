import * as v from 'valibot';
import {
	AIDraftConsentStateSchema,
	AIDraftPlanRequestSchema,
	AIDraftPlanResponseSchema,
	NonEmptyStringSchema,
	PullResponseSchema,
	PushResponseSchema,
	type AIDraft,
	type AIDraftConsentState,
	type AIDraftPlanRequest,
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

/** Byte cap for one draft-plan response body: a valid capped draft
 * is far smaller than this, and anything larger is rejected whole
 * instead of being buffered unbounded into the preview. */
export const AI_DRAFT_MAX_RESPONSE_BYTES = 1000000;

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
				'The server address must use https:// (plain http:// is only allowed for a loopback address on this device), so your password and session stay encrypted.'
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

	#timeoutError(): ServerClientError {
		return new ServerClientError('The server at ' + this.baseUrl + ' did not answer in time.', {
			code: 'timeout',
			unreachable: true
		});
	}

	/* One request with a single deadline spanning the fetch AND
	   consumption of the response body: the abort timer stays armed
	   until the caller's consume step (body parsing/reading) has
	   finished, so a server that trickles its body forever times
	   out instead of hanging the caller. */
	async #requestWith<T>(
		path: string,
		init: RequestInit,
		consume: (response: Response, timedOut: () => boolean) => Promise<T>
	): Promise<T> {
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
		const timedOut = (): boolean =>
			controller.signal.aborted && (callerSignal === undefined || !callerSignal.aborted);
		const timer = setTimeout(() => controller.abort(), this.#timeoutMs);
		let fetched = false;
		try {
			const response = await this.#fetchImpl(this.baseUrl + path, {
				...init,
				headers,
				credentials: 'include',
				signal: controller.signal
			});
			fetched = true;
			return await consume(response, timedOut);
		} catch (cause) {
			if (cause instanceof ServerClientError) throw cause;
			if (timedOut()) throw this.#timeoutError();
			if (!fetched) {
				throw new ServerClientError('Could not reach the server at ' + this.baseUrl + '.', {
					code: 'unreachable',
					unreachable: true
				});
			}
			throw cause;
		} finally {
			clearTimeout(timer);
			if (callerSignal !== undefined) callerSignal.removeEventListener('abort', onCallerAbort);
		}
	}

	async #readJsonBody(response: Response, timedOut: () => boolean): Promise<unknown> {
		try {
			return await response.json();
		} catch {
			if (timedOut()) throw this.#timeoutError();
			return null;
		}
	}

	/* Capped JSON read for the draft-plan reply: streamed with a
	   byte ceiling (text()/json() fallbacks for test doubles without
	   a stream), so an oversized provider/server body is rejected
	   as invalid_response instead of freezing the preview. The
	   request timer stays armed throughout, via #requestWith. */
	async #readCappedJsonBody(
		response: Response,
		timedOut: () => boolean,
		maxBytes: number
	): Promise<unknown> {
		const overflow = (): ServerClientError =>
			new ServerClientError(
				'The server sent a reply that is too large to check. Nothing was changed.',
				{ status: response.status, code: 'invalid_response' }
			);
		try {
			if (response.body && typeof response.body.getReader === 'function') {
				const reader = response.body.getReader();
				const chunks: Uint8Array[] = [];
				let total = 0;
				for (;;) {
					const { done, value } = await reader.read();
					if (done) break;
					if (value && value.byteLength > 0) {
						total += value.byteLength;
						if (total > maxBytes) {
							try {
								await reader.cancel();
							} catch {
								// Already closed; the overflow error below is what matters.
							}
							throw overflow();
						}
						chunks.push(value);
					}
				}
				const all = new Uint8Array(total);
				let offset = 0;
				for (const chunk of chunks) {
					all.set(chunk, offset);
					offset += chunk.byteLength;
				}
				return JSON.parse(new TextDecoder().decode(all)) as unknown;
			}
			if (typeof response.text === 'function') {
				const text = await response.text();
				if (new TextEncoder().encode(text).byteLength > maxBytes) throw overflow();
				return JSON.parse(text) as unknown;
			}
			return await response.json();
		} catch (cause) {
			if (cause instanceof ServerClientError) throw cause;
			if (timedOut()) throw this.#timeoutError();
			return null;
		}
	}

		async #json<T>(path: string, init: RequestInit, parse: (data: unknown) => T, fallbackMessage: string): Promise<T> {
		return this.#requestWith(path, init, async (response, timedOut) => {
			const body: unknown = await this.#readJsonBody(response, timedOut);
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
		});
	}

		/* Reachability probe for the settings badge: true only when the
	   server answered the health route (any HTTP response counts as
	   observed contact; a throw means unreachable). */
	async probeReachable(): Promise<boolean> {
		try {
			return await this.#requestWith('/health', { method: 'GET' }, async (response) => {
				try {
					await response.body?.cancel();
				} catch {
					// Headers already proved reachability; a body that
					// cannot be cancelled does not change that.
				}
				return true;
			});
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
		await this.#requestWith(
			'/api/auth/sign-out',
			{ method: 'POST', body: JSON.stringify({}) },
			async (response, timedOut) => {
				if (!response.ok) {
					const body: unknown = await this.#readJsonBody(response, timedOut);
					const described = describeErrorBody(body);
					throw new ServerClientError(described.message ?? 'Sign-out failed.', {
						status: response.status,
						code: described.code
					});
				}
			}
		);
	}

		/* The observed account for the current cookie, or null when the
	   server says there is no session (401). Network failures throw
	   with unreachable set, so callers never show a guessed state. */
	async me(): Promise<ServerUser | null> {
		return this.#requestWith('/api/me', { method: 'GET' }, async (response, timedOut) => {
			if (response.status === 401) return null;
			const body: unknown = await this.#readJsonBody(response, timedOut);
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
		});
	}

		async push(records: readonly SyncRecord[]): Promise<PushResponse> {
		return this.#json(
			'/api/sync/push',
			{ method: 'POST', body: JSON.stringify({ records }) },
			(data) => v.parse(PushResponseSchema, data),
			'Sync upload failed.'
		);
	}

	/** Stored AI consent for the signed-in account (D13). Session
	   required: with no session the server answers 401 like /api/me. */
	async getAIConsent(): Promise<AIDraftConsentState> {
		return this.#json(
			'/api/ai/consent',
			{ method: 'GET' },
			(data) => v.parse(AIDraftConsentStateSchema, data),
			'AI consent check failed.'
		);
	}

	/** Grant or revoke AI consent for the signed-in account. The
	   server stores the choice; revoking stops future drafts. */
	async setAIConsent(consented: boolean): Promise<AIDraftConsentState> {
		return this.#json(
			'/api/ai/consent',
			{ method: 'POST', body: JSON.stringify({ consented }) },
			(data) => v.parse(AIDraftConsentStateSchema, data),
			'AI consent could not be saved.'
		);
	}

	/** Ask the server for an AI draft plan. The request is re-checked
	   against the shared schema before it is sent, and the response
	   draft is validated with the shared schema before it returns;
	   structured AI errors keep their code and plain message. */
	async draftPlan(request: AIDraftPlanRequest): Promise<AIDraft> {
		const checked = v.parse(AIDraftPlanRequestSchema, request);
		return this.#requestWith(
			'/api/ai/draft-plan',
			{ method: 'POST', body: JSON.stringify(checked) },
			async (response, timedOut) => {
				const body: unknown = await this.#readCappedJsonBody(
					response,
					timedOut,
					AI_DRAFT_MAX_RESPONSE_BYTES
				);
				if (!response.ok) {
					const described = describeErrorBody(body);
					throw new ServerClientError(described.message ?? 'AI draft failed.', {
						status: response.status,
						code: described.code
					});
				}
				try {
					return v.parse(AIDraftPlanResponseSchema, body).draft;
				} catch {
					throw new ServerClientError(
						'The server sent a reply this device could not check. Nothing was changed.',
						{ status: response.status, code: 'invalid_response' }
					);
				}
			}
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
		return this.#requestWith('/api/me/export', { method: 'GET' }, async (response, timedOut) => {
			if (!response.ok) {
				const body: unknown = await this.#readJsonBody(response, timedOut);
				const described = describeErrorBody(body);
				throw new ServerClientError(described.message ?? 'Server export failed.', {
					status: response.status,
					code: described.code
				});
			}
			return new Uint8Array(await response.arrayBuffer());
		});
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
