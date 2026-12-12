import { describe, expect, test } from 'bun:test';
import {
	BACK_REGION_POLYGONS,
	BODY_REGION_RENDER_ORDER,
	FRONT_REGION_POLYGONS,
	FULL_BODY_CHIP,
	HIT_DISTANCE_UNITS,
	bodyRegionAtPoint,
	isInFullBodyChip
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
		// SVG width at 320px: (320 - 32px page padding) + 5rem oversize,
		// over a 224-unit viewBox.
		const pxPerUnit = (320 - 32 + 80) / 224;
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
		const pxPerUnit = (320 - 32 + 80) / 224;
		const width = FULL_BODY_CHIP.maxX - FULL_BODY_CHIP.minX;
		const height = FULL_BODY_CHIP.maxY - FULL_BODY_CHIP.minY;
		expect(width * pxPerUnit).toBeGreaterThanOrEqual(44);
		expect(height * pxPerUnit).toBeGreaterThanOrEqual(44);
		expect(isInFullBodyChip(111, 8)).toBe(true);
		expect(bodyRegionAtPoint(111, 8)).toBeNull();
	});
});
