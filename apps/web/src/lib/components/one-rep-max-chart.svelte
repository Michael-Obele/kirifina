<script lang="ts">
	import type { UnitsPreference } from '@kirifina/shared';
	import {
		convertKgToDisplay,
		diffDays,
		displayUnitLabel,
		formatDisplayNumber,
		formatDisplayWeight,
		type OneRepMaxPoint
	} from '$lib/progress/progress';

	type OneRepMaxChartProps = {
		points: readonly OneRepMaxPoint[];
		exerciseName: string;
		units: UnitsPreference;
	};

	let { points, exerciseName, units }: OneRepMaxChartProps = $props();

	const width = 360;
	const height = 272;
	const left = 44;
	const right = 10;
	const top = 18;
	const plotBottom = 224;
	const plotWidth = width - left - right;
	const plotHeight = plotBottom - top;

	const unit = $derived(displayUnitLabel(units));

	const scale = $derived.by(() => {
		const values: number[] = [];
		for (const point of points) {
			values.push(convertKgToDisplay(point.epleyKg, units));
			if (point.brzyckiKg !== null) values.push(convertKgToDisplay(point.brzyckiKg, units));
		}
		const dataMin = values.length > 0 ? Math.min(...values) : 0;
		const dataMax = values.length > 0 ? Math.max(...values) : 1;
		const range = Math.max(dataMax - dataMin, dataMax * 0.1, 5);
		const yMin = Math.max(0, dataMin - range * 0.2);
		const yMax = dataMax + range * 0.2;
		return { yMin, yMax: yMax > yMin ? yMax : yMin + 1 };
	});

	const coords = $derived.by(() => {
		const first = points[0]?.date ?? '';
		const last = points[points.length - 1]?.date ?? first;
		const rangeDays = diffDays(first, last);
		return points.map((point) => {
			const displayEpley = convertKgToDisplay(point.epleyKg, units);
			const x =
				rangeDays > 0
					? left + (diffDays(first, point.date) / rangeDays) * plotWidth
					: left + plotWidth / 2;
			const yFor = (displayValue: number) =>
				plotBottom -
				(((displayValue - scale.yMin) / (scale.yMax - scale.yMin)) * plotHeight);
			return {
				point,
				x,
				epleyY: yFor(displayEpley),
				brzyckiY:
					point.brzyckiKg !== null ? yFor(convertKgToDisplay(point.brzyckiKg, units)) : null
			};
		});
	});

	const epleyLine = $derived(coords.map((coord) => coord.x + ',' + coord.epleyY).join(' '));
	const brzyckiSegments = $derived.by(() => {
		const segments: string[] = [];
		let current: string[] = [];
		for (const coord of coords) {
			if (coord.brzyckiY === null) {
				if (current.length > 1) segments.push(current.join(' '));
				current = [];
			} else {
				current.push(coord.x + ',' + coord.brzyckiY);
			}
		}
		if (current.length > 1) segments.push(current.join(' '));
		return segments;
	});
	const ticks = $derived([
		{ value: scale.yMax, y: top },
		{ value: (scale.yMax + scale.yMin) / 2, y: plotBottom - plotHeight / 2 },
		{ value: scale.yMin, y: plotBottom }
	]);
	const bestPoint = $derived.by(() => {
		let best = coords[0];
		for (const coord of coords) {
			if (best === undefined || coord.point.epleyKg > best.point.epleyKg) best = coord;
		}
		return best;
	});
	const xLabels = $derived.by(() => {
		if (coords.length === 0) return [];
		const first = coords[0];
		const last = coords[coords.length - 1];
		// Keep the densest labels off each other: a middle label only survives
		// when it clears both end labels (about 58 units at this font size).
		const candidates =
			coords.length <= 3
				? coords
				: [first, coords[Math.floor((coords.length - 1) / 2)], last];
		return candidates.filter((coord, index) => {
			if (index === 0 || index === candidates.length - 1) return true;
			const previous = candidates[index - 1];
			const next = candidates[index + 1];
			return coord.x - previous.x >= 58 && next.x - coord.x >= 58;
		});
	});
	const summary = $derived.by(() => {
		if (bestPoint === undefined) return 'No estimated one-rep max data for ' + exerciseName + '.';
		return (
			'For ' +
			exerciseName +
			', the best Epley estimate is ' +
			formatDisplayWeight(bestPoint.point.epleyKg, units) +
			' ' +
			unit +
			' on ' +
			formatDateShort(bestPoint.point.date) +
			'. Points are the best set of each training day.'
		);
	});

	function formatDateShort(isoDate: string): string {
		const parsed = new Date(isoDate + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return isoDate;
		return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(parsed);
	}

	function xAnchor(index: number, total: number): 'start' | 'middle' | 'end' {
		if (total <= 1 || index === 0) return total <= 1 ? 'middle' : 'start';
		return index === total - 1 ? 'end' : 'middle';
	}
</script>

<svg
	viewBox="0 0 {width} {height}"
	class="block h-auto w-full"
	role="img"
	aria-labelledby="one-rep-max-chart-title one-rep-max-chart-desc"
>
	<title id="one-rep-max-chart-title">
		Estimated one-rep max for {exerciseName}, in {unit}
	</title>
	<desc id="one-rep-max-chart-desc">{summary}</desc>

	{#each ticks as tick (tick.value)}
		<line
			x1={left}
			x2={width - right}
			y1={tick.y}
			y2={tick.y}
			stroke="var(--border)"
			stroke-width="1"
			stroke-dasharray="3 3"
		/>
		<text
			x={left - 6}
			y={tick.y + 4}
			text-anchor="end"
			font-size="12"
			class="fill-muted-foreground tabular-nums">{formatDisplayNumber(tick.value)}</text
		>
	{/each}
	<line
		x1={left}
		x2={width - right}
		y1={plotBottom}
		y2={plotBottom}
		stroke="var(--foreground)"
		stroke-width="1.5"
	/>

	{#each brzyckiSegments as segment (segment)}
		<polyline
			points={segment}
			fill="none"
			stroke="var(--chart-2)"
			stroke-width="2.5"
			stroke-dasharray="7 4"
			stroke-linecap="round"
			stroke-linejoin="round"
		/>
	{/each}
	{#if coords.length > 1}
		<polyline
			points={epleyLine}
			fill="none"
			stroke="var(--chart-1)"
			stroke-width="2.5"
			stroke-linecap="round"
			stroke-linejoin="round"
		/>
	{/if}

	{#each coords as coord (coord.point.date + coord.point.setId)}
		{#if coord.brzyckiY !== null}
			<rect
				x={coord.x - 5}
				y={coord.brzyckiY - 5}
				width="10"
				height="10"
				fill="var(--background)"
				stroke="var(--chart-2)"
				stroke-width="2.5"
				aria-hidden="true"
			/>
		{/if}
		<circle cx={coord.x} cy={coord.epleyY} r="4" fill="var(--chart-1)" stroke="var(--background)" stroke-width="1.5">
			<title>
				{formatDateShort(coord.point.date)}: Epley {formatDisplayWeight(coord.point.epleyKg, units)}
				{unit}
				{#if coord.point.brzyckiKg !== null}, Brzycki {formatDisplayWeight(coord.point.brzyckiKg, units)} {unit}{/if}
				from {formatDisplayWeight(coord.point.loadKg, units)} {unit} x {coord.point.reps}
			</title>
		</circle>
	{/each}

	{#if bestPoint !== undefined}
		<text
			x={bestPoint.x < left + 80
				? bestPoint.x + 12
				: bestPoint.x > width - right - 80
					? bestPoint.x - 12
					: bestPoint.x}
			y={Math.max(bestPoint.epleyY - 14, top + 4)}
			text-anchor={bestPoint.x < left + 80 ? 'start' : bestPoint.x > width - right - 80 ? 'end' : 'middle'}
			font-size="12"
			class="fill-foreground tabular-nums"
		>
			Best {formatDisplayWeight(bestPoint.point.epleyKg, units)} {unit}
		</text>
	{/if}

	{#each xLabels as coord, index (coord.point.date)}
		<text
			x={index === 0 && xLabels.length > 1 ? left : index === xLabels.length - 1 && xLabels.length > 1 ? width - right : coord.x}
			y={plotBottom + 20}
			text-anchor={xAnchor(index, xLabels.length)}
			font-size="12"
			class="fill-muted-foreground">{formatDateShort(coord.point.date)}</text
		>
	{/each}
</svg>
