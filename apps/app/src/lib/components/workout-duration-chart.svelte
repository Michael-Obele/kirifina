<script lang="ts">
	import { ScatterChart } from 'layerchart';
	import { formatDurationSec } from '$lib/session/session';
	import { formatDisplayNumber, type WorkoutDurationPoint } from '$lib/progress/progress';
	import ChartTableToggle from '$lib/components/chart-table-toggle.svelte';
	import { chartMotionProp } from '$lib/components/chart-motion.svelte';

	type WorkoutDurationChartProps = {
		points: readonly WorkoutDurationPoint[];
	};

	let { points }: WorkoutDurationChartProps = $props();

	const uid = $props.id();
	const titleId = uid + '-title';
	const descId = uid + '-desc';
	const tableId = uid + '-table';

	const rows = $derived(
		points.map((point) => ({
			workoutId: point.workoutId,
			date: new Date(point.date + 'T00:00:00'),
			dateLabel: point.date,
			minutes: point.durationMinutes,
			durationSec: point.durationSec,
			durationLabel: formatDurationSec(point.durationSec),
			completedSetCount: point.completedSetCount
		}))
	);
	const summary = $derived.by(() => {
		if (rows.length === 0) return 'No workout durations to chart yet.';
		let longest = rows[0];
		for (const row of rows) {
			if (longest === undefined || row.durationSec > longest.durationSec) longest = row;
		}
		const averageMinutes = rows.reduce((sum, row) => sum + row.minutes, 0) / rows.length;
		return (
			String(rows.length) +
			(rows.length === 1 ? ' workout' : ' workouts') +
			' charted. Longest: ' +
			(longest?.durationLabel ?? '') +
			' on ' +
			(longest ? formatDateLong(longest.dateLabel) : '') +
			'. Average: ' +
			formatDisplayNumber(averageMinutes) +
			' minutes.'
		);
	});

	function formatDateLong(isoDate: string): string {
		const parsed = new Date(isoDate + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return isoDate;
		return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(parsed);
	}
</script>

<figure aria-labelledby={titleId} aria-describedby={descId}>
	<span id={titleId} class="sr-only">Workout duration in minutes over time</span>
	<span id={descId} class="sr-only">{summary}</span>
	<div class="h-72 w-full">
		<ScatterChart
			data={rows}
			x="date"
			y="minutes"
			padding={{ left: 56, right: 16, top: 24, bottom: 44 }}
			motion={chartMotionProp()}
			props={{
				svg: { 'aria-hidden': true },
				points: {
					r: 5,
					fill: 'var(--chart-1)',
					stroke: 'var(--background)',
					strokeWidth: 1.5
				},
				xAxis: {
					tickOcclusion: { priority: 'start-end', padding: 4 },
					tickLabelProps: { fontSize: 12, style: 'font-size: 12px' },
					format: (value: unknown) =>
						value instanceof Date
							? new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(value)
							: String(value)
				},
				yAxis: {
					label: 'Duration (minutes)',
					labelProps: { style: 'font-size: 12px' },
					tickLabelProps: { fontSize: 12, style: 'font-size: 12px' },
					format: (value: unknown) => formatDisplayNumber(Number(value))
				},
				tooltip: {
					item: {
						format: (value: unknown) =>
							value instanceof Date
								? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(value)
								: formatDisplayNumber(Number(value))
					}
				}
			}}
		/>
	</div>
	<div class="mt-3">
		<ChartTableToggle {tableId} />
	</div>
	<details id={tableId} class="mt-4">
		<summary class="flex min-h-11 cursor-pointer items-center rounded-lg text-base font-medium">
			Workout duration data table
		</summary>
		<p class="text-sm leading-snug text-muted-foreground sm:hidden">
			Scroll sideways for all columns.
		</p>
		<div class="table-scroll">
			<table class="w-full border-collapse text-left text-sm leading-snug">
				<caption class="sr-only">
					Elapsed time from workout creation to finishing, per countable workout, oldest first.
				</caption>
				<thead>
					<tr>
						<th scope="col" class="py-2 pr-3 font-semibold">Date</th>
						<th scope="col" class="px-3 py-2 font-semibold">Duration</th>
						<th scope="col" class="py-2 pl-3 text-right font-semibold">Completed sets</th>
					</tr>
				</thead>
				<tbody>
					{#each rows as row (row.workoutId)}
						<tr class="border-t border-border">
							<th scope="row" class="py-2 pr-3 font-medium">{formatDateLong(row.dateLabel)}</th>
							<td class="px-3 py-2 tabular-nums">{row.durationLabel}</td>
							<td class="py-2 pl-3 text-right tabular-nums">{row.completedSetCount}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</details>
</figure>
