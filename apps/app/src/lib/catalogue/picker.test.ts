import { describe, expect, test } from 'bun:test';
import type { ExerciseCatalogueEntry } from '@kirifina/shared';
import {
	PICKER_RESULT_CAP,
	capPickerResults,
	recentlyTrainedExerciseIds,
	recentlyTrainedExercises
} from './picker.ts';

function entry(id: string): ExerciseCatalogueEntry {
	return {
		id,
		slug: id,
		name: id,
		aliases: [],
		primaryMuscles: ['chest'],
		secondaryMuscles: [],
		equipment: 'bodyweight',
		artId: id,
		frames: 2,
		instructions: [],
		tips: []
	};
}

describe('capPickerResults', () => {
	test('under the cap everything is visible and uncapped', () => {
		const result = capPickerResults([entry('a'), entry('b')]);
		expect(result.visible.map((e) => e.id)).toEqual(['a', 'b']);
		expect(result.total).toBe(2);
		expect(result.capped).toBe(false);
	});

	test('over the cap the visible list stops at 60 and the total stays true', () => {
		const many = Array.from({ length: 302 }, (_, i) => entry('ex-' + i));
		const result = capPickerResults(many);
		expect(PICKER_RESULT_CAP).toBe(60);
		expect(result.visible).toHaveLength(60);
		expect(result.visible[59].id).toBe('ex-59');
		expect(result.total).toBe(302);
		expect(result.cap).toBe(60);
		expect(result.capped).toBe(true);
	});

	test('exactly at the cap is not capped', () => {
		const many = Array.from({ length: 60 }, (_, i) => entry('ex-' + i));
		expect(capPickerResults(many).capped).toBe(false);
	});
});

describe('recentlyTrainedExerciseIds', () => {
	const history = [
		{ exerciseId: 'squat', workoutDate: '2026-12-08', createdAt: '2026-12-08T10:00:00.000Z' },
		{ exerciseId: 'bench', workoutDate: '2026-12-10', createdAt: '2026-12-10T09:00:00.000Z' },
		{ exerciseId: 'bench', workoutDate: '2026-12-10', createdAt: '2026-12-10T09:05:00.000Z' },
		{ exerciseId: 'row', workoutDate: '2026-12-10', createdAt: '2026-12-10T09:10:00.000Z' },
		{ exerciseId: 'curl', workoutDate: '2026-12-01', createdAt: '2026-12-01T09:00:00.000Z' }
	];

	test('orders newest first and de-duplicates', () => {
		expect(recentlyTrainedExerciseIds(history)).toEqual(['row', 'bench', 'squat', 'curl']);
	});

	test('respects the limit and does not mutate the input', () => {
		const before = history.map((set) => set.exerciseId);
		expect(recentlyTrainedExerciseIds(history, 2)).toEqual(['row', 'bench']);
		expect(history.map((set) => set.exerciseId)).toEqual(before);
	});

	test('empty history yields nothing', () => {
		expect(recentlyTrainedExerciseIds([])).toEqual([]);
		expect(recentlyTrainedExerciseIds(history, 0)).toEqual([]);
	});

	test('recentlyTrainedExercises skips ids missing from the catalogue', () => {
		const byId = new Map([
			['bench', entry('bench')],
			['curl', entry('curl')]
		]);
		const result = recentlyTrainedExercises(history, byId);
		expect(result.map((e) => e.id)).toEqual(['bench', 'curl']);
	});
});
