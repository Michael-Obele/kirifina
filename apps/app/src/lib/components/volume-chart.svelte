<script lang="ts">
	import type { UnitsPreference } from '@kirifina/shared';
	import { BarChart } from 'layerchart';
	import {
		convertKgToDisplay,
		displayUnitLabel,
		formatDisplayNumberCompact,
		type WeeklyVolumeBucket
	} from '$lib/progress/progress';
	import { chartMotionProp } from '$lib/components/chart-motion.svelte';

	type VolumeChartProps = {
		buckets: readonly WeeklyVolumeBucket[];
		units: UnitsPreference;
	};

	let { buckets, units }: VolumeChartProps = $props();

	const uid = $props.id();
	const titleId = uid + '-title';
	const descId = uid + '-desc';
	const unit = $derived(displayUnitLabel(units));
	const rows = $derived(
		buckets.map((bucket) => ({
			label: formatDateShort(bucket.weekStart),
			value: convertKgToDisplay(bucket.volumeKg, units),
			weekStart: bucket.weekStart,
			workoutCount: bucket.workoutCount,
			completedSetCount: bucket.completedSetCount
		}))
	);
	const summary = $derived.by(() => {
		let best = rows[0];
		for (const row of rows) {
			if (best === undefined || row.value > best.value) best = row;
		}
		if (best === undefined || best.value <= 0) return 'No volume logged in the weeks shown.';
		const total = rows.reduce((sum, row) => sum + row.value, 0);
		return (
			'Highest week: week of ' +
			formatDateShort(best.weekStart) +
			' at ' +
			formatDisplayNumberCompact(best.value) +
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

<figure aria-labelledby={titleId} aria-describedby={descId}>
	<span id={titleId} class="sr-only">Volume per week, in {unit}</span>
	<span id={descId} class="sr-only">{summary}</span>
	<div class="h-72 w-full">
		<BarChart
			data={rows}
			x="label"
			y="value"
			series={[{ key: 'volume', label: 'Volume (' + unit + ')', value: 'value', color: 'var(--chart-1)' }]}
			legend={false}
			bandPadding={0.35}
			padding={{ left: 64, right: 16, top: 24, bottom: 44 }}
			motion={chartMotionProp()}
			props={{
				svg: { 'aria-hidden': true },
				xAxis: {
					tickOcclusion: { priority: 'start-end', padding: 4 },
					tickLabelProps: { fontSize: 12, style: 'font-size: 12px' },
					format: (value: unknown) => String(value)
				},
				yAxis: {
					label: 'Volume (' + unit + ')',
					labelProps: { style: 'font-size: 12px' },
					tickLabelProps: { fontSize: 12, style: 'font-size: 12px' },
					format: (value: unknown) => formatDisplayNumberCompact(Number(value))
				},
				tooltip: {
					header: { format: (value: unknown) => 'Week of ' + String(value) },
					item: {
						format: (value: unknown) => formatDisplayNumberCompact(Number(value)) + ' ' + unit
					}
				}
			}}
		/>
	</div>
</figure>
