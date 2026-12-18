<script lang="ts">
	import { BarChart } from 'layerchart';
	import { onMount } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { PROGRESS_SET_TYPE_HIDDEN_KEY, SetTypeHiddenSchema, uiState } from '$lib/data/ui-state';
	import type { SetTypeWeekBucket } from '$lib/progress/progress';
	import { Button } from '$lib/components/ui/button/index.js';
	import ChartTableToggle from '$lib/components/chart-table-toggle.svelte';
	import { chartMotionProp } from '$lib/components/chart-motion.svelte';

	type SetTypeChartProps = {
		buckets: readonly SetTypeWeekBucket[];
	};

	let { buckets }: SetTypeChartProps = $props();

	const uid = $props.id();
	const titleId = uid + '-title';
	const descId = uid + '-desc';
	const tableId = uid + '-table';

	const SERIES = [
		{ key: 'working', label: 'Working', value: 'working', color: 'var(--chart-1)' },
		{ key: 'warmup', label: 'Warmup', value: 'warmup', color: 'var(--chart-3)' },
		{ key: 'drop', label: 'Drop', value: 'drop', color: 'var(--chart-2)' },
		{ key: 'failure', label: 'Failure', value: 'failure', color: 'var(--chart-6)' },
		{ key: 'rest-pause', label: 'Rest-pause', value: 'restPause', color: 'var(--chart-7)' },
		{ key: 'cluster', label: 'Cluster', value: 'cluster', color: 'var(--chart-8)' }
	] as const;

	const hiddenKeys = new SvelteSet<string>();
	const visibleSeries = $derived(SERIES.filter((series) => !hiddenKeys.has(series.key)));

	// Persisted hidden series (ui-state.ts), hydrated once on mount.
	let setTypeUiHydrated = false;
	onMount(() => {
		void (async () => {
			try {
				const saved = await uiState.get(PROGRESS_SET_TYPE_HIDDEN_KEY, SetTypeHiddenSchema);
				if (saved !== null) {
					for (const key of saved) hiddenKeys.add(key);
				}
			} catch {
				// Storage unavailable: every series starts shown.
			} finally {
				setTypeUiHydrated = true;
			}
		})();
	});

	$effect(() => {
		const hidden = [...hiddenKeys];
		if (!setTypeUiHydrated) return;
		void uiState.set(PROGRESS_SET_TYPE_HIDDEN_KEY, hidden, SetTypeHiddenSchema).catch(() => undefined);
	});

	function toggleSeries(key: string): void {
		if (hiddenKeys.has(key)) hiddenKeys.delete(key);
		else hiddenKeys.add(key);
	}

	const rows = $derived(
		buckets.map((bucket) => ({ ...bucket, label: formatDateShort(bucket.weekStart) }))
	);
	const summary = $derived.by(() => {
		const typeLabels: Array<[string, number]> = [
			['working', buckets.reduce((sum, b) => sum + b.working, 0)],
			['warmup', buckets.reduce((sum, b) => sum + b.warmup, 0)],
			['drop', buckets.reduce((sum, b) => sum + b.drop, 0)],
			['failure', buckets.reduce((sum, b) => sum + b.failure, 0)],
			['rest-pause', buckets.reduce((sum, b) => sum + b.restPause, 0)],
			['cluster', buckets.reduce((sum, b) => sum + b.cluster, 0)]
		];
		const total = typeLabels.reduce((sum, [, count]) => sum + count, 0);
		if (total === 0) return 'No completed sets in the weeks shown.';
		const top = typeLabels.reduce((best, current) => (current[1] > best[1] ? current : best), typeLabels[0]);
		return (
			total +
			' completed sets in the weeks shown. Most common type: ' +
			(top?.[0] ?? 'working') +
			' (' +
			(top?.[1] ?? 0) +
			'). Each bar stacks the six set types for its week.'
		);
	});

	function formatDateShort(isoDate: string): string {
		const parsed = new Date(isoDate + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return isoDate;
		return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(parsed);
	}

	function formatDateLong(isoDate: string): string {
		const parsed = new Date(isoDate + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return isoDate;
		return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(parsed);
	}
</script>

<figure aria-labelledby={titleId} aria-describedby={descId}>
	<span id={titleId} class="sr-only">Completed sets by set type per week, last 12 weeks</span>
	<span id={descId} class="sr-only">{summary}</span>
	<div class="mb-2 flex flex-wrap justify-center gap-2" role="group" aria-label="Set types shown in the chart">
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
				<span class={shown ? '' : 'line-through'}>{series.label}</span>
				<span class="sr-only">({shown ? 'shown' : 'hidden'})</span>
			</Button>
		{/each}
	</div>
	<div class="h-80 w-full">
		<BarChart
			data={rows}
			x="label"
			y="working"
			seriesLayout="stack"
			series={[...visibleSeries]}
			legend={false}
			bandPadding={0.35}
			padding={{ left: 56, right: 16, top: 24, bottom: 128 }}
			motion={chartMotionProp()}
			props={{
				svg: { 'aria-hidden': true },
				xAxis: {
					tickOcclusion: { priority: 'start-end', padding: 4 },
					tickLabelProps: { fontSize: 12, style: 'font-size: 12px' },
					format: (value: unknown) => String(value)
				},
				yAxis: {
					label: 'Completed sets',
					labelProps: { style: 'font-size: 12px' },
					tickLabelProps: { fontSize: 12, style: 'font-size: 12px' },
					format: (value: unknown) => String(Math.round(Number(value)))
				},
				tooltip: {
					header: { format: (value: unknown) => 'Week of ' + String(value) },
					item: { format: (value: unknown) => String(Math.round(Number(value))) }
				}
			}}
		/>
	</div>
	<div class="mt-3">
		<ChartTableToggle {tableId} />
	</div>
	<details id={tableId} class="mt-4">
		<summary class="flex min-h-11 cursor-pointer items-center rounded-lg text-base font-medium">
			Set-type data table
		</summary>
		<p class="text-sm leading-snug text-muted-foreground sm:hidden">
			Scroll sideways for all columns.
		</p>
		<div class="table-scroll">
			<table class="w-full border-collapse text-left text-sm leading-snug">
				<caption class="sr-only">Completed sets by set type for each of the last 12 weeks.</caption>
				<thead>
					<tr>
						<th scope="col" class="py-2 pr-3 font-semibold">Week of</th>
						<th scope="col" class="px-3 py-2 font-semibold">Working</th>
						<th scope="col" class="px-3 py-2 font-semibold">Warmup</th>
						<th scope="col" class="px-3 py-2 font-semibold">Drop</th>
						<th scope="col" class="px-3 py-2 font-semibold">Failure</th>
						<th scope="col" class="px-3 py-2 font-semibold">Rest-pause</th>
						<th scope="col" class="px-3 py-2 font-semibold">Cluster</th>
						<th scope="col" class="py-2 pl-3 text-right font-semibold">Total</th>
					</tr>
				</thead>
				<tbody>
					{#each rows as row (row.weekStart)}
						<tr class="border-t border-border">
							<th scope="row" class="py-2 pr-3 font-medium">{formatDateLong(row.weekStart)}</th>
							<td class="px-3 py-2 tabular-nums">{row.working}</td>
							<td class="px-3 py-2 tabular-nums">{row.warmup}</td>
							<td class="px-3 py-2 tabular-nums">{row.drop}</td>
							<td class="px-3 py-2 tabular-nums">{row.failure}</td>
							<td class="px-3 py-2 tabular-nums">{row.restPause}</td>
							<td class="px-3 py-2 tabular-nums">{row.cluster}</td>
							<td class="py-2 pl-3 text-right tabular-nums">{row.totalCompletedSetCount}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</details>
</figure>
