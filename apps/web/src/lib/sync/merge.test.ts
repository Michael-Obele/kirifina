import { describe, expect, test } from 'bun:test';
import * as v from 'valibot';
import {
	ProfileSchema,
	WorkoutSchema,
	type Profile,
	type PushResponse,
	type ServerRecord,
	type SyncRecord,
	type Workout
} from '@kirifina/shared';
import {
	decideAccountScope,
	diffSyncRecords,
	nextSafePullSequence,
	nextSequenceAfterPull,
	orderOutboxEntries,
	planPullApplication,
	planPullChange,
	planPushVerdicts,
	resolveConflictRecord,
	syncBackoffMs,
	syncRecordsEqual,
	type ConflictEntry,
	type OutboxEntry
} from './merge';
import { classifySyncRecord, kindForStore } from './entities';

const T1 = '2026-12-10T10:00:00.000Z';
const T2 = '2026-12-10T11:00:00.000Z';
const T3 = '2026-12-10T12:00:00.000Z';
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

function profile(recordId: string, overrides: Partial<Profile> = {}): Profile {
	return v.parse(ProfileSchema, {
		id: recordId,
		version: 1,
		createdAt: T1,
		updatedAt: T1,
		deletedAt: null,
		displayName: 'Ada',
		unitsPreference: 'metric',
		themePreference: 'system',
		weeklyGoal: 3,
		constraintsText: '',
		...overrides
	});
}

function serverRecord(record: SyncRecord, sequence: number): ServerRecord {
	return { ownerId: 'owner-1', sequence, record };
}

function acceptedResponse(
	entries: { id: string; version: number; sequence: number }[]
): PushResponse {
	return {
		acceptedIds: entries.map((entry) => entry.id),
		accepted: entries,
		conflicts: [],
		rejected: []
	};
}

function conflictResponse(
	record: SyncRecord,
	sequence: number
): PushResponse {
	return {
		acceptedIds: [],
		accepted: [],
		conflicts: [
			{
				id: record.id,
				serverVersion: record.version,
				serverRecord: serverRecord(record, sequence)
			}
		],
		rejected: []
	};
}

function pushedEntry(record: SyncRecord, queueId = 'q-' + record.id + '-' + String(record.version)) {
	const classified = classifySyncRecord(record);
	if (classified === null) throw new Error('fixture record does not classify');
	return {
		entry: {
			queueId,
			recordId: record.id,
			entity: classified.def.kind,
			storeName: classified.def.storeName,
			version: record.version,
			queuedAt: NOW,
			record
		} satisfies OutboxEntry,
		record
	};
}

describe('planPushVerdicts: accepted', () => {
	test('accepted write clears its outbox entry and stores no conflict', () => {
		const recordId = id(1);
		const pushed = workout(recordId);
		const plan = planPushVerdicts(
			[pushedEntry(pushed)],
			acceptedResponse([{ id: recordId, version: 1, sequence: 7 }]),
			new Map([[recordId, pushed]]),
			NOW
		);
		expect(plan.clearOutbox).toEqual([
			{ queueId: 'q-' + recordId + '-1', recordId, storeName: 'workouts', version: 1 }
		]);
		expect(plan.conflicts).toEqual([]);
		expect(plan.rejectedIds).toEqual([]);
		expect(plan.unverdictedIds).toEqual([]);
		expect(plan.accepted).toEqual([{ id: recordId, version: 1, sequence: 7 }]);
	});

	test('a rejected verdict clears its outbox entry conditionally and stores no conflict', () => {
		const recordId = id(21);
		const pushed = workout(recordId);
		const response: PushResponse = {
			acceptedIds: [],
			accepted: [],
			conflicts: [],
			rejected: [{ id: recordId, reason: 'foreign_owned' }]
		};
		const plan = planPushVerdicts(
			[pushedEntry(pushed)],
			response,
			new Map([[recordId, pushed]]),
			NOW
		);
		expect(plan.clearOutbox).toEqual([
			{ queueId: 'q-' + recordId + '-1', recordId, storeName: 'workouts', version: 1 }
		]);
		expect(plan.rejectedIds).toEqual([recordId]);
		expect(plan.unverdictedIds).toEqual([]);
		expect(plan.conflicts).toEqual([]);
	});

	test('a record the server silently skipped keeps its outbox entry', () => {
		const recordId = id(2);
		const pushed = workout(recordId);
		const plan = planPushVerdicts(
			[pushedEntry(pushed)],
			acceptedResponse([]),
			new Map([[recordId, pushed]]),
			NOW
		);
		expect(plan.clearOutbox).toEqual([]);
		expect(plan.unverdictedIds).toEqual([recordId]);
	});
});

describe('planPushVerdicts: rejected conflict', () => {
	test('rejected write keeps the local record and stores the server version as a conflict', () => {
		const recordId = id(3);
		const local = workout(recordId, { version: 2, updatedAt: T2, title: 'My offline edit' });
		const server = workout(recordId, { version: 2, updatedAt: T3, title: 'Server edit' });
		const plan = planPushVerdicts(
			[pushedEntry(local)],
			conflictResponse(server, 9),
			new Map([[recordId, local]]),
			NOW
		);
		expect(plan.clearOutbox).toEqual([
			{ queueId: 'q-' + recordId + '-2', recordId, storeName: 'workouts', version: 2 }
		]);
		expect(plan.rejectedIds).toEqual([]);
		expect(plan.conflicts).toHaveLength(1);
		const conflict = plan.conflicts[0] as ConflictEntry;
		expect(conflict.recordId).toBe(recordId);
		expect(conflict.entity).toBe('workout');
		expect(conflict.storeName).toBe('workouts');
		expect(conflict.localRecord).toEqual(local);
		expect(conflict.serverRecord).toEqual(server);
		expect(conflict.serverSequence).toBe(9);
		expect(conflict.detectedAt).toBe(NOW);

		const differences = diffSyncRecords(conflict.localRecord, conflict.serverRecord);
		const titles = differences.filter((diff) => diff.field === 'title');
		expect(titles).toEqual([{ field: 'title', local: 'My offline edit', server: 'Server edit' }]);
	});
});

describe('planPushVerdicts: append-only replay', () => {
	test('two queued edits of one record clear by their own queue tokens', () => {
		const recordId = id(30);
		const v2 = workout(recordId, { version: 2, updatedAt: T2, title: 'Edit one' });
		const v3 = workout(recordId, { version: 3, updatedAt: T3, title: 'Edit two' });
		const response: PushResponse = {
			acceptedIds: [recordId, recordId],
			accepted: [
				{ id: recordId, version: 2, sequence: 31 },
				{ id: recordId, version: 3, sequence: 32 }
			],
			conflicts: [],
			rejected: []
		};
		const plan = planPushVerdicts(
			[pushedEntry(v2, 'q-v2'), pushedEntry(v3, 'q-v3')],
			response,
			new Map([[recordId, v3]]),
			NOW
		);
		expect(plan.clearOutbox).toEqual([
			{ queueId: 'q-v2', recordId, storeName: 'workouts', version: 2 },
			{ queueId: 'q-v3', recordId, storeName: 'workouts', version: 3 }
		]);
		expect(plan.accepted).toHaveLength(2);
		expect(plan.unverdictedIds).toEqual([]);
	});

	test('a conflicted first entry and an accepted successor each clear their own token', () => {
		const recordId = id(31);
		const v2 = workout(recordId, { version: 2, updatedAt: T2, title: 'Mine v2' });
		const v3 = workout(recordId, { version: 3, updatedAt: T3, title: 'Mine v3' });
		const server = workout(recordId, { version: 2, updatedAt: T3, title: 'Server v2' });
		const response: PushResponse = {
			acceptedIds: [recordId],
			accepted: [{ id: recordId, version: 3, sequence: 41 }],
			conflicts: [
				{ id: recordId, serverVersion: 2, serverRecord: serverRecord(server, 40) }
			],
			rejected: []
		};
		const plan = planPushVerdicts(
			[pushedEntry(v2, 'q-a'), pushedEntry(v3, 'q-b')],
			response,
			new Map([[recordId, v3]]),
			NOW
		);
		expect(plan.clearOutbox.map((clear) => clear.queueId)).toEqual(['q-a', 'q-b']);
		expect(plan.accepted.map((entry) => entry.version)).toEqual([3]);
		expect(plan.conflicts).toHaveLength(1);
		expect(plan.conflicts[0]?.serverRecord).toEqual(server);
	});
});

describe('orderOutboxEntries and nextSafePullSequence', () => {
	test('per-record replay order is ascending version even when timestamps tie or skew', () => {
		const recordId = id(32);
		const entry = (version: number, queuedAt: string): OutboxEntry => ({
			queueId: 'q-' + String(version),
			recordId,
			entity: 'workout',
			storeName: 'workouts',
			version,
			queuedAt
		});
		const ordered = orderOutboxEntries([
			entry(3, T1),
			entry(2, T3),
			entry(4, T3)
		]);
		expect(ordered.map((item) => item.version)).toEqual([2, 3, 4]);
	});

	test('the safe cursor stops at the first unsafe sequence', () => {
		const changes = [1, 2, 3].map((n) => serverRecord(workout(id(40 + n)), n * 10));
		expect(nextSafePullSequence(0, changes, new Set([10, 20, 30]))).toBe(30);
		expect(nextSafePullSequence(0, changes, new Set([10, 30]))).toBe(10);
		expect(nextSafePullSequence(5, changes, new Set([30]))).toBe(5);
		expect(nextSafePullSequence(5, [], new Set<number>())).toBe(5);
	});
});

describe('planPullChange: tombstone vs edit', () => {
	test('a newer server tombstone deletes the local edit when nothing is pending', () => {
		const recordId = id(4);
		const local = workout(recordId, { version: 2, updatedAt: T2, title: 'Edited' });
		const tombstone = workout(recordId, {
			version: 3,
			updatedAt: T3,
			deletedAt: T3,
			title: 'Edited'
		});
		expect(
			planPullChange({
				server: serverRecord(tombstone, 5),
				local,
				hasPendingOutbox: false,
				hasConflict: false
			})
		).toBe('apply');
		const plan = planPullApplication(
			[serverRecord(tombstone, 5)],
			new Map([[recordId, local]]),
			[],
			new Set<string>()
		);
		expect(plan.apply.map((change) => change.record.deletedAt)).toEqual([T3]);
	});

	test('a newer server edit resurrects a local tombstone', () => {
		const recordId = id(5);
		const local = workout(recordId, { version: 2, updatedAt: T2, deletedAt: T2 });
		const resurrected = workout(recordId, { version: 3, updatedAt: T3, title: 'Back again' });
		expect(
			planPullChange({
				server: serverRecord(resurrected, 6),
				local,
				hasPendingOutbox: false,
				hasConflict: false
			})
		).toBe('apply');
	});

	test('an older server edit never overwrites a newer local tombstone', () => {
		const recordId = id(6);
		const local = workout(recordId, { version: 3, updatedAt: T3, deletedAt: T3 });
		const staleEdit = workout(recordId, { version: 2, updatedAt: T2, title: 'Stale edit' });
		expect(
			planPullChange({
				server: serverRecord(staleEdit, 7),
				local,
				hasPendingOutbox: false,
				hasConflict: false
			})
		).toBe('local-ahead');
	});

	test('a pending local write is never clobbered by a pull', () => {
		const recordId = id(7);
		const local = workout(recordId, { version: 2, updatedAt: T2, title: 'Offline edit' });
		const server = workout(recordId, { version: 3, updatedAt: T3, title: 'Server newer' });
		expect(
			planPullChange({
				server: serverRecord(server, 8),
				local,
				hasPendingOutbox: true,
				hasConflict: false
			})
		).toBe('local-write-pending');
	});

	test('a record with an unresolved conflict is not overwritten by a pull', () => {
		const recordId = id(8);
		const local = workout(recordId, { version: 2, updatedAt: T2, title: 'Mine' });
		const server = workout(recordId, { version: 2, updatedAt: T3, title: 'Theirs' });
		expect(
			planPullChange({
				server: serverRecord(server, 9),
				local,
				hasPendingOutbox: false,
				hasConflict: true
			})
		).toBe('conflict-on-record');
	});
});

describe('sequence application and idempotent replay', () => {
	test('the cursor advances only from pull responses and never backwards', () => {
		expect(nextSequenceAfterPull(5, 9)).toBe(9);
		expect(nextSequenceAfterPull(9, 9)).toBe(9);
		expect(nextSequenceAfterPull(9, 4)).toBe(9);
	});

	test('applying the same pull page twice applies nothing the second time', () => {
		const recordId = id(9);
		const server = workout(recordId, { version: 2, updatedAt: T2, title: 'From server' });
		const page = [serverRecord(server, 11)];
		const local = new Map<string, SyncRecord>();
		const first = planPullApplication(page, local, [], new Set<string>());
		expect(first.apply).toHaveLength(1);
		local.set(recordId, server);
		const second = planPullApplication(page, local, [], new Set<string>());
		expect(second.apply).toEqual([]);
		expect(second.skippedSequences).toEqual([11]);
	});

	test('an identical pulled copy clears a leftover outbox entry (crashed-after-push replay)', () => {
		const recordId = id(10);
		const local = workout(recordId, { version: 2, updatedAt: T2 });
		const entry: OutboxEntry = {
			queueId: 'q-identical-2',
			recordId,
			entity: 'workout',
			storeName: 'workouts',
			version: 2,
			queuedAt: NOW,
			record: local
		};
		expect(entry.entity).toBe(kindForStore('workouts'));
		const plan = planPullApplication(
			[serverRecord(local, 12)],
			new Map([[recordId, local]]),
			[entry],
			new Set<string>()
		);
		expect(plan.apply).toEqual([]);
		expect(plan.clearOutbox).toEqual([
			{ queueId: 'q-identical-2', recordId, storeName: 'workouts', version: 2 }
		]);
		expect(plan.identicalSequences).toEqual([12]);
	});

	test('replaying the same push verdicts produces the same plan', () => {
		const recordId = id(11);
		const local = workout(recordId, { version: 2, updatedAt: T2, title: 'Mine' });
		const server = workout(recordId, { version: 2, updatedAt: T3, title: 'Theirs' });
		const response = conflictResponse(server, 13);
		const localById = new Map([[recordId, local]]);
		const first = planPushVerdicts([pushedEntry(local)], response, localById, NOW);
		const second = planPushVerdicts([pushedEntry(local)], response, localById, NOW);
		expect(second).toEqual(first);
	});

	test('deep equality ignores key order but catches payload drift', () => {
		const recordId = id(12);
		const a = workout(recordId);
		const reordered = JSON.parse(
			JSON.stringify(a, Object.keys(a).sort())
		) as SyncRecord;
		expect(syncRecordsEqual(a, reordered)).toBe(true);
		expect(syncRecordsEqual(a, profile(recordId))).toBe(false);
	});
});

describe('resolveConflictRecord', () => {
	function conflict(local: SyncRecord, server: SyncRecord): ConflictEntry {
		const classified = classifySyncRecord(server);
		return {
			recordId: server.id,
			entity: classified?.def.kind ?? 'workout',
			storeName: classified?.def.storeName ?? 'workouts',
			localRecord: local,
			serverRecord: server,
			serverSequence: 21,
			detectedAt: NOW
		};
	}

	test('keeping the local side writes a new version above both sides', () => {
		const recordId = id(13);
		const local = workout(recordId, { version: 2, updatedAt: T2, title: 'Mine' });
		const server = workout(recordId, { version: 4, updatedAt: T3, title: 'Theirs' });
		const resolved = resolveConflictRecord(conflict(local, server), 'local', NOW);
		expect(resolved.version).toBe(5);
		expect(resolved.updatedAt).toBe(NOW);
		expect(resolved).toMatchObject({ title: 'Mine', id: recordId });
		const classified = classifySyncRecord(resolved);
		expect(classified?.def.kind).toBe('workout');
	});

	test('keeping the server side writes the server payload as a new version', () => {
		const recordId = id(14);
		const local = workout(recordId, { version: 3, updatedAt: T2, title: 'Mine' });
		const server = workout(recordId, { version: 3, updatedAt: T3, title: 'Theirs' });
		const resolved = resolveConflictRecord(conflict(local, server), 'server', NOW);
		expect(resolved.version).toBe(4);
		expect(resolved).toMatchObject({ title: 'Theirs' });
	});

	test('a divergent local copy with a higher version resolves onto the server line', () => {
		const recordId = id(22);
		const local = workout(recordId, { version: 5, updatedAt: T3, title: 'Mine' });
		const server = workout(recordId, { version: 2, updatedAt: T2, title: 'Theirs' });
		const resolved = resolveConflictRecord(conflict(local, server), 'local', NOW);
		expect(resolved.version).toBe(3);
		expect(resolved).toMatchObject({ title: 'Mine' });
	});

	test('keeping a local tombstone stays deleted at the new version', () => {
		const recordId = id(15);
		const local = workout(recordId, { version: 2, updatedAt: T3, deletedAt: T3 });
		const server = workout(recordId, { version: 2, updatedAt: T2, title: 'Edited' });
		const resolved = resolveConflictRecord(conflict(local, server), 'local', NOW);
		expect(resolved.version).toBe(3);
		expect(resolved.deletedAt).toBe(T3);
	});

	test('a profile conflict resolves unit preference either way', () => {
		const recordId = id(16);
		const local = profile(recordId, { version: 2, updatedAt: T2, unitsPreference: 'imperial' });
		const server = profile(recordId, { version: 2, updatedAt: T3, unitsPreference: 'metric' });
		const resolved = resolveConflictRecord(conflict(local, server), 'server', NOW) as Profile;
		expect(resolved.unitsPreference).toBe('metric');
		expect(resolved.version).toBe(3);
	});
});

describe('decideAccountScope', () => {
	const server = 'https://sync.example.com';

	test('same account keeps state and does not re-backfill', () => {
		const decision = decideAccountScope({
			storedScope: server + '|acct-1',
			storedEmail: 'a@example.com',
			serverUrl: server,
			accountId: 'acct-1',
			email: 'a@example.com',
			backfilledFor: server + '|acct-1'
		});
		expect(decision).toEqual({
			action: 'same',
			scope: server + '|acct-1',
			clearSyncState: false,
			allowBackfill: false
		});
	});

	test('first scoped account may backfill once', () => {
		const decision = decideAccountScope({
			storedScope: null,
			storedEmail: null,
			serverUrl: server,
			accountId: 'acct-1',
			email: 'a@example.com',
			backfilledFor: null
		});
		expect(decision.action).toBe('first');
		expect(decision.clearSyncState).toBe(false);
		expect(decision.allowBackfill).toBe(true);
	});

	test('an account switch clears state and never backfills', () => {
		const decision = decideAccountScope({
			storedScope: server + '|acct-1',
			storedEmail: 'a@example.com',
			serverUrl: server,
			accountId: 'acct-2',
			email: 'b@example.com',
			backfilledFor: server + '|acct-1'
		});
		expect(decision).toEqual({
			action: 'switch',
			scope: server + '|acct-2',
			clearSyncState: true,
			allowBackfill: false
		});
	});

	test('legacy email marker for the same email counts as already backfilled', () => {
		const decision = decideAccountScope({
			storedScope: null,
			storedEmail: 'a@example.com',
			serverUrl: server,
			accountId: 'acct-1',
			email: 'a@example.com',
			backfilledFor: server + '|a@example.com'
		});
		expect(decision.action).toBe('first');
		expect(decision.allowBackfill).toBe(false);
	});

	test('legacy stored email for a different account is a switch', () => {
		const decision = decideAccountScope({
			storedScope: null,
			storedEmail: 'a@example.com',
			serverUrl: server,
			accountId: 'acct-2',
			email: 'b@example.com',
			backfilledFor: server + '|a@example.com'
		});
		expect(decision.action).toBe('switch');
		expect(decision.clearSyncState).toBe(true);
		expect(decision.allowBackfill).toBe(false);
	});
});

describe('syncBackoffMs', () => {
	test('doubles from one second and caps at sixty seconds', () => {
		expect(syncBackoffMs(0)).toBe(1000);
		expect(syncBackoffMs(1)).toBe(2000);
		expect(syncBackoffMs(2)).toBe(4000);
		expect(syncBackoffMs(6)).toBe(60_000);
		expect(syncBackoffMs(20)).toBe(60_000);
	});

	test('jitter is bounded and deterministic for a given input', () => {
		const withJitter = syncBackoffMs(2, 0.5);
		expect(withJitter).toBe(4500);
		expect(syncBackoffMs(2, 0.5)).toBe(withJitter);
	});
});