<script lang="ts">
	import type { UnitsPreference } from '@kirifina/shared';
	import { LineChart } from 'layerchart';
	import {
		convertKgToDisplay,
		displayUnitLabel,
		formatDisplayNumber,
		formatDisplayWeight,
		type OneRepMaxPoint
	} from '$lib/progress/progress';
	import { SvelteSet } from 'svelte/reactivity';
	import { Button } from '$lib/components/ui/button/index.js';
	import { chartMotionProp } from '$lib/components/chart-motion.svelte';

	type OneRepMaxChartProps = {
		points: readonly OneRepMaxPoint[];
		exerciseName: string;
		units: UnitsPreference;
	};

	let { points, exerciseName, units }: OneRepMaxChartProps = $props();

	const uid = $props.id();
	const titleId = uid + '-title';
	const descId = uid + '-desc';
	const unit = $derived(displayUnitLabel(units));
	const rows = $derived(
		points.map((point) => ({
			dateObj: new Date(point.date + 'T00:00:00'),
			date: point.date,
			epley: convertKgToDisplay(point.epleyKg, units),
			brzycki: point.brzyckiKg !== null ? convertKgToDisplay(point.brzyckiKg, units) : null,
			loadKg: point.loadKg,
			reps: point.reps
		}))
	);
	const SERIES = [
		{ key: 'epley', label: 'Epley', line: 'solid', color: 'var(--chart-1)' },
		{ key: 'brzycki', label: 'Brzycki', line: 'dashed', color: 'var(--chart-2)' }
	] as const;
	const hiddenKeys = new SvelteSet<string>();
	const visibleSeries = $derived(SERIES.filter((series) => !hiddenKeys.has(series.key)));
	function toggleSeries(key: string): void {
		if (hiddenKeys.has(key)) hiddenKeys.delete(key);
		else hiddenKeys.add(key);
	}
	const yDomain = $derived.by((): [number, number] | undefined => {
		const values: number[] = [];
		for (const row of rows) {
			if (!hiddenKeys.has('epley')) values.push(row.epley);
			if (row.brzycki !== null && !hiddenKeys.has('brzycki')) values.push(row.brzycki);
		}
		if (values.length === 0) return undefined;
		const dataMin = Math.min(...values);
		const dataMax = Math.max(...values);
		const range = Math.max(dataMax - dataMin, dataMax * 0.1, 5);
		return [Math.max(0, dataMin - range * 0.2), dataMax + range * 0.2];
	});
	const summary = $derived.by(() => {
		let bestPoint = points[0];
		for (const point of points) {
			if (bestPoint === undefined || point.epleyKg > bestPoint.epleyKg) bestPoint = point;
		}
		if (bestPoint === undefined) {
			return 'No estimated one-rep max data for ' + exerciseName + '.';
		}
		return (
			'For ' +
			exerciseName +
			', the best Epley estimate is ' +
			formatDisplayWeight(bestPoint.epleyKg, units) +
			' ' +
			unit +
			' on ' +
			formatDateShort(bestPoint.date) +
			'. Points are the best set of each training day. Epley is the solid line, Brzycki the dashed line.' +
			(hiddenKeys.size === 0
				? ''
				: ' Hidden: ' +
					SERIES.filter((series) => hiddenKeys.has(series.key))
						.map((series) => series.label)
						.join(', ') +
					'.')
		);
	});

	function formatDateShort(isoDate: string): string {
		const parsed = new Date(isoDate + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return isoDate;
		return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(parsed);
	}
</script>

<figure aria-labelledby={titleId} aria-describedby={descId}>
	<span id={titleId} class="sr-only">
		Estimated one-rep max for {exerciseName}, in {unit}
	</span>
	<span id={descId} class="sr-only">{summary}</span>
	<div class="mb-2 flex flex-wrap justify-center gap-2" role="group" aria-label="1RM estimates shown in the chart">
		{#each SERIES as series (series.key)}
			{@const shown = !hiddenKeys.has(series.key)}
			<Button
				type="button"
				variant={shown ? 'default' : 'outline'}
				aria-pressed={shown}
				onclick={() => toggleSeries(series.key)}
				class="min-h-11 gap-2 px-3 text-base"
			>
				<span
					aria-hidden="true"
					class="inline-block size-3.5 shrink-0 rounded-sm border border-current"
					style="background-color: {shown ? series.color : 'transparent'};"
				></span>
				<span class={shown ? '' : 'line-through'}>{series.label} ({series.line} line)</span>
				<span class="sr-only">({shown ? 'shown' : 'hidden'})</span>
			</Button>
		{/each}
	</div>
	{#if visibleSeries.length === 0}
		<p class="text-base leading-relaxed text-muted-foreground">
			Both lines are hidden. Show one in the legend above to see the chart.
		</p>
	{:else}
	<div class="h-80 w-full">
		<LineChart
			data={rows}
			x={(row) => row.dateObj}
			series={visibleSeries.map((series) => ({
				key: series.key,
				label: series.label + ' (' + series.line + ' line)',
				value: series.key,
				color: series.color,
				props:
					series.key === 'brzycki'
						? { strokeWidth: 2.5, 'stroke-dasharray': '7 4' }
						: { strokeWidth: 2.5 }
			}))}
			legend={false}
			points={true}
			{yDomain}
			padding={{ left: 56, right: 16, top: 24, bottom: 88 }}
			motion={chartMotionProp()}
			props={{
				svg: { 'aria-hidden': true },
				points: { r: 4 },
				xAxis: {
					tickOcclusion: { priority: 'start-end', padding: 4 },
					tickLabelProps: { fontSize: 12, style: 'font-size: 12px' },
					format: (value: unknown) =>
						value instanceof Date
							? new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(value)
							: String(value)
				},
				yAxis: {
					label: 'Estimated 1RM (' + unit + ')',
					labelProps: { style: 'font-size: 12px' },
					tickLabelProps: { fontSize: 12, style: 'font-size: 12px' },
					format: (value: unknown) => formatDisplayNumber(Number(value))
				},
				tooltip: {
					hideTotal: true,
					header: {
						format: (value: unknown) =>
							value instanceof Date
								? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(value)
								: String(value)
					},
					item: {
						format: (value: unknown) => formatDisplayNumber(Number(value)) + ' ' + unit
					}
				}
			}}
		/>
	</div>
	{/if}
</figure>
