import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';
import { loadCatalogue } from '../catalogue/data';
import { detectImportAdapter, getImportAdapter } from './registry';
import type { ImportContext, ImportFileInput, ParseResult } from './types';

/**
 * Real-export fixture tests (M5 gate, 2026-12-10).
 *
 * These read the owner's real export files from the gitignored
 * /.fixtures/ folder at the repo root (hevy.csv, strong.csv,
 * strong-legacy.csv, lyfta.csv). The folder is never committed, so
 * public checkouts and CI do not have it: each case is registered
 * with test.skip when its file is absent and runs only where the
 * file exists. Nothing from these files is copied into the repo;
 * only aggregate counts are logged.
 *
 * Liftosaur, JEFIT, StrongLifts and FitNotes have no real file yet,
 * so they stay unverified and have no case here.
 */

const fixturesDir = join(import.meta.dir, '..', '..', '..', '..', '..', '.fixtures');

interface RealFixtureCase {
	fileName: string;
	adapterId: string;
}

const cases: RealFixtureCase[] = [
	{ fileName: 'hevy.csv', adapterId: 'hevy' },
	{ fileName: 'strong.csv', adapterId: 'strong' },
	{ fileName: 'strong-legacy.csv', adapterId: 'strong' },
	{ fileName: 'lyfta.csv', adapterId: 'lyfta' }
];

function ctx(): ImportContext {
	return {
		catalogue: loadCatalogue(),
		existingCustomExercises: [],
		weightUnitDefault: 'kg',
		today: '2026-12-10',
		nowIso: '2026-12-10T08:00:00.000Z'
	};
}

/** Group skipped rows by reason shape, with quoted cell values
 * redacted so test output never carries values from the real file. */
function skipReasonCounts(skipped: { reason: string }[]): Record<string, number> {
	const counts: Record<string, number> = {};
	for (const entry of skipped) {
		const key = entry.reason.replace(/"[^"]*"/g, '"..."');
		counts[key] = (counts[key] ?? 0) + 1;
	}
	return counts;
}

describe('real export fixtures (.fixtures, gitignored)', () => {
	for (const fixtureCase of cases) {
		const path = join(fixturesDir, fixtureCase.fileName);
		const present = existsSync(path);
		const run = present ? test : test.skip;
		run(
			fixtureCase.fileName + ' detects as ' + fixtureCase.adapterId + ' and imports workouts and sets',
			() => {
				const text = readFileSync(path, 'utf8');
				const file: ImportFileInput = { name: fixtureCase.fileName, text };

				const detected = detectImportAdapter(file);
				expect(detected?.id).toBe(fixtureCase.adapterId);
				expect(getImportAdapter(fixtureCase.adapterId)?.verifiedAgainstRealExport).toBe(true);

				let result: ParseResult | undefined;
				expect(() => {
					result = detected?.parse(file, ctx());
				}).not.toThrow();
				expect(result).toBeDefined();
				if (result === undefined) return;

				console.log(
					'[real-fixture] ' +
						fixtureCase.fileName +
						' adapter=' +
						String(detected?.id) +
						' imported=' +
						String(result.report.imported) +
						' workouts=' +
						String(result.report.workouts) +
						' sets=' +
						String(result.report.sets) +
						' customExercises=' +
						String(result.report.customExercises) +
						' skipped=' +
						String(result.report.skipped.length) +
						' skipReasons=' +
						JSON.stringify(skipReasonCounts(result.report.skipped)) +
						' notes=' +
						JSON.stringify(result.report.notes)
				);

				expect(result.report.adapterId).toBe(fixtureCase.adapterId);
				expect(result.report.verifiedAgainstRealExport).toBe(true);
				expect(result.report.workouts).toBeGreaterThanOrEqual(1);
				expect(result.report.sets).toBeGreaterThanOrEqual(1);
				expect(result.records.workouts.length).toBe(result.report.workouts);
				expect(result.records.sets.length).toBe(result.report.sets);
				expect(result.records.customExercises.length).toBe(result.report.customExercises);
				expect(result.report.imported).toBe(
					result.report.workouts + result.report.sets + result.report.customExercises
				);
				expect(result.specimens.length).toBeGreaterThanOrEqual(1);
			}
		);
	}
});
