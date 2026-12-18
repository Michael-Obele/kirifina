import { describe, expect, test } from 'bun:test';
import { BodyRegions } from '@kirifina/shared';
import {
	BACK_REGION_POLYGONS,
	BODY_REGION_RENDER_ORDER,
	BODY_REGION_TAB_ORDER,
	FRONT_REGION_POLYGONS,
	FULL_BODY_CHIP,
	FULL_BODY_OUTLINE,
	HIT_DISTANCE_UNITS,
	bodyMapRegionAtPoint,
	bodyRegionAtPoint,
	isInFullBodyChip,
	isNearFullBodyOutline
} from './body-map-data';

function polygonExtent(points: string): [number, number] {
	const nums = points.trim().split(/\s+/).map(Number);
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (let i = 0; i + 1 < nums.length; i += 2) {
		minX = Math.min(minX, nums[i]);
		maxX = Math.max(maxX, nums[i]);
		minY = Math.min(minY, nums[i + 1]);
		maxY = Math.max(maxY, nums[i + 1]);
	}
	return [maxX - minX, maxY - minY];
}

describe('bodyRegionAtPoint', () => {
	test('tap inside a visible polygon toggles that region, front and back', () => {
		const cases: Array<[number, number, string]> = [
			[60, 50, 'chest'],
			[54, 80, 'core'],
			[22, 60, 'biceps'],
			[73, 63, 'triceps'],
			[25, 42, 'shoulders'],
			[35, 120, 'quadriceps'],
			[8, 85, 'forearms'],
			[162, 42, 'back'],
			[132, 63, 'triceps'],
			[150, 112, 'glutes'],
			[144, 140, 'hamstrings'],
			[140, 180, 'calves']
		];
		for (const [x, y, region] of cases) {
			expect(bodyRegionAtPoint(x, y)).toBe(region);
		}
	});

	test('a tap in empty space belongs to the nearest polygon', () => {
		// Above the front chest, outside every polygon, closest to chest.
		expect(bodyRegionAtPoint(55, 34)).toBe('chest');
	});

	test('the gap between the figures belongs to no region', () => {
		expect(bodyRegionAtPoint(108, 60)).toBeNull();
	});

	test('every polygon hit area is at least 44px at a 320px viewport', () => {
		// At 320px the map is clamped to 100vw - 1rem = 304px (page and
		// card padding plus the 4rem oversize would exceed the viewport),
		// over a 224-unit viewBox.
		const pxPerUnit = 304 / 224;
		for (const region of BODY_REGION_RENDER_ORDER) {
			const polygons = [
				...(FRONT_REGION_POLYGONS[region] ?? []),
				...(BACK_REGION_POLYGONS[region] ?? [])
			];
			for (const points of polygons) {
				const [width, height] = polygonExtent(points);
				expect((width + HIT_DISTANCE_UNITS * 2) * pxPerUnit).toBeGreaterThanOrEqual(44);
				expect((height + HIT_DISTANCE_UNITS * 2) * pxPerUnit).toBeGreaterThanOrEqual(44);
			}
		}
	});

	test('the full-body chip is at least 44px at 320px and clear of regions', () => {
		const pxPerUnit = 304 / 224;
		const width = FULL_BODY_CHIP.maxX - FULL_BODY_CHIP.minX;
		const height = FULL_BODY_CHIP.maxY - FULL_BODY_CHIP.minY;
		expect(width * pxPerUnit).toBeGreaterThanOrEqual(44);
		expect(height * pxPerUnit).toBeGreaterThanOrEqual(44);
		expect(isInFullBodyChip(111, 8)).toBe(true);
		expect(bodyRegionAtPoint(111, 8)).toBeNull();
	});
});

describe('bodyMapRegionAtPoint', () => {
	test('the visible chip and dashed ring are the only Full body hit areas', () => {
		expect(bodyMapRegionAtPoint(111, 8)).toBe('full-body');
		// Bottom edge of the ring, far from every muscle polygon.
		expect(isNearFullBodyOutline(111, FULL_BODY_OUTLINE.maxY)).toBe(true);
		expect(bodyMapRegionAtPoint(111, FULL_BODY_OUTLINE.maxY)).toBe('full-body');
	});

	test('empty figure margins do nothing', () => {
		// Between the figures, well inside the ring: neither a muscle nor
		// the Full body outline.
		expect(bodyMapRegionAtPoint(108, 60)).toBeNull();
		expect(bodyMapRegionAtPoint(108, 140)).toBeNull();
		expect(isNearFullBodyOutline(108, 60)).toBe(false);
	});

	test('a visible muscle still wins over the ring', () => {
		expect(bodyMapRegionAtPoint(60, 50)).toBe('chest');
	});
});

describe('BODY_REGION_TAB_ORDER', () => {
	test('covers every region exactly once', () => {
		expect(new Set(BODY_REGION_TAB_ORDER).size).toBe(BODY_REGION_TAB_ORDER.length);
		expect([...BODY_REGION_TAB_ORDER].sort()).toEqual([...BodyRegions].sort());
	});

	test('front-view regions come before back-view ones', () => {
		const index = (region: string) => BODY_REGION_TAB_ORDER.indexOf(region as never);
		expect(index('full-body')).toBe(0);
		expect(index('chest')).toBeLessThan(index('back'));
		expect(index('quadriceps')).toBeLessThan(index('triceps'));
	});

	test('keeps the render order separate so painting stays correct', () => {
		expect(BODY_REGION_TAB_ORDER).not.toEqual(BODY_REGION_RENDER_ORDER);
	});
});
