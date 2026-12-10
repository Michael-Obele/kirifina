<script lang="ts">
	import type { UnitsPreference } from '@kirifina/shared';
	import {
		convertKgToDisplay,
		displayUnitLabel,
		formatDisplayNumberCompact,
		type WeeklyVolumeBucket
	} from '$lib/progress/progress';

	type VolumeChartProps = {
		buckets: readonly WeeklyVolumeBucket[];
		units: UnitsPreference;
	};

	let { buckets, units }: VolumeChartProps = $props();

	// Compact viewBox keeps SVG text at or above 12px when rendered at
	// phone width; the data table in the page carries every exact figure.
	const width = 360;
	const height = 304;
	const left = 44;
	const right = 8;
	const top = 28;
	const plotBottom = 232;
	const plotWidth = width - left - right;
	const plotHeight = plotBottom - top;

	const unit = $derived(displayUnitLabel(units));
	const displayValues = $derived(
		buckets.map((bucket) => convertKgToDisplay(bucket.volumeKg, units))
	);
	const maxValue = $derived(Math.max(0, ...displayValues));
	const slotWidth = $derived(buckets.length > 0 ? plotWidth / buckets.length : plotWidth);
	const bars = $derived(
		buckets.map((bucket, index) => {
			const value = displayValues[index] ?? 0;
			const barHeight = maxValue > 0 ? (value / maxValue) * plotHeight : 0;
			const centerX = left + slotWidth * index + slotWidth / 2;
			return {
				bucket,
				value,
				height: barHeight,
				x: centerX - 8,
				centerX,
				y: plotBottom - barHeight
			};
		})
	);
	// Keyed by index in the markup: when maxValue is 0 (bodyweight-only
	// volume) every tick value is 0 and keying by value would collide.
	const ticks = $derived([
		{ value: maxValue, y: top },
		{ value: maxValue / 2, y: plotBottom - plotHeight / 2 },
		{ value: 0, y: plotBottom }
	]);
	const summary = $derived.by(() => {
		let bestIndex = -1;
		let bestValue = 0;
		displayValues.forEach((value, index) => {
			if (value > bestValue) {
				bestValue = value;
				bestIndex = index;
			}
		});
		if (bestIndex === -1) return 'No volume logged in the weeks shown.';
		const best = buckets[bestIndex];
		const total = displayValues.reduce((sum, value) => sum + value, 0);
		return (
			'Highest week: week of ' +
			formatDateShort(best.weekStart) +
			' at ' +
			formatDisplayNumberCompact(bestValue) +
			' ' +
			unit +
			'. Total volume in the weeks shown: ' +
			formatDisplayNumberCompact(total) +
			' ' +
			unit +
			'.'
		);
	});

	function formatDateShort(isoDate: string): string {
		const parsed = new Date(isoDate + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return isoDate;
		return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(parsed);
	}
</script>

<svg
	viewBox="0 0 {width} {height}"
	class="block h-auto w-full"
	role="img"
	aria-labelledby="volume-chart-title volume-chart-desc"
>
	<title id="volume-chart-title">Volume per week, in {unit}</title>
	<desc id="volume-chart-desc">{summary}</desc>
	<defs>
		<pattern
			id="volume-bar-hatch"
			width="7"
			height="7"
			patternUnits="userSpaceOnUse"
			patternTransform="rotate(45)"
		>
			<rect width="7" height="7" fill="transparent" />
			<line x1="0" y1="0" x2="0" y2="7" stroke="var(--background)" stroke-width="2" opacity="0.45" />
		</pattern>
	</defs>

	{#each ticks as tick, tickIndex (tickIndex)}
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
			class="fill-muted-foreground tabular-nums">{formatDisplayNumberCompact(tick.value)}</text
		>
	{/each}

	<line x1={left} x2={width - right} y1={plotBottom} y2={plotBottom} stroke="var(--foreground)" stroke-width="1.5" />

	{#each bars as bar (bar.bucket.weekStart)}
		{#if bar.height > 2}
			<rect x={bar.x} y={bar.y} width="16" height={bar.height} fill="var(--chart-1)">
				<title>
					Week of {formatDateShort(bar.bucket.weekStart)}: {formatDisplayNumberCompact(bar.value)}
					{unit}, {bar.bucket.workoutCount}
					{bar.bucket.workoutCount === 1 ? 'workout' : 'workouts'}, {bar.bucket.completedSetCount}
					{bar.bucket.completedSetCount === 1 ? 'completed set' : 'completed sets'}
				</title>
			</rect>
			<rect
				x={bar.x}
				y={bar.y}
				width="16"
				height={bar.height}
				fill="url(#volume-bar-hatch)"
				aria-hidden="true"
			/>
		{:else}
			<rect x={bar.x} y={plotBottom - 3} width="16" height="3" fill="var(--chart-3)">
				<title>
					Week of {formatDateShort(bar.bucket.weekStart)}: 0 {unit}
				</title>
			</rect>
		{/if}
		<text
			x={bar.centerX}
			y={bar.y - 6}
			text-anchor="middle"
			font-size="12"
			class="fill-foreground tabular-nums">{formatDisplayNumberCompact(bar.value)}</text
		>
		<text
			x={bar.centerX}
			y={plotBottom + 12}
			text-anchor="end"
			font-size="12"
			class="fill-muted-foreground"
			transform="rotate(-45 {bar.centerX} {plotBottom + 12})"
			>{formatDateShort(bar.bucket.weekStart)}</text
		>
	{/each}
</svg>
