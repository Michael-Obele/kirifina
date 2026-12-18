import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * M8 regression guard: the focus indicator is the global outline, so it is
 * asserted at the source. The translucent (50%) base ring used to animate in
 * through transition-colors and measured about 2.2:1 on light for the first
 * 150ms; the ring must start at full opacity.
 */
const css = readFileSync(join(import.meta.dir, '../../routes/layout.css'), 'utf8');

describe('global focus indicator', () => {
	test('base outline uses the full-opacity ring, never the 50% tint', () => {
		expect(css).toContain('@apply border-border outline-ring;');
		expect(css).not.toContain('outline-ring/50');
	});

	test('focus-visible carries a solid 2px ring with an offset', () => {
		expect(css).toMatch(
			/:focus-visible \{\s*outline: 2px solid var\(--ring\);\s*outline-offset: 2px;\s*\}/
		);
	});

	test('native date inputs get a wrapper focus ring', () => {
		expect(css).toContain(".date-field:has(input[type='date']:focus-visible)");
	});

	test('switch and checkbox hit areas expand to 44px while the visual size stays', () => {
		expect(css).toContain("[data-slot='switch']::after");
		expect(css).toContain("[data-slot='checkbox']::after");
		expect(css).toContain('width: 2.75rem;');
		expect(css).toContain('height: 2.75rem;');
	});
});
