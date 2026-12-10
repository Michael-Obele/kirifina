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
	resetSequenceAndConflicts,
	saveBackfilledFor,
	saveConflictsAndClearOutbox,
	saveLastSequence,
	saveServerUrl,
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
 *
 * Serialization: every sync run and every account-scope transition
 * (sign-in/sign-up, sign-out, server-URL change, connection observe,
 * account deletion via runSyncTransition) goes through ONE promise
 * mutex, so a run started for account A can never still be writing
 * when the cookie jar switches to account B. Inside a run the engine
 * additionally re-validates owner + generation between batches
 * (browserPorts.validateScope), which also catches scope changes
 * made from another tab.
 */

let inFlight: Promise<SyncResult | null> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryAttempt = 0;
let pendingAfterFlight = false;

/* Bumped whenever a scope transition starts (and when an observe
   discovers the stored scope was for another account), so a sync
   run holding an older generation aborts between batches instead
   of committing writes under the new account. */
let scopeGeneration = 0;

/* The one mutex tail: each serialized operation is chained after
   the previous one settles (successfully or not). */
let syncTail: Promise<void> = Promise.resolve();

function enqueueSyncOperation<T>(operation: () => Promise<T>): Promise<T> {
	const run = syncTail.then(operation);
	syncTail = run.then(
		() => undefined,
		() => undefined
	);
	return run;
}

/** Serialize a caller-defined account transition (for example the
 * server-account deletion flow) through the same mutex as syncNow.
 * The generation bump happens at call time, so an in-flight run for
 * the outgoing account aborts between batches even while it still
 * holds the mutex ahead of this transition. */
export function runSyncTransition<T>(operation: () => Promise<T>): Promise<T> {
	scopeGeneration += 1;
	return enqueueSyncOperation(operation);
}

export async function activeServerClient(): Promise<ServerClient | null> {
	const settings = await loadSyncSettings();
	if (settings.serverUrl === null) return null;
	return new ServerClient({ baseUrl: settings.serverUrl });
}

function browserPorts(client: ServerClient, ownerId: string, generation: number): SyncPorts {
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
		validateScope: async () => {
			if (generation !== scopeGeneration) return false;
			const settings = await loadSyncSettings();
			return settings.accountId === ownerId && settings.serverUrl === client.baseUrl;
		},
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

/* The sync run body. Only ever invoked through enqueueSyncOperation
   (via syncNow), so no scope transition can interleave with it. */
async function runSyncLocked(): Promise<SyncResult | null> {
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
	await maybeBackfillLocked(me);
	const generation = scopeGeneration;
	const result = await runSync(browserPorts(client, me.id, generation));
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
}

/**
 * Run one sync now (deduplicated while in flight, serialized with
 * every account-scope transition). Returns null when no server is
 * configured or no session is signed in yet; the settings screen is
 * responsible for sign-in, this path only observes it: it first asks
 * the server who is signed in (the cookie is the authority) and
 * records only what the server answered.
 */
export function syncNow(): Promise<SyncResult | null> {
	if (inFlight !== null) {
		pendingAfterFlight = true;
		return inFlight;
	}
	const run = enqueueSyncOperation(runSyncLocked);
	inFlight = run;
	const settle = (): void => {
		if (inFlight === run) inFlight = null;
		if (pendingAfterFlight) {
			pendingAfterFlight = false;
			void syncNow();
		}
	};
	void run.then(settle, settle);
	return run;
}

/** First-connect backfill, once per server + accountId on this
 * device and only for the first scoped account: an account switch
 * clears the previous account's queue and suppresses backfill, so
 * another account's local records are never uploaded to this
 * account. Records created under the signed-in account queue
 * through normal mutations. */
async function maybeBackfillLocked(me: Pick<ServerUser, 'id' | 'email'>): Promise<number> {
	const settings = await loadSyncSettings();
	if (settings.serverUrl === null) return 0;
	const decision = await ensureAccountScope(settings.serverUrl, me.id, me.email);
	if (!decision.allowBackfill) return 0;
	const queued = await backfillOutbox();
	await saveBackfilledFor(decision.scope);
	return queued;
}

export function maybeBackfill(me: Pick<ServerUser, 'id' | 'email'>): Promise<number> {
	return enqueueSyncOperation(() => maybeBackfillLocked(me));
}

export type ObservedConnection =
	| { kind: 'not-configured' }
	| { kind: 'unreachable' }
	| { kind: 'unverified' }
	| { kind: 'reachable-signed-out' }
	| { kind: 'connected'; email: string };

async function observeConnectionLocked(client: ServerClient): Promise<ObservedConnection> {
	try {
		const me = await client.me();
		if (me !== null) {
			const decision = await ensureAccountScope(client.baseUrl, me.id, me.email);
			if (decision.action !== 'same') scopeGeneration += 1;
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

/** Observe the real connection state for the settings badge. Only
 * states the server actually answered are returned: a network failure
 * is 'unreachable', a 401 is 'reachable-signed-out', and any other
 * answered-but-unusable reply (bad account payload, server error) is
 * 'unverified' — distinct from unreachable, never guessed. Serialized
 * with sync runs and scope transitions, so observing (which may
 * re-scope to the cookie's account) can never race a sync run. */
export function observeConnection(client: ServerClient): Promise<ObservedConnection> {
	return enqueueSyncOperation(() => observeConnectionLocked(client));
}

/** Sign in and scope this device to the new account as one
 * serialized transition: the cookie change, the account-scope
 * switch and the first-connect backfill all happen inside the
 * mutex, so no sync run for the previous account can commit a
 * write after the new account's cookie lands. A backfill failure
 * is reported as queued 0 (the sign-in itself already succeeded);
 * the next sync's backfill pass retries when still allowed. */
export function signInScoped(
	client: ServerClient,
	email: string,
	password: string
): Promise<{ user: ServerUser; queued: number }> {
	return enqueueSyncOperation(async () => {
		scopeGeneration += 1;
		const user = await client.signIn(email, password);
		await ensureAccountScope(client.baseUrl, user.id, user.email);
		let queued = 0;
		try {
			queued = await maybeBackfillLocked(user);
		} catch {
			queued = 0;
		}
		return { user, queued };
	});
}

export function signUpScoped(
	client: ServerClient,
	email: string,
	password: string,
	name: string
): Promise<{ user: ServerUser; queued: number }> {
	return enqueueSyncOperation(async () => {
		scopeGeneration += 1;
		const user = await client.signUp(email, password, name);
		await ensureAccountScope(client.baseUrl, user.id, user.email);
		let queued = 0;
		try {
			queued = await maybeBackfillLocked(user);
		} catch {
			queued = 0;
		}
		return { user, queued };
	});
}

/** Save a new server URL and observe the connection to it as one
 * serialized transition: when the URL changed, the old server's
 * cursor/outbox/conflicts are reset first, all inside the mutex. */
export function saveServerUrlScoped(url: string): Promise<ObservedConnection> {
	return enqueueSyncOperation(async () => {
		scopeGeneration += 1;
		const settings = await loadSyncSettings();
		if (settings.serverUrl !== null && settings.serverUrl !== url) {
			await resetSequenceAndConflicts();
			await saveBackfilledFor(null);
		}
		await saveServerUrl(url);
		await saveSignedInEmail(null);
		return observeConnectionLocked(new ServerClient({ baseUrl: url }));
	});
}

/** Sign out as one serialized transition. A 401 from the server
 * means already signed out there; the local marker is cleared
 * either way. */
export function signOutScoped(
	client: ServerClient
): Promise<'signed-out' | 'already-signed-out'> {
	return enqueueSyncOperation(async () => {
		scopeGeneration += 1;
		try {
			await client.signOut();
		} catch (cause) {
			if (cause instanceof ServerClientError && cause.status === 401) {
				await saveSignedInEmail(null);
				return 'already-signed-out' as const;
			}
			throw cause;
		}
		await saveSignedInEmail(null);
		return 'signed-out' as const;
	});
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
