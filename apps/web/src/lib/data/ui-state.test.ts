import { describe, expect, test } from 'bun:test';
import {
	BODY_CHART_KIND_KEY,
	BodyChartKindSchema,
	PROGRESS_ONE_REP_MAX_KEY,
	ProgressExerciseIdSchema,
	RECAP_METRIC_KEY,
	RecapMetricSchema,
	RoutinePickerUiStateSchema,
	SessionEffortModesSchema,
	TRAIN_BUILDER_KEY,
	TrainUiStateSchema,
	createUiStateStore,
	routinePickerKey,
	sessionEffortModesKey,
	sessionScrollKey,
	SessionScrollSchema,
	type TrainUiState,
	type UiStateKV
} from './ui-state.ts';
import type { UiStateRow } from './repository.ts';

/** In-memory fake of the uiState object store (same posture as the
 * FakeStore fakes in purge.test.ts): round-trips exercise the real
 * helper and schemas without IndexedDB. */
class FakeUiStateKV implements UiStateKV {
	rows = new Map<string, UiStateRow>();
	async get(key: string): Promise<UiStateRow | undefined> {
		return this.rows.get(key);
	}
	async put(row: UiStateRow): Promise<void> {
		this.rows.set(row.key, row);
	}
	async delete(key: string): Promise<void> {
		this.rows.delete(key);
	}
}

const NOW = '2026-12-12T10:00:00.000Z';

function harness() {
	const kv = new FakeUiStateKV();
	const store = createUiStateStore(kv, () => NOW);
	return { kv, store };
}

describe('createUiStateStore', () => {
	test('round-trips the /train builder state (body-map selection and picker filters)', async () => {
		const { store } = harness();
		const state: TrainUiState = {
			step: 'picker',
			selectedRegions: ['chest', 'triceps'],
			selectedExerciseIds: ['bench-press'],
			query: 'bench',
			equipment: ['barbell']
		};
		await store.set(TRAIN_BUILDER_KEY, state, TrainUiStateSchema);
		expect(await store.get(TRAIN_BUILDER_KEY, TrainUiStateSchema)).toEqual(state);
	});

	test('round-trips session effort modes per workout', async () => {
		const { store } = harness();
		const modes = { 'set-1': 'rir', 'set-2': 'rpe' } as const;
		await store.set(sessionEffortModesKey('w1'), modes, SessionEffortModesSchema);
		expect(await store.get(sessionEffortModesKey('w1'), SessionEffortModesSchema)).toEqual(modes);
		expect(await store.get(sessionEffortModesKey('w2'), SessionEffortModesSchema)).toBeNull();
	});

	test('round-trips routine picker, progress, body and recap picks', async () => {
		const { store } = harness();
		await store.set(
			routinePickerKey('r1'),
			{ query: 'squat', equipment: 'barbell', region: 'quadriceps', openDayId: 'd1' },
			RoutinePickerUiStateSchema
		);
		expect(await store.get(routinePickerKey('r1'), RoutinePickerUiStateSchema)).toEqual({
			query: 'squat',
			equipment: 'barbell',
			region: 'quadriceps',
			openDayId: 'd1'
		});
		await store.set(PROGRESS_ONE_REP_MAX_KEY, 'squat', ProgressExerciseIdSchema);
		expect(await store.get(PROGRESS_ONE_REP_MAX_KEY, ProgressExerciseIdSchema)).toBe('squat');
		await store.set(BODY_CHART_KIND_KEY, 'waist', BodyChartKindSchema);
		expect(await store.get(BODY_CHART_KIND_KEY, BodyChartKindSchema)).toBe('waist');
		await store.set(RECAP_METRIC_KEY, 'workouts', RecapMetricSchema);
		expect(await store.get(RECAP_METRIC_KEY, RecapMetricSchema)).toBe('workouts');
		await store.set(sessionScrollKey('w1'), 420, SessionScrollSchema);
		expect(await store.get(sessionScrollKey('w1'), SessionScrollSchema)).toBe(420);
	});

	test('keys are the exported constants and per-entity builders', () => {
		expect(TRAIN_BUILDER_KEY).toBe('train:builder');
		expect(sessionEffortModesKey('w1')).toBe('session-effort:w1');
		expect(routinePickerKey('r1')).toBe('routine-picker:r1');
		});

	test('a corrupt or stale-shape row reads as null, never throws', async () => {
		const { kv, store } = harness();
		kv.rows.set(TRAIN_BUILDER_KEY, {
			key: TRAIN_BUILDER_KEY,
			value: { step: 'sideways', selectedRegions: ['toes'] },
			updatedAt: NOW
		});
		expect(await store.get(TRAIN_BUILDER_KEY, TrainUiStateSchema)).toBeNull();
		kv.rows.set('progress:one-rep-max-exercise', {
			key: 'other-key',
			value: 'squat',
			updatedAt: NOW
		});
		expect(await store.get(PROGRESS_ONE_REP_MAX_KEY, ProgressExerciseIdSchema)).toBeNull();
	});

	test('an invalid write throws and stores nothing (caller bug, like repository.put)', async () => {
		const { kv, store } = harness();
		await expect(
			store.set(TRAIN_BUILDER_KEY, { step: 'picker' } as never, TrainUiStateSchema)
		).rejects.toThrow('invalid value for train:builder');
		expect(kv.rows.size).toBe(0);
	});

	test('remove deletes the row', async () => {
		const { store } = harness();
		await store.set(PROGRESS_ONE_REP_MAX_KEY, 'squat', ProgressExerciseIdSchema);
		await store.remove(PROGRESS_ONE_REP_MAX_KEY);
		expect(await store.get(PROGRESS_ONE_REP_MAX_KEY, ProgressExerciseIdSchema)).toBeNull();
	});

	test('writes carry the injected clock', async () => {
		const { kv, store } = harness();
		await store.set(PROGRESS_ONE_REP_MAX_KEY, 'squat', ProgressExerciseIdSchema);
		expect(kv.rows.get(PROGRESS_ONE_REP_MAX_KEY)?.updatedAt).toBe(NOW);
	});
});
