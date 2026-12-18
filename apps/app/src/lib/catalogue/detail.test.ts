import { describe, expect, test } from 'bun:test';
import type { ExerciseCatalogueEntry } from '@kirifina/shared';
import { catalogueEntryHref, resolveCatalogueEntry } from './detail.ts';

function catalogueEntry(overrides: Partial<ExerciseCatalogueEntry> = {}): ExerciseCatalogueEntry {
	return {
		id: 'exercise-bench-press',
		slug: 'bench-press',
		name: 'Bench Press',
		aliases: [],
		primaryMuscles: ['chest'],
		secondaryMuscles: ['triceps'],
		equipment: 'barbell',
		artId: 'bench-press',
		frames: 3,
		instructions: [],
		tips: [],
		...overrides
	};
}

describe('resolveCatalogueEntry', () => {
	test('resolves a Library link by slug', () => {
		const entry = catalogueEntry();
		expect(resolveCatalogueEntry([entry], 'bench-press')).toBe(entry);
	});

	test('resolves a saved reference by catalogue id', () => {
		const entry = catalogueEntry();
		expect(resolveCatalogueEntry([entry], 'exercise-bench-press')).toBe(entry);
	});

	test('ignores case and surrounding whitespace', () => {
		const entry = catalogueEntry();
		expect(resolveCatalogueEntry([entry], '  Bench-Press ')).toBe(entry);
		expect(resolveCatalogueEntry([entry], 'EXERCISE-BENCH-PRESS')).toBe(entry);
	});

	test('a slug match wins when another entry uses the value as its id', () => {
		const byId = catalogueEntry({ id: 'shared-key', slug: 'squat', name: 'Squat' });
		const bySlug = catalogueEntry({ id: 'exercise-row', slug: 'shared-key', name: 'Row' });
		expect(resolveCatalogueEntry([byId, bySlug], 'shared-key')).toBe(bySlug);
	});

	test('unknown identifiers resolve to undefined (the not-found path)', () => {
		expect(resolveCatalogueEntry([catalogueEntry()], 'not-an-exercise')).toBeUndefined();
	});

	test('empty or whitespace identifiers resolve to undefined', () => {
		expect(resolveCatalogueEntry([catalogueEntry()], '')).toBeUndefined();
		expect(resolveCatalogueEntry([catalogueEntry()], '   ')).toBeUndefined();
	});

	test('an empty catalogue resolves to undefined', () => {
		expect(resolveCatalogueEntry([], 'bench-press')).toBeUndefined();
	});
});

describe('catalogueEntryHref', () => {
	test('links to the entry slug', () => {
		expect(catalogueEntryHref(catalogueEntry())).toBe('/library/bench-press');
	});
});
