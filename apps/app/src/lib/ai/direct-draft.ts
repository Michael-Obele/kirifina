import { buildAIDraftPrompt, type AIDraft, type AIDraftPlanRequest } from '@kirifina/shared';
import {
	AI_DRAFT_CLIENT_TIMEOUT_MS,
	MANUAL_BUILDER_HINT,
	invalidAIDraftOutput,
	validateAIDraft,
	type AIDraftErrorDescription,
	type AIDraftValidation
} from './draft.ts';
import {
	validateDirectAIBaseUrl,
	type DirectAIProviderConfig
} from './secure-key-store.ts';

/**
 * Direct (BYOK) draft calls: the device talks to the user's own
 * OpenAI-compatible endpoint with the key from the secure key store.
 * Transport is the Vercel AI SDK (@ai-sdk/openai-compatible), never a
 * shipped operator key — direct mode is BYOK only.
 *
 * SDK approach, verified against the installed ai@7 / provider v3
 * types and runtime (2026-12-13): generateObject's schema parameter
 * accepts Standard Schema validators at the type level, but at
 * runtime a Valibot schema cannot be converted to the JSON Schema the
 * provider needs ("Standard schema vendor 'valibot' does not support
 * JSON Schema conversion") and the call fails before any request.
 * So this module uses generateText for transport, parses the reply
 * as JSON, and gates acceptance on the same strict Valibot +
 * catalogue checks as the server route (validateAIDraft). The SDK
 * still owns the HTTP transport, auth header, abort handling and
 * error shapes; only the object-shape conversion stays local, where
 * the shared schema already lives.
 *
 * supportsStructuredOutputs is left at its default (false): arbitrary
 * compatible endpoints are not assumed to honour response_format,
 * and the shared prompt already specifies the exact JSON shape.
 */

/** Provider category written to the device-local provenance record
 * for direct drafts. Deliberately just the category word: never a
 * model name, endpoint or key is stored in synced data (provenance
 * itself stays device-local, as for server drafts). */
export const DIRECT_AI_PROVIDER_CATEGORY = 'direct';

export type DirectAIFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface DirectAIDraftCallConfig {
	baseURL: string;
	model: string;
	apiKey: string;
}

export function directConfigFromStored(config: DirectAIProviderConfig): DirectAIDraftCallConfig {
	return { baseURL: config.baseURL, model: config.model, apiKey: config.apiKey };
}

function withManualHint(message: string): string {
	return message.includes('manually') ? message : message.replace(/\s*$/, '') + ' ' + MANUAL_BUILDER_HINT;
}

/** Error carrying the plain description the panel already renders.
 * The message never contains the API key or provider response body. */
export class DirectAIDraftError extends Error {
	readonly description: AIDraftErrorDescription;
	constructor(description: AIDraftErrorDescription) {
		super(description.message);
		this.name = 'DirectAIDraftError';
		this.description = description;
	}
}

function redactKey(text: string, apiKey: string): string {
	const key = apiKey.trim();
	return key.length > 0 ? text.split(key).join('[redacted]') : text;
}

interface ErrorShape {
	name?: unknown;
	message?: unknown;
	status?: unknown;
	statusCode?: unknown;
	code?: unknown;
}

function errorStatus(shape: ErrorShape): number | null {
	for (const candidate of [shape.status, shape.statusCode]) {
		if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate;
	}
	return null;
}

/**
 * Map an SDK/network failure to the existing plain error kinds.
 * Provider response bodies and the API key are never echoed: only
 * the HTTP status class and the failure category shape the message.
 */
export function describeDirectAIDraftError(
	cause: unknown,
	options: { timedOut?: boolean; apiKey?: string } = {}
): AIDraftErrorDescription {
	const shape = (typeof cause === 'object' && cause !== null ? cause : {}) as ErrorShape;
	const name = typeof shape.name === 'string' ? shape.name : '';
	const status = errorStatus(shape);
	const apiKey = options.apiKey ?? '';
	if (options.timedOut || name === 'AbortError' || name === 'TimeoutError') {
		return {
			kind: 'timeout',
			title: 'AI drafting timed out',
			message: withManualHint(
				'Your AI endpoint took too long to answer. Nothing was saved; retrying is manual, never automatic.'
			)
		};
	}
	if (status === 401 || status === 403) {
		return {
			kind: 'unauthorized',
			title: 'Your endpoint rejected the API key',
			message: withManualHint(
				'The AI endpoint answered that the API key is not accepted (or not allowed for this model). Check the key and model in More > Server connection. Nothing was saved.'
			)
		};
	}
	if (status === 429) {
		return {
			kind: 'rate_limited',
			title: 'Your endpoint is rate-limiting drafts',
			message: withManualHint(
				'The AI endpoint is rate-limiting requests right now. Wait a little, then try again. Nothing was saved.'
			)
		};
	}
	if (status === 404) {
		return {
			kind: 'provider_error',
			title: 'Your endpoint could not answer',
			message: withManualHint(
				'The AI endpoint did not find the model or chat route at that base URL. Check the base URL and model name. Nothing was saved.'
			)
		};
	}
	if (status !== null && status >= 500) {
		return {
			kind: 'provider_error',
			title: 'Your endpoint could not answer',
			message: withManualHint('The AI endpoint returned a server error. Nothing was saved.')
		};
	}
	if (status !== null && status >= 400) {
		return {
			kind: 'provider_error',
			title: 'Your endpoint could not answer',
			message: withManualHint('The AI endpoint rejected the draft request. Nothing was saved.')
		};
	}
	if (name === 'NoObjectGeneratedError' || name === 'JSONParseError' || name === 'TypeValidationError') {
		return invalidAIDraftOutput('The AI draft could not be used and was rejected whole. Nothing was saved.');
	}
	if (cause instanceof TypeError || name === 'FetchError') {
		return {
			kind: 'offline',
			title: 'Could not reach your AI endpoint',
			message: withManualHint(
				'This device could not reach the AI endpoint you configured, so no draft was requested. Check the base URL and your connection. Nothing was saved.'
			)
		};
	}
	const rawMessage =
		cause instanceof Error ? cause.message : typeof shape.message === 'string' ? shape.message : '';
	return {
		kind: 'unknown',
		title: 'AI drafting did not finish',
		message: withManualHint(
			redactKey(rawMessage, apiKey) || 'Something went wrong while drafting your week.'
		)
	};
}

/** Strict acceptance gate for a direct reply object: same checks as
 * the server route — shared shape, requested day count, ids subset
 * of the offered catalogue ids, builder caps. */
export function parseDirectAICandidate(
	value: unknown,
	request: AIDraftPlanRequest
): AIDraftValidation {
	return validateAIDraft(value, {
		catalogueIds: request.exerciseIds,
		expectedDaysPerWeek: request.daysPerWeek
	});
}

/** Parse reply text as JSON and run the acceptance gate. Malformed
 * JSON is rejected whole with the plain invalid-output description. */
export function parseDirectAIDraftText(
	text: string,
	request: AIDraftPlanRequest
): AIDraftValidation {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text) as unknown;
	} catch {
		return {
			ok: false,
			reason: 'malformed',
			message: 'The AI draft was not valid JSON, so it was rejected whole. Nothing was saved.'
		};
	}
	return parseDirectAICandidate(parsed, request);
}

/**
 * Ask the configured endpoint for a draft and return it validated.
 * Throws DirectAIDraftError with a plain description on timeout,
 * auth failure, unreachable endpoint or invalid output; nothing is
 * returned (and nothing can be saved) for a rejected draft.
 */
export async function requestDirectAIDraft(args: {
	config: DirectAIDraftCallConfig;
	request: AIDraftPlanRequest;
	timeoutMs?: number;
	fetchImpl?: DirectAIFetch;
	signal?: AbortSignal;
}): Promise<AIDraft> {
	const { config, request } = args;
	const validatedUrl = validateDirectAIBaseUrl(config.baseURL);
	if (!validatedUrl.ok) {
		throw new DirectAIDraftError({
			kind: 'validation',
			title: 'Check the direct AI provider settings',
			message: withManualHint(validatedUrl.message + ' Fix it under More > Server connection. Nothing was sent.')
		});
	}
	if (config.model.trim().length === 0) {
		throw new DirectAIDraftError({
			kind: 'not_configured',
			title: 'Direct AI provider is not set up',
			message: withManualHint(
				'Enter the model name your endpoint expects under More > Server connection. Nothing was sent.'
			)
		});
	}
	if (config.apiKey.trim().length === 0) {
		throw new DirectAIDraftError({
			kind: 'not_configured',
			title: 'Direct AI provider is not set up',
			message: withManualHint(
				'Direct mode needs your API key, saved on this device under More > Server connection. Nothing was sent.'
			)
		});
	}
	const prompt = buildAIDraftPrompt(request);
	const timeoutMs = args.timeoutMs ?? AI_DRAFT_CLIENT_TIMEOUT_MS;
	const controller = new AbortController();
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		controller.abort();
	}, timeoutMs);
	const onExternalAbort = () => controller.abort(args.signal?.reason);
	if (args.signal !== undefined) {
		if (args.signal.aborted) controller.abort(args.signal.reason);
		else args.signal.addEventListener('abort', onExternalAbort, { once: true });
	}
	try {
		// Loaded on demand: the SDK transport is only needed for an
		// actual direct draft, so server-mode users never download it.
		const [{ createOpenAICompatible }, { generateText }] = await Promise.all([
			import('@ai-sdk/openai-compatible'),
			import('ai')
		]);
		const provider = createOpenAICompatible({
			name: 'kirifina-direct',
			baseURL: validatedUrl.url,
			apiKey: config.apiKey.trim(),
			supportsStructuredOutputs: false,
			...(args.fetchImpl !== undefined ? { fetch: args.fetchImpl } : {})
		});
		const result = await generateText({
			model: provider(config.model.trim()),
			system: prompt.system,
			prompt: prompt.prompt,
			abortSignal: controller.signal
		});
		const checked = parseDirectAIDraftText(result.text, request);
		if (!checked.ok) {
			throw new DirectAIDraftError(invalidAIDraftOutput(checked.message));
		}
		return checked.draft;
	} catch (cause) {
		if (cause instanceof DirectAIDraftError) throw cause;
		throw new DirectAIDraftError(
			describeDirectAIDraftError(cause, { timedOut, apiKey: config.apiKey })
		);
	} finally {
		clearTimeout(timer);
		if (args.signal !== undefined) args.signal.removeEventListener('abort', onExternalAbort);
	}
}

export type DirectAIConnectionTestResult =
	| { ok: true; message: string }
	| {
			ok: false;
			kind: 'auth' | 'unreachable' | 'timeout' | 'provider_error' | 'invalid_config';
			message: string;
	  };

async function fetchWithTimeout(
	fetchImpl: DirectAIFetch,
	url: string,
	init: RequestInit,
	timeoutMs: number,
	externalSignal?: AbortSignal
): Promise<Response> {
	const controller = new AbortController();
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		controller.abort();
	}, timeoutMs);
	const onExternalAbort = () => controller.abort(externalSignal?.reason);
	if (externalSignal !== undefined) {
		if (externalSignal.aborted) controller.abort(externalSignal.reason);
		else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
	}
	try {
		return await fetchImpl(url, { ...init, signal: controller.signal });
	} catch (cause) {
		if (timedOut) {
			const err = new Error('timed out');
			err.name = 'AbortError';
			throw err;
		}
		throw cause;
	} finally {
		clearTimeout(timer);
		if (externalSignal !== undefined) externalSignal.removeEventListener('abort', onExternalAbort);
	}
}

/**
 * "Test connection" for the settings card: asks the endpoint for its
 * model list (GET {baseURL}/models) with the configured key. Some
 * compatible endpoints do not list models; for a 404/405 there, one
 * minimal chat ping with the configured model decides instead. The
 * result reports reachable vs auth-failed honestly and never echoes
 * a response body or the key.
 */
export async function testDirectAIConnection(
	config: DirectAIDraftCallConfig,
	options: { fetchImpl?: DirectAIFetch; timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<DirectAIConnectionTestResult> {
	const fetchImpl: DirectAIFetch = options.fetchImpl ?? ((input, init) => fetch(input, init));
	const timeoutMs = options.timeoutMs ?? 15000;
	const validatedUrl = validateDirectAIBaseUrl(config.baseURL);
	if (!validatedUrl.ok) {
		return { ok: false, kind: 'invalid_config', message: validatedUrl.message };
	}
	const headers: Record<string, string> = { accept: 'application/json' };
	if (config.apiKey.trim().length > 0) {
		headers.authorization = 'Bearer ' + config.apiKey.trim();
	}
	let modelsResponse: Response;
	try {
		modelsResponse = await fetchWithTimeout(
			fetchImpl,
			validatedUrl.url + '/models',
			{ method: 'GET', headers },
			timeoutMs,
			options.signal
		);
	} catch (cause) {
		const name = cause instanceof Error ? cause.name : '';
		if (name === 'AbortError' || name === 'TimeoutError') {
			return {
				ok: false,
				kind: 'timeout',
				message: 'The endpoint did not answer in time. Check the base URL and try again.'
			};
		}
		return {
			ok: false,
			kind: 'unreachable',
			message: 'Could not reach that endpoint from this device. Check the base URL and your connection.'
		};
	}
	if (modelsResponse.ok) {
		return {
			ok: true,
			message: 'Reachable — your endpoint answered and accepted the key.'
		};
	}
	if (modelsResponse.status === 401 || modelsResponse.status === 403) {
		return {
			ok: false,
			kind: 'auth',
			message: 'Reachable, but the endpoint rejected the API key (HTTP ' + modelsResponse.status + '). Check the key.'
		};
	}
	if (
		(modelsResponse.status === 404 || modelsResponse.status === 405) &&
		config.model.trim().length > 0
	) {
		let pingResponse: Response;
		try {
			pingResponse = await fetchWithTimeout(
				fetchImpl,
				validatedUrl.url + '/chat/completions',
				{
					method: 'POST',
					headers: { ...headers, 'content-type': 'application/json' },
					body: JSON.stringify({
						model: config.model.trim(),
						messages: [{ role: 'user', content: 'ping' }],
						max_tokens: 1
					})
				},
				timeoutMs,
				options.signal
			);
		} catch (cause) {
			const name = cause instanceof Error ? cause.name : '';
			if (name === 'AbortError' || name === 'TimeoutError') {
				return {
					ok: false,
					kind: 'timeout',
					message: 'The endpoint did not answer the test message in time.'
				};
			}
			return {
				ok: false,
				kind: 'unreachable',
				message: 'Could not reach that endpoint from this device. Check the base URL and your connection.'
			};
		}
		if (pingResponse.ok) {
			return {
				ok: true,
				message:
					'Reachable — the endpoint answered a test message (it does not list models, which is fine).'
			};
		}
		if (pingResponse.status === 401 || pingResponse.status === 403) {
			return {
				ok: false,
				kind: 'auth',
				message:
					'Reachable, but the endpoint rejected the API key for a test message (HTTP ' +
					pingResponse.status +
					'). Check the key and model.'
			};
		}
		return {
			ok: false,
			kind: 'provider_error',
			message:
				'The endpoint answered the test message with HTTP ' + pingResponse.status + ', so it is not usable yet.'
		};
	}
	return {
		ok: false,
		kind: 'provider_error',
		message: 'The endpoint answered with HTTP ' + modelsResponse.status + ', so it is not usable yet.'
	};
}
