<script lang="ts">
	import { PieChart } from 'layerchart';
	import { regionLabel } from '$lib/catalogue/filter';
	import type { MuscleDistributionSlice } from '$lib/progress/progress';
	import { SvelteSet } from 'svelte/reactivity';
	import { Button } from '$lib/components/ui/button/index.js';
	import ChartTableToggle from '$lib/components/chart-table-toggle.svelte';
	import { chartMotionProp } from '$lib/components/chart-motion.svelte';

	type MuscleDistributionChartProps = {
		slices: readonly MuscleDistributionSlice[];
	};

	let { slices }: MuscleDistributionChartProps = $props();

	const uid = $props.id();
	const titleId = uid + '-title';
	const descId = uid + '-desc';
	const tableId = uid + '-table';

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
			label: slice.region === 'other' ? 'Unknown muscle region' : regionLabel(slice.region),
			value: slice.completedSetCount,
			share: slice.share,
			color: palette[index % palette.length]
		}))
	);
	const hiddenKeys = new SvelteSet<string>();
	const visibleRows = $derived(rows.filter((row) => !hiddenKeys.has(row.key)));
	function toggleRegion(key: string): void {
		if (hiddenKeys.has(key)) hiddenKeys.delete(key);
		else hiddenKeys.add(key);
	}
	const summary = $derived.by(() => {
		if (rows.length === 0) return 'No completed sets to chart yet.';
		// Unknown data is its own bucket, never the "most trained region":
		// an import with no muscle information must not read as real work.
		const unknown = rows.find((row) => row.key === 'other');
		const known = rows.filter((row) => row.key !== 'other');
		const top = known[0];
		const base =
			(top === undefined
				? 'No completed sets mapped to a known muscle region.'
				: 'Most trained region: ' +
					top.label +
					' with ' +
					top.value +
					' completed sets (' +
					Math.round(top.share * 100) +
					'% of region assignments).') +
			(unknown === undefined
				? ''
				: ' Unknown muscle region: ' +
					unknown.value +
					' completed sets (' +
					Math.round(unknown.share * 100) +
					'%).') +
			' ' +
			known.length +
			(known.length === 1 ? ' known region covered.' : ' known regions covered.');
		if (hiddenKeys.size === 0) return base;
		return (
			base +
			' ' +
			visibleRows.length +
			' of ' +
			rows.length +
			' regions shown; hidden: ' +
			rows
				.filter((row) => hiddenKeys.has(row.key))
				.map((row) => row.label)
				.join(', ') +
			'.'
		);
	});
</script>

<figure aria-labelledby={titleId} aria-describedby={descId}>
	<span id={titleId} class="sr-only">Completed sets per primary muscle region, all time</span>
	<span id={descId} class="sr-only">{summary}</span>
	<div class="mb-2 flex flex-wrap justify-center gap-2" role="group" aria-label="Muscle regions shown in the chart">
		{#each rows as row (row.key)}
			{@const shown = !hiddenKeys.has(row.key)}
			<Button
				type="button"
				variant={shown ? 'default' : 'outline'}
				aria-pressed={shown}
				onclick={() => toggleRegion(row.key)}
				class="min-h-11 gap-2 px-3 text-base"
			>
				<span
					aria-hidden="true"
					class="inline-block size-3.5 shrink-0 rounded-sm border border-current"
					style="background-color: {shown ? row.color : 'transparent'};"
				></span>
				<span class={shown ? '' : 'line-through'}>{row.label}</span>
				<span class="sr-only">({shown ? 'shown' : 'hidden'})</span>
			</Button>
		{/each}
	</div>
	{#if visibleRows.length === 0}
		<p class="text-base leading-relaxed text-muted-foreground">
			All regions are hidden. Show one in the legend above to see the chart.
		</p>
	{:else}
	<div class="h-80 w-full">
		<PieChart
			data={visibleRows}
			key="key"
			label="label"
			value="value"
			c="color"
			innerRadius={0.55}
			padAngle={0.02}
			cornerRadius={4}
			legend={false}
			padding={{ left: 8, right: 8, top: 16, bottom: 16 }}
			motion={chartMotionProp()}
			props={{
				svg: { 'aria-hidden': true },
				tooltip: {
					item: { format: (value: unknown) => String(Math.round(Number(value))) + ' sets' }
				}
			}}
		/>
	</div>
	{/if}
	<div class="mt-3">
		<ChartTableToggle {tableId} />
	</div>
	<details id={tableId} class="mt-4">
		<summary class="flex min-h-11 cursor-pointer items-center rounded-lg text-base font-medium">
			Muscle distribution data table
		</summary>
		<p class="text-sm leading-snug text-muted-foreground sm:hidden">
			Scroll sideways for all columns.
		</p>
		<div class="table-scroll">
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
