import type { BodyRegion, CustomExercise, ExerciseCatalogueEntry } from '@kirifina/shared';

export interface ExerciseIdentityIndex {
	/** exerciseId -> display name. */
	nameById: Map<string, string>;
	/** exerciseId -> primary muscles. */
	musclesById: Map<string, readonly BodyRegion[]>;
}

/** Loose identity keys for id-or-name lookups: lowercase and punctuation
 * collapsed, so "Bent Over Row (Barbell)" and "bent-over row" agree. */
function identityKeys(value: string): string[] {
	const trimmed = value.trim();
	const lower = trimmed.toLowerCase();
	const compact = lower.replace(/[^a-z0-9]+/g, ' ').trim();
	return [...new Set([trimmed, lower, compact])];
}

/**
 * Index exercises by every identity a set's exerciseId may reference:
 * catalogue ids and slugs, custom-exercise ids and slugs, and the names of
 * both. Imports key their sets by the custom slug (see import/builder.ts
 * and apply.ts), so a lookup keyed by id alone renders raw slugs and loses
 * muscles. More > Data already resolves custom names by id and slug; this
 * is the same rule shared by Progress and Recap. Custom entries are
 * indexed last so they win over a catalogue entry with the same key.
 *
 * A custom exercise that claims only 'full-body' is treated as unknown for
 * muscle totals unless its name resolves to a catalogue exercise that is
 * really full-body: the import builder uses 'full-body' as the storage
 * fallback when a source file gives no muscle data (the schema requires at
 * least one region), and Progress must not present that fallback as a real
 * "Full body" training claim. Genuine catalogue full-body work still counts.
 */
export function exerciseIdentityIndex(
	catalogue: readonly ExerciseCatalogueEntry[],
	customs: readonly CustomExercise[]
): ExerciseIdentityIndex {
	const nameById = new Map<string, string>();
	const musclesById = new Map<string, readonly BodyRegion[]>();
	const catalogueMusclesByName = new Map<string, readonly BodyRegion[]>();
	for (const entry of catalogue) {
		const keys = new Set<string>([
			entry.id,
			...(entry.slug ? [entry.slug] : []),
			...identityKeys(entry.name)
		]);
		for (const key of keys) {
			nameById.set(key, entry.name);
			musclesById.set(key, entry.primaryMuscles);
		}
		for (const key of identityKeys(entry.name)) catalogueMusclesByName.set(key, entry.primaryMuscles);
	}
	for (const custom of customs) {
		const keys = new Set<string>([
			custom.id,
			...(custom.slug === null ? [] : [custom.slug])
		]);
		const catalogueMuscles = identityKeys(custom.name)
			.map((key) => catalogueMusclesByName.get(key))
			.find((muscles) => muscles !== undefined);
		const muscles: readonly BodyRegion[] =
			catalogueMuscles ??
			(custom.primaryMuscles.length === 1 && custom.primaryMuscles[0] === 'full-body'
				? []
				: custom.primaryMuscles);
		for (const key of keys) {
			nameById.set(key, custom.name);
			musclesById.set(key, muscles);
		}
	}
	return { nameById, musclesById };
}
