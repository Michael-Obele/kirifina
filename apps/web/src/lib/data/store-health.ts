/**
 * Startup validation for the on-device stores (M5-T2, plan/architecture.md
 * "Corrupt or missing store"). Injectable on purpose: the check takes
 * already-opened database metadata ({ version, storeNames }) or an opener
 * per database, so tests drive version mismatch, missing stores, a failed
 * open and a blocked open with fakes. The real IndexedDB wiring lives in
 * purge-store.ts; this module never touches IndexedDB itself.
 *
 * A corrupt record inside an otherwise valid store is NOT a failure here:
 * version and store names still match, repositories report those rows as
 * warnings (the existing corrupt-row banners), and the app opens normally.
 */

export interface OpenedDatabaseInfo {
	version: number;
	storeNames: readonly string[];
}

export type StoreRecoveryReason = 'version-mismatch' | 'missing-stores' | 'blocked' | 'open-failed';

export type StoreHealth =
	| { status: 'ok' }
	| {
			status: 'recovery';
			reason: StoreRecoveryReason;
			database: string;
			detail: string;
	  };

export interface StoreToCheck {
	/** Human label shown on the recovery screen, e.g. 'Kirifina records store'. */
	database: string;
	expectedVersion: number;
	expectedStores: readonly string[];
	open: () => Promise<OpenedDatabaseInfo>;
}

/** Compare one opened database against what this app version expects. */
export function evaluateDatabaseHealth(
	database: string,
	info: OpenedDatabaseInfo,
	expectedVersion: number,
	expectedStores: readonly string[]
): StoreHealth {
	if (info.version !== expectedVersion) {
		return {
			status: 'recovery',
			reason: 'version-mismatch',
			database,
			detail:
				database +
				' is version ' +
				String(info.version) +
				', but this version of Kirifina expects version ' +
				String(expectedVersion) +
				'.'
		};
	}
	const present = new Set(info.storeNames);
	const missing = expectedStores.filter((name) => !present.has(name));
	if (missing.length > 0) {
		return {
			status: 'recovery',
			reason: 'missing-stores',
			database,
			detail: database + ' is missing expected stores: ' + missing.join(', ') + '.'
		};
	}
	return { status: 'ok' };
}

export interface StoreCheckOptions {
	/** How long to wait for one database to open before treating it as
	 * blocked. Another tab holding an older connection can leave an open
	 * waiting indefinitely; indexedDB.open itself never errors then. */
	timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 3000;

type OpenOutcome =
	| { kind: 'opened'; info: OpenedDatabaseInfo }
	| { kind: 'failed'; error: unknown }
	| { kind: 'blocked' };

async function raceOpen(store: StoreToCheck, timeoutMs: number): Promise<OpenOutcome> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const opened: Promise<OpenOutcome> = Promise.resolve()
		.then(() => store.open())
		.then(
			(info): OpenOutcome => ({ kind: 'opened', info }),
			(error): OpenOutcome => ({ kind: 'failed', error })
		);
	const blocked = new Promise<OpenOutcome>((resolve) => {
		timer = setTimeout(() => resolve({ kind: 'blocked' }), timeoutMs);
	});
	try {
		return await Promise.race([opened, blocked]);
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}

/** Open every store in order and validate it. The first problem wins and
 * is reported as a recovery state; nothing is modified here. */
export async function checkStoresHealth(
	stores: readonly StoreToCheck[],
	options: StoreCheckOptions = {}
): Promise<StoreHealth> {
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	for (const store of stores) {
		const outcome = await raceOpen(store, timeoutMs);
		if (outcome.kind === 'blocked') {
			return {
				status: 'recovery',
				reason: 'blocked',
				database: store.database,
				detail:
					store.database +
					' could not be opened because another tab or window may be using it. Close other Kirifina tabs, then try opening it again.'
			};
		}
		if (outcome.kind === 'failed') {
			return {
				status: 'recovery',
				reason: 'open-failed',
				database: store.database,
				detail:
					store.database +
					' could not be opened. ' +
					(outcome.error instanceof Error ? outcome.error.message : String(outcome.error))
			};
		}
		const health = evaluateDatabaseHealth(
			store.database,
			outcome.info,
			store.expectedVersion,
			store.expectedStores
		);
		if (health.status === 'recovery') return health;
	}
	return { status: 'ok' };
}
