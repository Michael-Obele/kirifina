<script lang="ts">
	import { onMount } from 'svelte';
	import { BarChart } from 'layerchart';
	import { RECAP_METRIC_KEY, RecapMetricSchema, uiState } from '$lib/data/ui-state';
	import { convertKgToDisplay, displayUnitLabel, formatDisplayNumberCompact } from '$lib/progress/progress';
	import { monthLabel, type MonthlySeriesPoint } from '$lib/recap/recap';
	import { Button } from '$lib/components/ui/button/index.js';
	import ChartTableToggle from '$lib/components/chart-table-toggle.svelte';
	import { chartMotionProp } from '$lib/components/chart-motion.svelte';
	import type { UnitsPreference } from '@kirifina/shared';

	type MonthlyRecapChartProps = {
		points: readonly MonthlySeriesPoint[];
		units: UnitsPreference;
	};

	let { points, units }: MonthlyRecapChartProps = $props();

	const uid = $props.id();
	const titleId = uid + '-title';
	const descId = uid + '-desc';
	const tableId = uid + '-table';
	const unit = $derived(displayUnitLabel(units));

	let metric = $state<'volume' | 'workouts'>('volume');
	// Persisted chart metric (ui-state.ts), hydrated once on mount.
	let metricHydrated = $state(false);

	const rows = $derived(
		points.map((point) => ({
			month: point.month,
			label: monthLabel(point.month),
			volume: convertKgToDisplay(point.volumeKg, units),
			volumeKg: point.volumeKg,
			workouts: point.workoutCount,
			completedSetCount: point.completedSetCount
		}))
	);
	const seriesLabel = $derived(metric === 'volume' ? 'Volume (' + unit + ')' : 'Workouts');
	const summary = $derived.by(() => {
		if (rows.length === 0) return 'No months to chart yet.';
		const totalWorkouts = rows.reduce((sum, row) => sum + row.workouts, 0);
		if (metric === 'workouts') {
			let busiestByWorkouts = rows[0];
			for (const row of rows) {
				if (busiestByWorkouts === undefined || row.workouts > busiestByWorkouts.workouts)
					busiestByWorkouts = row;
			}
			return (
				'Busiest month by workouts: ' +
				(busiestByWorkouts?.label ?? '') +
				' with ' +
				(busiestByWorkouts?.workouts ?? 0) +
				' workouts. ' +
				totalWorkouts +
				' workouts across the ' +
				rows.length +
				' months shown.'
			);
		}
		let busiest = rows[0];
		for (const row of rows) {
			if (busiest === undefined || row.volume > busiest.volume) busiest = row;
		}
		return (
			'Busiest month by volume: ' +
			(busiest?.label ?? '') +
			' at ' +
			formatDisplayNumberCompact(busiest?.volume ?? 0) +
			' ' +
			unit +
			'. ' +
			totalWorkouts +
			' workouts across the ' +
			rows.length +
			' months shown.'
		);
	});

	onMount(() => {
		void (async () => {
			try {
				const saved = await uiState.get(RECAP_METRIC_KEY, RecapMetricSchema);
				if (saved !== null) metric = saved;
			} catch {
				// Storage unavailable: keep the default metric.
			} finally {
				metricHydrated = true;
			}
		})();
	});

	$effect(() => {
		const current = metric;
		if (!metricHydrated) return;
		void uiState.set(RECAP_METRIC_KEY, current, RecapMetricSchema).catch(() => undefined);
	});

	function formatMonthTick(value: unknown): string {
		const month = String(value);
		const parsed = new Date(month + '-02T00:00:00');
		if (Number.isNaN(parsed.getTime())) return month;
		return new Intl.DateTimeFormat(undefined, { month: 'short', year: '2-digit' }).format(parsed);
	}
</script>

<figure aria-labelledby={titleId} aria-describedby={descId}>
	<span id={titleId} class="sr-only">Monthly {metric} for the last 12 months</span>
	<span id={descId} class="sr-only">{summary}</span>
	<div class="flex flex-wrap gap-2" role="group" aria-label="Monthly chart metric">
		<Button
			type="button"
			variant={metric === 'volume' ? 'default' : 'outline'}
			aria-pressed={metric === 'volume'}
			onclick={() => (metric = 'volume')}
			class="min-h-11 px-4 text-base"
		>
			Volume ({unit})
		</Button>
		<Button
			type="button"
			variant={metric === 'workouts' ? 'default' : 'outline'}
			aria-pressed={metric === 'workouts'}
			onclick={() => (metric = 'workouts')}
			class="min-h-11 px-4 text-base"
		>
			Workouts
		</Button>
	</div>
	<div class="mt-3 h-72 w-full">
		<BarChart
			data={rows}
			x="month"
			y={metric}
			series={[{ key: metric, label: seriesLabel, value: metric, color: 'var(--chart-1)' }]}
			legend={false}
			bandPadding={0.35}
			padding={{ left: 56, right: 16, top: 24, bottom: 44 }}
			motion={chartMotionProp()}
			props={{
				svg: { 'aria-hidden': true },
				xAxis: {
					tickOcclusion: { priority: 'start-end', padding: 4 },
					tickLabelProps: { fontSize: 12, style: 'font-size: 12px' },
					format: formatMonthTick
				},
				yAxis: {
					label: seriesLabel,
					labelProps: { style: 'font-size: 12px' },
					tickLabelProps: { fontSize: 12, style: 'font-size: 12px' },
					format: (value: unknown) =>
						metric === 'volume'
							? formatDisplayNumberCompact(Number(value))
							: String(Math.round(Number(value)))
				},
				tooltip: {
					header: { format: (value: unknown) => monthLabel(String(value)) },
					item: {
						format: (value: unknown) =>
							metric === 'volume'
								? formatDisplayNumberCompact(Number(value)) + ' ' + unit
								: String(Math.round(Number(value)))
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
			Monthly data table
		</summary>
		<p class="text-sm leading-snug text-muted-foreground sm:hidden">
			Scroll sideways for all columns.
		</p>
		<div class="table-scroll">
			<table class="w-full border-collapse text-left text-sm leading-snug">
				<caption class="sr-only">
					Workouts, completed sets and volume by month for the charted months, in {unit}.
				</caption>
				<thead>
					<tr>
						<th scope="col" class="py-2 pr-3 font-semibold">Month</th>
						<th scope="col" class="px-3 py-2 font-semibold">Workouts</th>
						<th scope="col" class="px-3 py-2 font-semibold">Completed sets</th>
						<th scope="col" class="py-2 pl-3 text-right font-semibold">Volume ({unit})</th>
					</tr>
				</thead>
				<tbody>
					{#each rows as row (row.month)}
						<tr class="border-t border-border">
							<th scope="row" class="py-2 pr-3 font-medium">{row.label}</th>
							<td class="px-3 py-2 tabular-nums">{row.workouts}</td>
							<td class="px-3 py-2 tabular-nums">{row.completedSetCount}</td>
							<td class="py-2 pl-3 text-right tabular-nums">
								{formatDisplayNumberCompact(row.volume)} {unit}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</details>
</figure>
