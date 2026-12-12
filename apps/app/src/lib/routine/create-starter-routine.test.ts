import { describe, expect, test } from 'bun:test';
import type { Routine, RoutineDay } from '@kirifina/shared';
import { DATABASE_NOT_RESPONDING_MESSAGE, isDatabaseTimeoutError } from '../data/db-timeout.ts';
import {
	createStarterRoutine,
	runStarterRoutineCreation,
	type StarterRoutineStores
} from './create-starter-routine.ts';

const NOW = '2026-12-12T10:00:00.000Z';
const ROUTINE_ID = '11111111-1111-4111-8111-111111111111';
const DAY_ID = '22222222-2222-4222-8222-222222222222';

function recordingStores(overrides: Partial<StarterRoutineStores> = {}): {
	stores: StarterRoutineStores;
	calls: string[];
} {
	const calls: string[] = [];
	const stores: StarterRoutineStores = {
		routines: {
			put: async (record: Routine) => {
				calls.push('put-routine:' + record.id);
				return record;
			},
			delete: async (id: string) => {
				calls.push('delete-routine:' + id);
				return null;
			}
		},
		routineDays: {
			put: async (record: RoutineDay) => {
				calls.push('put-day:' + record.id);
				return record;
			}
		},
		...overrides
	};
	return { stores, calls };
}

const options = { timeoutMs: 20, nowIso: NOW, routineId: ROUTINE_ID, dayId: DAY_ID };

describe('createStarterRoutine', () => {
	test('writes the routine and its first day', async () => {
		const { stores, calls } = recordingStores();
		const result = await createStarterRoutine(stores, options);
		expect(result.routine.id).toBe(ROUTINE_ID);
		expect(result.routine.days).toEqual([DAY_ID]);
		expect(result.day.routineId).toBe(ROUTINE_ID);
		expect(calls).toEqual(['put-routine:' + ROUTINE_ID, 'put-day:' + DAY_ID]);
	});

	test('a store that never resolves triggers the timeout error', async () => {
		const never = new Promise<Routine>(() => undefined);
		const { stores, calls } = recordingStores({
			routines: {
				put: () => never,
				delete: async () => {
					calls.push('delete-routine');
					return null;
				}
			}
		});
		const error = await createStarterRoutine(stores, options).catch((cause: unknown) => cause);
		expect(isDatabaseTimeoutError(error)).toBe(true);
		expect((error as Error).message).toBe(DATABASE_NOT_RESPONDING_MESSAGE);
		// Nothing is auto-deleted on a timeout.
		expect(calls).toEqual([]);
	});

	test('a plain failure on the second write tombstones the routine', async () => {
		const { stores, calls } = recordingStores({
			routineDays: {
				put: async () => {
					throw new Error('day write failed');
				}
			}
		});
		const error = await createStarterRoutine(stores, options).catch((cause: unknown) => cause);
		expect((error as Error).message).toBe('day write failed');
		expect(calls).toEqual([
			'put-routine:' + ROUTINE_ID,
			'delete-routine:' + ROUTINE_ID
		]);
	});
});

describe('runStarterRoutineCreation busy state', () => {
	test('resets busy state on success', async () => {
		const { stores } = recordingStores();
		const seen: boolean[] = [];
		await runStarterRoutineCreation(stores, { setCreating: (v) => seen.push(v) }, options);
		expect(seen).toEqual([true, false]);
	});

	test('resets busy state on failure, including a never-resolving store', async () => {
		const never = new Promise<Routine>(() => undefined);
		const { stores } = recordingStores({
			routines: { put: () => never, delete: async () => null }
		});
		const seen: boolean[] = [];
		const error = await runStarterRoutineCreation(
			stores,
			{ setCreating: (v) => seen.push(v) },
			options
		).catch((cause: unknown) => cause);
		expect(isDatabaseTimeoutError(error)).toBe(true);
		expect(seen).toEqual([true, false]);
	});

	test('resets busy state when a write throws synchronously', async () => {
		const { stores } = recordingStores({
			routines: {
				put: () => {
					throw new Error('sync boom');
				},
				delete: async () => null
			}
		});
		const seen: boolean[] = [];
		await expect(
			runStarterRoutineCreation(stores, { setCreating: (v) => seen.push(v) }, options)
		).rejects.toThrow('sync boom');
		expect(seen).toEqual([true, false]);
	});
});
