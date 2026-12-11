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
	const yDomain = $derived.by((): [number, number] | undefined => {
		const values: number[] = [];
		for (const row of rows) {
			values.push(row.epley);
			if (row.brzycki !== null) values.push(row.brzycki);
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
			'. Points are the best set of each training day. Epley is the solid line, Brzycki the dashed line.'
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
	<div class="h-80 w-full">
		<LineChart
			data={rows}
			x={(row) => row.dateObj}
			series={[
				{
					key: 'epley',
					label: 'Epley (solid line)',
					value: 'epley',
					color: 'var(--chart-1)',
					props: { strokeWidth: 2.5 }
				},
				{
					key: 'brzycki',
					label: 'Brzycki (dashed line)',
					value: 'brzycki',
					color: 'var(--chart-2)',
					props: { strokeWidth: 2.5, strokeDasharray: '7 4' }
				}
			]}
			legend={true}
			points={true}
			{yDomain}
			padding={{ left: 56, right: 16, top: 24, bottom: 88 }}
			motion={chartMotionProp()}
			props={{
				svg: { 'aria-hidden': true },
				points: { r: 4 },
				xAxis: {
					tickOcclusion: { priority: 'start-end', padding: 4 },
					tickLabelProps: { fontSize: 12 },
					format: (value: unknown) =>
						value instanceof Date
							? new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(value)
							: String(value)
				},
				yAxis: {
					label: 'Estimated 1RM (' + unit + ')',
					tickLabelProps: { fontSize: 12 },
					format: (value: unknown) => formatDisplayNumber(Number(value))
				},
				legend: { classes: { root: 'w-full', items: 'flex-wrap justify-center', item: 'min-h-11 px-2' } },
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
</figure>
