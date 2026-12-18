import type { BodyRegion, CustomExercise, ExerciseCatalogueEntry } from '@kirifina/shared';

export interface ExerciseIdentityIndex {
	/** exerciseId -> display name. */
	nameById: Map<string, string>;
	/** exerciseId -> primary muscles. */
	musclesById: Map<string, readonly BodyRegion[]>;
}

/**
 * Index exercises by every identity a set's exerciseId may reference:
 * catalogue ids, custom-exercise ids, and custom-exercise slugs. Imports
 * key their sets by the custom slug (see import/builder.ts and apply.ts),
 * so a lookup keyed by id alone renders raw slugs and loses muscles.
 * More > Data already resolves custom names by id and slug; this is the
 * same rule shared by Progress and Recap. Custom entries are indexed
 * last so they win over a catalogue entry with the same id.
 */
export function exerciseIdentityIndex(
	catalogue: readonly ExerciseCatalogueEntry[],
	customs: readonly CustomExercise[]
): ExerciseIdentityIndex {
	const nameById = new Map<string, string>();
	const musclesById = new Map<string, readonly BodyRegion[]>();
	for (const entry of catalogue) {
		nameById.set(entry.id, entry.name);
		musclesById.set(entry.id, entry.primaryMuscles);
	}
	for (const custom of customs) {
		const keys = custom.slug === null ? [custom.id] : [custom.id, custom.slug];
		for (const key of keys) {
			nameById.set(key, custom.name);
			musclesById.set(key, custom.primaryMuscles);
		}
	}
	return { nameById, musclesById };
}
