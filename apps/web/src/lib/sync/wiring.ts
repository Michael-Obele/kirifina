import { LOCAL_MUTATION_EVENT } from '../data/repository';
import { runSync, type SyncPorts, type SyncResult } from './engine';
import { syncBackoffMs } from './merge';
import { ServerClient, ServerClientError, type ServerUser } from './server-client';
import {
	backfillOutbox,
	clearOutboxEntries,
	getLocalSyncRecords,
	ensureAccountScope,
	listConflictIds,
	listOutbox,
	loadSyncSettings,
	saveBackfilledFor,
	saveConflictsAndClearOutbox,
	saveLastSequence,
	saveSignedInEmail,
	applyServerRecords
} from './store';

/**
 * Browser wiring for the sync engine (M6-T2): one shared scheduler,
 * triggered on demand, on app focus/online, and after local mutations.
 * Never a busy loop: a failed attempt schedules exactly one retry with
 * exponential backoff, a successful sync resets the schedule, and an
 * expired sign-in stops retrying until the user signs in again (sync
 * attempts then resume from the settings screen or the next trigger).
 *
 * This module is the only sync code that knows about window events and
 * timers; screens call syncNow()/refreshSession() and read results.
 */

let inFlight: Promise<SyncResult | null> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryAttempt = 0;
let pendingAfterFlight = false;

export async function activeServerClient(): Promise<ServerClient | null> {
	const settings = await loadSyncSettings();
	if (settings.serverUrl === null) return null;
	return new ServerClient({ baseUrl: settings.serverUrl });
}

function browserPorts(client: ServerClient, ownerId: string): SyncPorts {
	return {
		client,
		ownerId,
		listOutbox,
		getLocalRecords: getLocalSyncRecords,
		clearOutbox: clearOutboxEntries,
		saveConflictsAndClearOutbox,
		listConflictIds,
		getSequence: async () => (await loadSyncSettings()).lastSequence,
		setSequence: saveLastSequence,
		applyServerRecords,
		nowIso: () => new Date().toISOString()
	};
}

function clearRetryTimer(): void {
	if (retryTimer !== null) {
		clearTimeout(retryTimer);
		retryTimer = null;
	}
}

function scheduleRetry(): void {
	clearRetryTimer();
	const delay = syncBackoffMs(retryAttempt, Math.random());
	retryAttempt += 1;
	retryTimer = setTimeout(() => {
		retryTimer = null;
		void syncNow();
	}, delay);
}

/**
 * Run one sync now (deduplicated while in flight). Returns null when no
 * server is configured or no session is signed in yet; the settings
 * screen is responsible for sign-in, this path only observes it: it
 * first asks the server who is signed in (the cookie is the authority)
 * and records only what the server answered.
 */
export async function syncNow(): Promise<SyncResult | null> {
	if (inFlight !== null) {
		pendingAfterFlight = true;
		return inFlight;
	}
	const run = (async (): Promise<SyncResult | null> => {
		const client = await activeServerClient();
		if (client === null) return null;
		let me: ServerUser | null;
		try {
			me = await client.me();
		} catch (cause) {
			if (cause instanceof ServerClientError && cause.unreachable) {
				scheduleRetry();
				return {
					status: 'unreachable',
					pushed: 0,
					accepted: 0,
					conflicts: 0,
					unverdicted: 0,
					rejected: 0,
					pulled: 0,
					applied: 0,
					sequence: (await loadSyncSettings()).lastSequence,
					message: 'Server unreachable. Changes stay queued on this device.'
				};
			}
			throw cause;
		}
		if (me === null) {
			await saveSignedInEmail(null);
			return {
				status: 'auth-expired',
				pushed: 0,
				accepted: 0,
				conflicts: 0,
				unverdicted: 0,
				rejected: 0,
				pulled: 0,
				applied: 0,
				sequence: (await loadSyncSettings()).lastSequence,
				message: 'Sign-in expired. Sign in again to sync; logging keeps working offline.'
			};
		}
		// Scope cursor/outbox/conflicts to this server + account
		// (resetting on an account switch), then backfill at most
		// once for a first scoped account — never for a switch.
		await ensureAccountScope(client.baseUrl, me.id, me.email);
		await maybeBackfill(me);
		const result = await runSync(browserPorts(client, me.id));
		if (result.status === 'synced') {
			retryAttempt = 0;
			clearRetryTimer();
		} else if (result.status === 'unreachable' || result.status === 'error') {
			scheduleRetry();
		} else if (result.status === 'auth-expired') {
			await saveSignedInEmail(null);
			clearRetryTimer();
			retryAttempt = 0;
		}
		return result;
	})();
	inFlight = run;
	try {
		return await run;
	} finally {
		inFlight = null;
		if (pendingAfterFlight) {
			pendingAfterFlight = false;
			void syncNow();
		}
	}
}

/** First-connect backfill, once per server + accountId on this
 * device and only for the first scoped account: an account switch
 * clears the previous account's queue and suppresses backfill, so
 * another account's local records are never uploaded to this
 * account. Records created under the signed-in account queue
 * through normal mutations. */
export async function maybeBackfill(me: Pick<ServerUser, 'id' | 'email'>): Promise<number> {
	const settings = await loadSyncSettings();
	if (settings.serverUrl === null) return 0;
	const decision = await ensureAccountScope(settings.serverUrl, me.id, me.email);
	if (!decision.allowBackfill) return 0;
	const queued = await backfillOutbox();
	await saveBackfilledFor(decision.scope);
	return queued;
}

export type ObservedConnection =
	| { kind: 'not-configured' }
	| { kind: 'unreachable' }
	| { kind: 'unverified' }
	| { kind: 'reachable-signed-out' }
	| { kind: 'connected'; email: string };

/** Observe the real connection state for the settings badge. Only
 * states the server actually answered are returned: a network failure
 * is 'unreachable', a 401 is 'reachable-signed-out', and any other
 * answered-but-unusable reply (bad account payload, server error) is
 * 'unverified' — distinct from unreachable, never guessed. */
export async function observeConnection(client: ServerClient): Promise<ObservedConnection> {
	try {
		const me = await client.me();
		if (me !== null) {
			await ensureAccountScope(client.baseUrl, me.id, me.email);
			return { kind: 'connected', email: me.email };
		}
		await saveSignedInEmail(null);
		return { kind: 'reachable-signed-out' };
	} catch (cause) {
		if (cause instanceof ServerClientError && cause.unreachable) {
			return { kind: 'unreachable' };
		}
		return { kind: 'unverified' };
	}
}

let triggersInstalled = false;

/** Install focus/online/mutation triggers once (from the layout).
 * Returns a cleanup for completeness; the app shell installs it for
 * its lifetime. Triggers are silent and queued: they never block a
 * screen, and syncNow deduplicates overlapping calls. */
export function initSyncTriggers(): () => void {
	if (triggersInstalled || typeof window === 'undefined') return () => undefined;
	triggersInstalled = true;

	const kick = (): void => {
		void syncNow().catch(() => undefined);
	};
	// Debounce mutation bursts (a session finishing writes many records):
	// one trigger shortly after the last mutation, never a tight loop.
	let debounce: ReturnType<typeof setTimeout> | null = null;
	const onMutation = (): void => {
		if (debounce !== null) clearTimeout(debounce);
		debounce = setTimeout(() => {
			debounce = null;
			kick();
		}, 1500);
	};
	const onFocus = (): void => kick();
	const onOnline = (): void => kick();

	window.addEventListener('focus', onFocus);
	window.addEventListener('online', onOnline);
	window.addEventListener(LOCAL_MUTATION_EVENT, onMutation);
	// One quiet attempt shortly after launch, when a server is configured.
	const launch = setTimeout(kick, 3000);

	return () => {
		window.removeEventListener('focus', onFocus);
		window.removeEventListener('online', onOnline);
		window.removeEventListener(LOCAL_MUTATION_EVENT, onMutation);
		if (debounce !== null) clearTimeout(debounce);
		clearTimeout(launch);
		clearRetryTimer();
		triggersInstalled = false;
	};
}