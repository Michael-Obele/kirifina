import type { ExerciseCatalogueEntry } from '@kirifina/shared';

/** The Library URL for an exercise: its slug, which is stable per entry. */
export function catalogueEntryHref(entry: Pick<ExerciseCatalogueEntry, 'slug'>): string {
	return '/library/' + encodeURIComponent(entry.slug);
}

/**
 * Resolve a /library/[slug] identifier to one catalogue entry. Links use
 * the slug, but saved references and hand-typed URLs may carry the
 * catalogue id, so both are accepted. Matching ignores case and
 * surrounding whitespace; a slug match wins over an id match.
 */
export function resolveCatalogueEntry(
	catalogue: readonly ExerciseCatalogueEntry[],
	identifier: string
): ExerciseCatalogueEntry | undefined {
	const wanted = identifier.trim().toLowerCase();
	if (wanted.length === 0) return undefined;
	return (
		catalogue.find((entry) => entry.slug.toLowerCase() === wanted) ??
		catalogue.find((entry) => entry.id.toLowerCase() === wanted)
	);
}
