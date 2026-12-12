import type { ImportAdapter, ImportFileInput } from './types';
import { hevyAdapter } from './adapters/hevy';
import { strongAdapter } from './adapters/strong';
import { lyftaAdapter } from './adapters/lyfta';
import { liftosaurAdapter } from './adapters/liftosaur';
import { jefitAdapter } from './adapters/jefit';
import { strongliftsAdapter } from './adapters/stronglifts';
import { fitnotesAdapter } from './adapters/fitnotes';
import { opengymAdapter } from './adapters/opengym';

/**
 * Adapter registry (M5-T1). Detection order is most-specific first:
 * sectioned and paired-column shapes (JEFIT, StrongLifts, Liftosaur)
 * before the look-alike one-row-per-set CSVs, the generic openGym CSV
 * mapping last. Hevy, Strong and Lyfta are verified against real
 * export files (2026-12-10, see real-fixtures.test.ts); every other
 * adapter is unverified until a real file from its app is checked.
 * The importer labels them so, and docs/evidence/m5/importers.md
 * records which sources still need a real file.
 */
export const IMPORT_ADAPTERS: readonly ImportAdapter[] = [
	jefitAdapter,
	strongliftsAdapter,
	liftosaurAdapter,
	hevyAdapter,
	fitnotesAdapter,
	strongAdapter,
	lyftaAdapter,
	opengymAdapter
];

export function getImportAdapter(id: string): ImportAdapter | null {
	return IMPORT_ADAPTERS.find((adapter) => adapter.id === id) ?? null;
}

export function detectImportAdapter(file: ImportFileInput): ImportAdapter | null {
	for (const adapter of IMPORT_ADAPTERS) {
		try {
			if (adapter.detect(file)) return adapter;
		} catch {
			// A detector that cannot read the file simply does not match.
		}
	}
	return null;
}

export { hevyAdapter, strongAdapter, lyftaAdapter, liftosaurAdapter, jefitAdapter, strongliftsAdapter, fitnotesAdapter, opengymAdapter };