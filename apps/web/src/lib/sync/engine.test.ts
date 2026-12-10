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
		queueId: 'q-' + recordId,
		recordId,
		entity: 'workout',
		storeName: 'workouts',
		version: 1,
		queuedAt: NOW,
		record: workout(recordId)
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
			state.applied.push(...records.map((change) => change.record));
			return records.map((change) => change.sequence);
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

describe('runSync cursor and scope safety', () => {
	test('a skipped sequence stops the cursor advance at the contiguous prefix', async () => {
		const state: FakeState = { applied: [], sequences: [], clears: 0, saves: 0, pullCalls: [] };
		const change = (sequence: number, n: number): ServerRecord => ({
			ownerId: 'acct-1',
			sequence,
			record: workout(id(n))
		});
		const pages = new Map<number, PullResponse>([
			[0, { changes: [change(1, 101), change(2, 102), change(3, 103)], nextSequence: 3 }],
			[3, { changes: [], nextSequence: 3 }]
		]);
		const transport: SyncTransport = {
			push: async () => acceptedPush,
			pull: async (since) => pages.get(since) ?? { changes: [], nextSequence: since }
		};
		const ports = fakePorts(transport, 'acct-1', state);
		ports.listConflictIds = async () => new Set([id(102)]);
		const result = await runSync(ports);
		expect(result.status).toBe('synced');
		// Sequences 1 and 3 were applied locally, but the cursor
		// stays at 1 so sequence 2 is re-read next pull, not stranded.
		expect(state.applied.map((r) => r.id)).toEqual([id(101), id(103)]);
		expect(state.sequences).toEqual([1]);
		expect(result.sequence).toBe(1);
	});

	test('a refused pull write (putFromServer race) does not advance past its sequence', async () => {
		const state: FakeState = { applied: [], sequences: [], clears: 0, saves: 0, pullCalls: [] };
		const transport: SyncTransport = {
			push: async () => acceptedPush,
			pull: async (since) =>
				since === 0
					? {
							changes: [
								{ ownerId: 'acct-1', sequence: 7, record: workout(id(201)) },
								{ ownerId: 'acct-1', sequence: 8, record: workout(id(202)) }
							],
							nextSequence: 8
					}
					: { changes: [], nextSequence: since }
		};
		const ports = fakePorts(transport, 'acct-1', state);
		ports.applyServerRecords = async () => [];
		const result = await runSync(ports);
		expect(result.status).toBe('synced');
		expect(state.sequences).toEqual([0]);
		expect(result.sequence).toBe(0);
	});

	test('a scope change after the push response aborts before verdicts are saved', async () => {
		const state: FakeState = { applied: [], sequences: [], clears: 0, saves: 0, pullCalls: [] };
		const transport: SyncTransport = {
			push: async () => acceptedPush,
			pull: async () => ({ changes: [], nextSequence: 0 })
		};
		const ports = fakePorts(transport, 'acct-1', state);
		let validations = 0;
		ports.validateScope = async () => {
			validations += 1;
			return validations === 1;
		};
		const result = await runSync(ports);
		expect(result.status).toBe('error');
		expect(state.saves).toBe(0);
		expect(state.sequences).toEqual([]);
	});

	test('queued snapshots replay in version order even when the local copy has moved on', async () => {
		const state: FakeState = { applied: [], sequences: [], clears: 0, saves: 0, pullCalls: [] };
		const recordId = id(300);
		const v2 = workout(recordId, { version: 2, updatedAt: NOW, title: 'Second' });
		const v3 = workout(recordId, { version: 3, updatedAt: NOW, title: 'Third' });
		const entryFor = (record: typeof v2, queueId: string): OutboxEntry => ({
			queueId,
			recordId,
			entity: 'workout',
			storeName: 'workouts',
			version: record.version,
			queuedAt: NOW,
			record
		});
		const sentVersions: number[] = [];
		const transport: SyncTransport = {
			push: async (records): Promise<PushResponse> => {
				sentVersions.push(...records.map((record) => record.version));
				return {
					acceptedIds: records.map((record) => record.id),
					accepted: records.map((record, index) => ({
						id: record.id,
						version: record.version,
						sequence: index + 1
					})),
					conflicts: [],
					rejected: []
				};
			},
			pull: async () => ({ changes: [], nextSequence: 0 })
		};
		const ports = fakePorts(transport, 'acct-1', state);
		ports.listOutbox = async () => [entryFor(v3, 'q-v3'), entryFor(v2, 'q-v2')];
		ports.getLocalRecords = async () => new Map([[recordId, v3]]);
		const result = await runSync(ports);
		expect(result.status).toBe('synced');
		expect(sentVersions).toEqual([2, 3]);
		expect(result.accepted).toBe(2);
	});
});