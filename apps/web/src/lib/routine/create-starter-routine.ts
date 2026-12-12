import type { Routine, RoutineDay } from '@kirifina/shared';
import {
	isDatabaseTimeoutError,
	withDatabaseTimeout
} from '../data/db-timeout';

/** The two writes a starter routine needs, behind the repository
 * interface so screens never touch storage directly. */
export interface StarterRoutineStores {
	routines: {
		put(record: Routine): Promise<Routine>;
		delete(id: string): Promise<unknown>;
	};
	routineDays: {
		put(record: RoutineDay): Promise<RoutineDay>;
	};
}

export interface StarterRoutineOptions {
	/** Bound for each write (and the compensation delete). Default 15s. */
	timeoutMs?: number;
	nowIso?: string;
	routineId?: string;
	dayId?: string;
}

export interface StarterRoutineResult {
	routine: Routine;
	day: RoutineDay;
}

/** Create a starter routine with one empty day. Each put is bounded: a
 * blocked or never-settling IndexedDB write rejects with the actionable
 * database message instead of hanging the caller forever. On a plain
 * failure part-way through, the routine is tombstoned again (bounded,
 * best-effort) rather than left as a day-less shell. On a timeout no
 * delete is attempted: nothing is auto-deleted, because the timed-out
 * write may still land once the blocking tab closes. */
export async function createStarterRoutine(
	stores: StarterRoutineStores,
	options: StarterRoutineOptions = {}
): Promise<StarterRoutineResult> {
	const timeoutMs = options.timeoutMs;
	const now = options.nowIso ?? new Date().toISOString();
	const routineId = options.routineId ?? crypto.randomUUID();
	const dayId = options.dayId ?? crypto.randomUUID();
	const routine: Routine = {
		id: routineId,
		version: 1,
		createdAt: now,
		updatedAt: now,
		deletedAt: null,
		name: 'New routine',
		days: [dayId],
		isRotation: true,
		weeklyTarget: 3,
		deloadEveryWeeks: null
	};
	const day: RoutineDay = {
		id: dayId,
		version: 1,
		createdAt: now,
		updatedAt: now,
		deletedAt: null,
		routineId,
		name: 'Day 1',
		lightDay: false
	};
	try {
		const savedRoutine = await withDatabaseTimeout(stores.routines.put(routine), timeoutMs);
		const savedDay = await withDatabaseTimeout(stores.routineDays.put(day), timeoutMs);
		return { routine: savedRoutine, day: savedDay };
	} catch (cause) {
		if (!isDatabaseTimeoutError(cause)) {
			try {
				await withDatabaseTimeout(stores.routines.delete(routineId), timeoutMs);
			} catch {
				// Best-effort compensation; the original error is what the user acts on.
			}
		}
		throw cause;
	}
}

/** Run starter-routine creation behind a busy flag that always resets
 * (try/finally), even when a write throws unexpectedly. The screen
 * mirrors the flag into its own state and shows any error. */
export async function runStarterRoutineCreation(
	stores: StarterRoutineStores,
	lifecycle: { setCreating(creating: boolean): void },
	options: StarterRoutineOptions = {}
): Promise<StarterRoutineResult> {
	lifecycle.setCreating(true);
	try {
		return await createStarterRoutine(stores, options);
	} finally {
		lifecycle.setCreating(false);
	}
}
