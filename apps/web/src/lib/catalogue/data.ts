import * as v from 'valibot';
import { ExerciseCatalogueEntrySchema, type ExerciseCatalogueEntry } from '@kirifina/shared';
// The shared package exports schemas from its root only, so the generated
// catalogue data is imported read-only by relative path. The file stays the
// single source of truth in packages/shared; nothing is copied into apps/web.
import rawCatalogue from '../../../../../packages/shared/src/catalogue.generated.json';

/** Validate the generated catalogue at the boundary with the shared schema
 * before any screen uses it (root AGENTS.md: schemas validate every
 * boundary). A bad catalogue throws with the schema issues, which callers
 * surface as an error state instead of a blank picker. */
export function parseCatalogue(raw: unknown): ExerciseCatalogueEntry[] {
	const parsed = v.safeParse(v.array(ExerciseCatalogueEntrySchema), raw);
	if (!parsed.success) {
		const issues = parsed.issues.map((issue) => issue.message).join('; ');
		throw new Error('Catalogue failed validation: ' + issues);
	}
	return parsed.output;
}

export function loadCatalogue(): ExerciseCatalogueEntry[] {
	return parseCatalogue(rawCatalogue);
}
