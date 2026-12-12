<script lang="ts">
	import { PieChart } from 'layerchart';
	import { regionLabel } from '$lib/catalogue/filter';
	import type { MuscleDistributionSlice } from '$lib/progress/progress';
	import { chartMotionProp } from '$lib/components/chart-motion.svelte';

	type MuscleDistributionChartProps = {
		slices: readonly MuscleDistributionSlice[];
	};

	let { slices }: MuscleDistributionChartProps = $props();

	const uid = $props.id();
	const titleId = uid + '-title';
	const descId = uid + '-desc';

	// Chart-4 duplicates chart-1 in the light theme, so it comes last.
	const palette = [
		'var(--chart-1)',
		'var(--chart-2)',
		'var(--chart-6)',
		'var(--chart-7)',
		'var(--chart-9)',
		'var(--chart-8)',
		'var(--chart-10)',
		'var(--chart-3)',
		'var(--chart-5)',
		'var(--chart-11)',
		'var(--chart-12)',
		'var(--chart-4)'
	];

	const rows = $derived(
		slices.map((slice, index) => ({
			key: slice.region,
			label: slice.region === 'other' ? 'Other / unknown' : regionLabel(slice.region),
			value: slice.completedSetCount,
			share: slice.share,
			color: palette[index % palette.length]
		}))
	);
	const summary = $derived.by(() => {
		const top = rows[0];
		if (top === undefined) return 'No completed sets to chart yet.';
		return (
			'Most trained region: ' +
			top.label +
			' with ' +
			top.value +
			' completed sets (' +
			Math.round(top.share * 100) +
			'% of region assignments). ' +
			rows.length +
			(rows.length === 1 ? ' region covered.' : ' regions covered.')
		);
	});
</script>

<figure aria-labelledby={titleId} aria-describedby={descId}>
	<span id={titleId} class="sr-only">Completed sets per primary muscle region, all time</span>
	<span id={descId} class="sr-only">{summary}</span>
	<div class="h-[32rem] w-full">
		<PieChart
			data={rows}
			key="key"
			label="label"
			value="value"
			c="color"
			innerRadius={0.55}
			padAngle={0.02}
			cornerRadius={4}
			legend={true}
			padding={{ left: 8, right: 8, top: 16, bottom: 200 }}
			motion={chartMotionProp()}
			props={{
				svg: { 'aria-hidden': true },
				legend: { classes: { root: 'w-full', items: 'flex-wrap justify-center', item: 'min-h-11 px-2' } },
				tooltip: {
					item: { format: (value: unknown) => String(Math.round(Number(value))) + ' sets' }
				}
			}}
		/>
	</div>
	<details class="mt-4">
		<summary class="flex min-h-11 cursor-pointer items-center rounded-lg text-base font-medium">
			Muscle distribution data table
		</summary>
		<div class="overflow-x-auto">
			<table class="w-full border-collapse text-left text-sm leading-snug">
				<caption class="sr-only">
					Completed sets and share per primary muscle region. A set with two primary muscles
					counts once for each region, so shares are of region assignments.
				</caption>
				<thead>
					<tr>
						<th scope="col" class="py-2 pr-3 font-semibold">Region</th>
						<th scope="col" class="px-3 py-2 font-semibold">Completed sets</th>
						<th scope="col" class="py-2 pl-3 text-right font-semibold">Share</th>
					</tr>
				</thead>
				<tbody>
					{#each rows as row (row.key)}
						<tr class="border-t border-border">
							<th scope="row" class="py-2 pr-3 font-medium">
								<span
									aria-hidden="true"
									class="mr-2 inline-block size-3.5 rounded-sm border border-border align-[-2px]"
									style="background-color: {row.color};"
								></span>{row.label}
							</th>
							<td class="px-3 py-2 tabular-nums">{row.value}</td>
							<td class="py-2 pl-3 text-right tabular-nums">{Math.round(row.share * 100)}%</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</details>
</figure>
