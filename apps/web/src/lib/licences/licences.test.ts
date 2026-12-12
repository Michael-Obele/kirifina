import { describe, expect, test } from 'bun:test';
import {
	FEATURED_SOURCES,
	INVENTORY_COUNTS,
	LICENCE_TEXTS,
	RUNTIME_ENTRIES
} from './licence-data.generated.ts';

function featured(id: string) {
	const source = FEATURED_SOURCES.find((item) => item.id === id);
	if (!source) throw new Error('missing featured source ' + id);
	return source;
}

describe('bundled licence data', () => {
	test('art sources name Bryl Lim and Greg Priday under CC BY-SA 4.0 with the change note', () => {
		const workoutGuide = featured('workout-guide');
		expect(workoutGuide.attribution).toContain('Bryl Lim');
		expect(workoutGuide.licence).toBe('CC BY-SA 4.0');
		expect(workoutGuide.licenceUrl).toBe('https://creativecommons.org/licenses/by-sa/4.0/');
		expect(workoutGuide.changeNote).toBe('copied unchanged from upstream PNG rendition, geometry unchanged');
		expect(workoutGuide.text).toContain('Attribution-ShareAlike 4.0 International');

		const everkinetic = featured('everkinetic');
		expect(everkinetic.attribution).toContain('Greg Priday');
		expect(everkinetic.licence).toBe('CC BY-SA 4.0');
		expect(everkinetic.text).toContain('Attribution-ShareAlike 4.0 International');
	});

	test('fonts and icons carry their licence names', () => {
		expect(featured('barlow').licence).toBe('OFL-1.1');
		expect(featured('barlow-condensed').licence).toBe('OFL-1.1');
		expect(featured('lucide').licence).toBe('ISC');
		expect(featured('lucide').text).toContain('ISC License');
		for (const source of FEATURED_SOURCES) {
			expect(source.text.trim().length).toBeGreaterThan(40);
		}
	});

	test('runtime entries are complete and include LayerChart', () => {
		const layerchart = RUNTIME_ENTRIES.find((entry) => entry.name === 'layerchart');
		expect(layerchart).toBeDefined();
		expect(layerchart?.licence).toBe('MIT');
		const seen = new Set<string>();
		for (const entry of RUNTIME_ENTRIES) {
			expect(entry.licence.trim().length).toBeGreaterThan(0);
			expect(entry.textIndex).toBeGreaterThanOrEqual(0);
			expect(entry.textIndex).toBeLessThan(LICENCE_TEXTS.length);
			expect(LICENCE_TEXTS[entry.textIndex].trim().length).toBeGreaterThan(40);
			const id = entry.name + '@' + entry.version;
			expect(seen.has(id)).toBe(false);
			seen.add(id);
		}
	});

	test('counts agree with the bundled entries and the generated inventory', () => {
		expect(INVENTORY_COUNTS.unresolvedLicences).toBe(0);
		expect(INVENTORY_COUNTS.artExercises).toBe(302);
		expect(INVENTORY_COUNTS.artFiles).toBe(906);
		// Shipped-in-web packages are the runtime entries plus the asset
		// packages (fonts + icons), which have their own featured sections.
		expect(RUNTIME_ENTRIES.length).toBe(INVENTORY_COUNTS.shippedWeb - INVENTORY_COUNTS.asset);
	});
});
