import * as v from 'valibot';
import {
	BodyRecordKindSchema,
	BodyRegionSchema,
	EquipmentSchema,
	type BodyRecordKind,
	type BodyRegion,
	type Equipment
} from '@kirifina/shared';
import { getStore } from './db';
import { uiStateRows, type UiStateRow } from './repository';

/**
 * Device-local UI state that must survive a reload (DB v3 uiState
 * store). Screens keep their $state as the source of truth while
 * mounted; this helper is the write-through copy: hydrate on mount,
 * persist on change, never before hydration completes (callers gate
 * their persist effects on a hydrated flag so defaults cannot
 * overwrite the stored copy).
 *
 * Every value is validated with the caller-provided Valibot schema on
 * both write (a bad write throws: caller bug, like repository.put)
 * and read (a corrupt or stale-shape row reads as null so the screen
 * falls back to its defaults). Rows are device-local only: the
 * uiState store is in no backup entity list and no sync kind, so UI
 * preferences never leave the device. Theme is deliberately NOT here:
 * mode-watcher already persists it under its own localStorage key.
 */
export interface UiStateKV {
	get(key: string): Promise<UiStateRow | undefined>;
	put(row: UiStateRow): Promise<void>;
	delete(key: string): Promise<void>;
}

export interface UiStateStore {
	get<T>(key: string, schema: v.GenericSchema<unknown, T>): Promise<T | null>;
	set<T>(key: string, value: T, schema: v.GenericSchema<any, T>): Promise<void>;
	remove(key: string): Promise<void>;
}

export function createUiStateStore(
	kv: UiStateKV,
	now: () => string = () => new Date().toISOString()
): UiStateStore {
	return {
		async get<T>(key: string, schema: v.GenericSchema<unknown, T>): Promise<T | null> {
			const raw = await kv.get(key);
			if (raw === undefined) return null;
			const row = v.safeParse(
				v.strictObject({
					key: v.pipe(v.string(), v.minLength(1)),
					value: v.unknown(),
					updatedAt: v.string()
				}),
				raw
			);
			if (!row.success || row.output.key !== key) return null;
			const parsed = v.safeParse(schema, row.output.value);
			return parsed.success ? parsed.output : null;
		},
		async set<T>(key: string, value: T, schema: v.GenericSchema<any, T>): Promise<void> {
			const parsed = v.safeParse(schema, value);
			if (!parsed.success) {
				throw new Error(
					'[ui-state] invalid value for ' +
						key +
						': ' +
						parsed.issues.map((issue) => issue.message).join('; ')
				);
			}
			await kv.put({ key, value: parsed.output, updatedAt: now() });
		},
		async remove(key: string): Promise<void> {
			await kv.delete(key);
		}
	};
}

const deviceKV: UiStateKV = {
	async get(key) {
		return (await uiStateRows.get(key)) ?? undefined;
	},
	async put(row) {
		await uiStateRows.put(row);
	},
	async delete(key) {
		await getStore<UiStateRow>('uiState').delete(key);
	}
};

/** The on-device UI-state store used by screens. */
export const uiState: UiStateStore = createUiStateStore(deviceKV);

/** /train builder: body-map step, region + exercise picks, picker filters. */
export const TRAIN_BUILDER_KEY = 'train:builder';
export const TrainUiStateSchema = v.strictObject({
	step: v.picklist(['regions', 'picker']),
	selectedRegions: v.array(BodyRegionSchema),
	selectedExerciseIds: v.array(v.string()),
	query: v.string(),
	equipment: v.array(EquipmentSchema)
});
export type TrainUiState = v.InferOutput<typeof TrainUiStateSchema>;

/** Session page: per-set RPE/RIR toggle choices, keyed by workout. */
export function sessionEffortModesKey(workoutId: string): string {
	return 'session-effort:' + workoutId;
}
export const SessionEffortModesSchema = v.record(
	v.string(),
	v.picklist(['rpe', 'rir'])
);
export type SessionEffortModes = v.InferOutput<typeof SessionEffortModesSchema>;

/** Session page scroll position, keyed by workout. Rest-timer settings
 * (duration, sound, vibration) already persist in localStorage. */
export function sessionScrollKey(workoutId: string): string {
	return 'session-scroll:' + workoutId;
}
export const SessionScrollSchema = v.pipe(
	v.number(),
	v.finite(),
	v.minValue(0),
	v.maxValue(1_000_000)
);

/** Routine builder exercise picker, keyed by routine. */
export function routinePickerKey(routineId: string): string {
	return 'routine-picker:' + routineId;
}
export const RoutinePickerUiStateSchema = v.strictObject({
	query: v.string(),
	equipment: v.union([v.literal(''), EquipmentSchema]),
	region: v.union([v.literal(''), BodyRegionSchema]),
	openDayId: v.union([v.string(), v.null()])
});
export type RoutinePickerUiState = v.InferOutput<typeof RoutinePickerUiStateSchema>;

/** Progress + recap chart selections (derived data re-computes from
 * these picks; a stale pick falls back in the page, exactly as an
 * unpersisted pick does today). */
export const PROGRESS_ONE_REP_MAX_KEY = 'progress:one-rep-max-exercise';
export const ProgressExerciseIdSchema = v.string();
export const PROGRESS_SET_TYPE_HIDDEN_KEY = 'progress:set-type-hidden';
export const SetTypeHiddenSchema = v.array(v.string());
export const BODY_CHART_KIND_KEY = 'body-chart:kind';
export const BodyChartKindSchema = BodyRecordKindSchema;
export const RECAP_MONTH_KEY = 'recap:month';
export const RecapMonthSchema = v.pipe(v.string(), v.regex(/^\d{4}-\d{2}$/));
export const RECAP_METRIC_KEY = 'recap:metric';
export const RecapMetricSchema = v.picklist(['volume', 'workouts']);
export type RecapMetric = v.InferOutput<typeof RecapMetricSchema>;

export type { BodyRecordKind, BodyRegion, Equipment };
