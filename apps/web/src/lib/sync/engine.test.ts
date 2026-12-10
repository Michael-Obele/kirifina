import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import {
	WorkoutSchema,
	type PullResponse,
	type PushResponse,
	type ServerRecord,
	type SyncRecord,
	type Workout
} from '@kirifina/shared';
import { runSync, type SyncPorts, type SyncTransport } from './engine';
import type { OutboxEntry } from './merge';

const T1 = '2026-12-10T10:00:00.000Z';
const NOW = '2026-12-10T13:00:00.000Z';

function id(n: number): string {
	return '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
}

function workout(recordId: string, overrides: Partial<Workout> = {}): Workout {
	return v.parse(WorkoutSchema, {
		id: recordId,
		version: 1,
		createdAt: T1,
		updatedAt: T1,
		deletedAt: null,
		date: '2026-12-10',
		title: 'Morning session',
		routineId: null,
		routineDayId: null,
		placeId: null,
		notes: '',
		finishedAt: null,
		...overrides
	});
}

interface FakeState {
	applied: SyncRecord[];
	sequences: number[];
	clears: number;
	saves: number;
	pullCalls: number[];
}

function fakePorts(transport: SyncTransport, ownerId: string | null, state: FakeState): SyncPorts {
	const entry = (recordId: string): OutboxEntry => ({
		recordId,
		entity: 'workout',
		storeName: 'workouts',
		version: 1,
		queuedAt: NOW
	});
	return {
		client: {
			push: async (records) => {
				state.pullCalls.push(-1);
				return transport.push(records);
			},
			pull: async (since) => {
				state.pullCalls.push(since);
				return transport.pull(since);
			}
		},
		ownerId,
		listOutbox: async () => [entry(id(1))],
		getLocalRecords: async () => new Map([[id(1), workout(id(1))]]),
		clearOutbox: async () => {
			state.clears += 1;
		},
		saveConflictsAndClearOutbox: async () => {
			state.saves += 1;
		},
		listConflictIds: async () => new Set<string>(),
		getSequence: async () => 0,
		setSequence: async (sequence) => {
			state.sequences.push(sequence);
		},
		applyServerRecords: async (records) => {
			state.applied.push(...records);
		},
		nowIso: () => NOW
	};
}

const acceptedPush: PushResponse = {
	acceptedIds: [id(1)],
	accepted: [{ id: id(1), version: 1, sequence: 1 }],
	conflicts: [],
	rejected: []
};

describe('runSync pull paging', () => {
	test('loops pull pages until an empty page and advances once to the last sequence', async () => {
		const state: FakeState = { applied: [], sequences: [], clears: 0, saves: 0, pullCalls: [] };
		const record = (n: number): ServerRecord => ({
			ownerId: 'acct-1',
			sequence: n,
			record: workout(id(100 + n))
		});
		const pages = new Map<number, PullResponse>([
			[0, { changes: [record(1)], nextSequence: 1 }],
			[1, { changes: [record(2)], nextSequence: 2 }],
			[2, { changes: [], nextSequence: 2 }]
		]);
		const transport: SyncTransport = {
			push: async () => acceptedPush,
			pull: async (since) => pages.get(since) ?? { changes: [], nextSequence: since }
		};
		const result = await runSync(fakePorts(transport, 'acct-1', state));
		expect(result.status).toBe('synced');
		expect(result.pulled).toBe(2);
		expect(state.applied.map((r) => r.id)).toEqual([id(101), id(102)]);
		expect(state.sequences).toEqual([2]);
		expect(state.pullCalls.filter((c) => c >= 0)).toEqual([0, 1, 2]);
	});

	test('a foreign-owned pulled change aborts without applying or advancing', async () => {
		const state: FakeState = { applied: [], sequences: [], clears: 0, saves: 0, pullCalls: [] };
		const transport: SyncTransport = {
			push: async () => acceptedPush,
			pull: async () => ({
				changes: [{ ownerId: 'someone-else', sequence: 9, record: workout(id(201)) }],
				nextSequence: 9
			})
		};
		const result = await runSync(fakePorts(transport, 'acct-1', state));
		expect(result.status).toBe('error');
		expect(state.applied).toEqual([]);
		expect(state.sequences).toEqual([]);
	});

	test('a conflict naming another account is never saved', async () => {
		const state: FakeState = { applied: [], sequences: [], clears: 0, saves: 0, pullCalls: [] };
		const transport: SyncTransport = {
			push: async (): Promise<PushResponse> => ({
				acceptedIds: [],
				accepted: [],
				conflicts: [
					{
						id: id(1),
						serverVersion: 1,
						serverRecord: { ownerId: 'someone-else', sequence: 3, record: workout(id(1)) }
					}
				],
				rejected: []
			}),
			pull: async () => ({ changes: [], nextSequence: 0 })
		};
		const result = await runSync(fakePorts(transport, 'acct-1', state));
		expect(result.status).toBe('error');
		expect(state.saves).toBe(0);
	});
});