import type { BodyRegion, Equipment, ExerciseCatalogueEntry } from '@kirifina/shared';

/** Plain-words labels for every body-map region (plan/data-catalog.md). */
export const REGION_LABELS: Record<BodyRegion, string> = {
	chest: 'Chest',
	back: 'Back',
	shoulders: 'Shoulders',
	biceps: 'Biceps',
	triceps: 'Triceps',
	forearms: 'Forearms',
	core: 'Core',
	glutes: 'Glutes',
	quadriceps: 'Quadriceps',
	hamstrings: 'Hamstrings',
	calves: 'Calves',
	'full-body': 'Full body'
};

/** Plain-words labels for every value in the shared Equipment enum. */
export const EQUIPMENT_LABELS: Record<Equipment, string> = {
	bodyweight: 'Bodyweight',
	dumbbell: 'Dumbbell',
	barbell: 'Barbell',
	kettlebell: 'Kettlebell',
	band: 'Band',
	cable: 'Cable',
	machine: 'Machine',
	'smith-machine': 'Smith machine',
	bench: 'Bench',
	other: 'Other'
};

export function regionLabel(region: BodyRegion): string {
	return REGION_LABELS[region];
}

export function equipmentLabel(equipment: Equipment): string {
	return EQUIPMENT_LABELS[equipment];
}

export interface ExerciseFilter {
	/** Regions picked on the body map. An exercise matches when a picked
	 * region appears in its primary or secondary muscles. An empty list
	 * matches nothing: the picker is only reachable after a pick. */
	regions: readonly BodyRegion[];
	/** Free text matched case-insensitively against name and aliases. */
	query?: string;
	/** Selected equipment values. Empty means every equipment value. */
	equipment?: readonly Equipment[];
}

export function exerciseMatchesRegions(
	exercise: ExerciseCatalogueEntry,
	regions: readonly BodyRegion[]
): boolean {
	if (regions.length === 0) return false;
	const picked = new Set<string>(regions);
	return (
		exercise.primaryMuscles.some((region) => picked.has(region)) ||
		exercise.secondaryMuscles.some((region) => picked.has(region))
	);
}

export function exerciseMatchesQuery(
	exercise: ExerciseCatalogueEntry,
	query: string | undefined
): boolean {
	const needle = (query ?? '').trim().toLowerCase();
	if (needle.length === 0) return true;
	if (exercise.name.toLowerCase().includes(needle)) return true;
	return exercise.aliases.some((alias) => alias.toLowerCase().includes(needle));
}

export function exerciseMatchesEquipment(
	exercise: ExerciseCatalogueEntry,
	equipment: readonly Equipment[] | undefined
): boolean {
	if (!equipment || equipment.length === 0) return true;
	return equipment.includes(exercise.equipment);
}

/** Pure picker filter: region (primary or secondary), then search text,
 * then equipment. Input order is preserved and inputs are not mutated. */
export function filterExercises<T extends ExerciseCatalogueEntry>(
	exercises: readonly T[],
	filter: ExerciseFilter
): T[] {
	return exercises.filter(
		(exercise) =>
			exerciseMatchesRegions(exercise, filter.regions) &&
			exerciseMatchesQuery(exercise, filter.query) &&
			exerciseMatchesEquipment(exercise, filter.equipment)
	);
}

/** Library-style filter: unlike filterExercises, an empty region list
 * means every exercise, because the catalogue can be browsed without a
 * muscle pick. Query and equipment behave the same. */
export function filterCatalogue<T extends ExerciseCatalogueEntry>(
	exercises: readonly T[],
	filter: ExerciseFilter
): T[] {
	return exercises.filter(
		(exercise) =>
			(filter.regions.length === 0 || exerciseMatchesRegions(exercise, filter.regions)) &&
			exerciseMatchesQuery(exercise, filter.query) &&
			exerciseMatchesEquipment(exercise, filter.equipment)
	);
}

/** Toggle one value in a selection list, preserving pick order. */
export function toggleValue<T>(selected: readonly T[], value: T): T[] {
	return selected.includes(value)
		? selected.filter((item) => item !== value)
		: [...selected, value];
}

export function toggleBodyRegion(
	selected: readonly BodyRegion[],
	region: BodyRegion
): BodyRegion[] {
	return toggleValue(selected, region);
}

export function toggleEquipment(
	selected: readonly Equipment[],
	equipment: Equipment
): Equipment[] {
	return toggleValue(selected, equipment);
}

export function toggleExerciseId(selected: readonly string[], exerciseId: string): string[] {
	return toggleValue(selected, exerciseId);
}
