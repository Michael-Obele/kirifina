<script lang="ts">
	import { onMount } from 'svelte';
	import { LineChart } from 'layerchart';
	import { BODY_CHART_KIND_KEY, BodyChartKindSchema, uiState } from '$lib/data/ui-state';
	import type { BodyRecord, BodyRecordKind, UnitsPreference } from '@kirifina/shared';
	import {
		bodyKindLabel,
		bodySeriesForKind,
		bodyTrends,
		latestDelta
	} from '$lib/body/body';
	import { displayUnitForKind, formatBodyDelta, formatBodyValue } from '$lib/body/units';
	import { formatDisplayNumber } from '$lib/progress/progress';
	import { Label } from '$lib/components/ui/label/index.js';
	import * as NativeSelect from '$lib/components/ui/native-select/index.js';
	import { chartMotionProp } from '$lib/components/chart-motion.svelte';

	type BodyChartProps = {
		records: readonly BodyRecord[];
		units: UnitsPreference;
	};

	let { records, units }: BodyChartProps = $props();

	const uid = $props.id();
	const titleId = uid + '-body-title';
	const descId = uid + '-body-desc';

	let chosenKind = $state<BodyRecordKind>('weight');
	// Persisted metric pick (ui-state.ts), hydrated once on mount. The
	// derived selectedKind still falls back when the saved kind has no data.
	let bodyKindHydrated = $state(false);
	const kindsWithData = $derived(bodyTrends(records).map((trend) => trend.kind));
	const selectedKind = $derived(
		kindsWithData.includes(chosenKind)
			? chosenKind
			: kindsWithData.includes('weight')
				? 'weight'
				: (kindsWithData[0] ?? 'weight')
	);
	const series = $derived(bodySeriesForKind(records, selectedKind, units));
	const unit = $derived(displayUnitForKind(selectedKind, units));
	const kindLabel = $derived(bodyKindLabel(selectedKind));
	const delta = $derived(latestDelta(records, selectedKind));

	const yDomain = $derived.by((): [number, number] | undefined => {
		if (series.length === 0) return undefined;
		const values = series.map((point) => point.displayValue);
		const dataMin = Math.min(...values);
		const dataMax = Math.max(...values);
		const range = Math.max(dataMax - dataMin, Math.abs(dataMax) * 0.02, 0.5);
		return [dataMin - range * 0.35, dataMax + range * 0.35];
	});
	const rows = $derived(
		series.map((point) => ({
			recordId: point.recordId,
			dateObj: new Date(point.date + 'T00:00:00'),
			date: point.date,
			value: point.displayValue,
			canonicalValue: point.canonicalValue
		}))
	);
	const summary = $derived.by(() => {
		const latest = series[series.length - 1];
		if (latest === undefined) return 'No ' + kindLabel.toLowerCase() + ' entries yet.';
		let text =
			kindLabel +
			': latest ' +
			formatBodyValue(selectedKind, latest.canonicalValue, units) +
			' on ' +
			formatDateLong(latest.date) +
			'.';
		if (delta === null) {
			text += ' Only one entry so far.';
		} else if (delta.direction === 'flat') {
			text += ' No change since ' + formatDateLong(delta.previous.date) + '.';
		} else {
			text +=
				' ' +
				(delta.direction === 'up' ? 'Up ' : 'Down ') +
				formatBodyDelta(selectedKind, delta.deltaCanonical, units) +
				' since ' +
				formatDateLong(delta.previous.date) +
				'.';
		}
		return text;
	});

	function onKindChange(event: Event): void {
		chosenKind = (event.currentTarget as HTMLSelectElement).value as BodyRecordKind;
	}

	onMount(() => {
		void (async () => {
			try {
				const saved = await uiState.get(BODY_CHART_KIND_KEY, BodyChartKindSchema);
				if (saved !== null) chosenKind = saved;
			} catch {
				// Storage unavailable: keep the default metric.
			} finally {
				bodyKindHydrated = true;
			}
		})();
	});

	$effect(() => {
		const kind = chosenKind;
		if (!bodyKindHydrated) return;
		void uiState.set(BODY_CHART_KIND_KEY, kind, BodyChartKindSchema).catch(() => undefined);
	});

	function formatDateLong(isoDate: string): string {
		const parsed = new Date(isoDate + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return isoDate;
		return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(parsed);
	}
</script>

<figure aria-labelledby={titleId} aria-describedby={descId}>
	<span id={titleId} class="sr-only">{kindLabel} over time, in {unit}</span>
	<span id={descId} class="sr-only">{summary}</span>
	{#if kindsWithData.length > 1}
		<div class="max-w-md">
			<Label for={uid + '-body-kind'} class="text-base font-medium">Metric</Label>
			<NativeSelect.Root
				id={uid + '-body-kind'}
				value={selectedKind}
				onchange={onKindChange}
				class="mt-2 min-h-11 w-full [&_select]:h-11 [&_select]:min-h-11 [&_select]:text-base"
			>
				{#each kindsWithData as kind (kind)}
					<NativeSelect.Option value={kind}>{bodyKindLabel(kind)}</NativeSelect.Option>
				{/each}
			</NativeSelect.Root>
		</div>
	{/if}
	<div class="mt-3 h-72 w-full">
		<LineChart
			data={rows}
			x={(row) => row.dateObj}
			series={[
				{
					key: 'measure',
					label: kindLabel + ' (' + unit + ')',
					value: 'value',
					color: 'var(--chart-1)',
					props: { strokeWidth: 2.5 }
				}
			]}
			legend={false}
			points={true}
			{yDomain}
			padding={{ left: 56, right: 16, top: 24, bottom: 44 }}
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
					label: kindLabel + ' (' + unit + ')',
					tickLabelProps: { fontSize: 12 },
					format: (value: unknown) => formatDisplayNumber(Number(value))
				},
				tooltip: {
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
	<details class="mt-4">
		<summary class="flex min-h-11 cursor-pointer items-center rounded-lg text-base font-medium">
			{kindLabel} data table
		</summary>
		<div class="overflow-x-auto">
			<table class="w-full border-collapse text-left text-sm leading-snug">
				<caption class="sr-only">{kindLabel} values over time, in {unit}, oldest first.</caption>
				<thead>
					<tr>
						<th scope="col" class="py-2 pr-3 font-semibold">Date</th>
						<th scope="col" class="py-2 pl-3 text-right font-semibold">{kindLabel} ({unit})</th>
					</tr>
				</thead>
				<tbody>
					{#each series as point (point.recordId)}
						<tr class="border-t border-border">
							<th scope="row" class="py-2 pr-3 font-medium">{formatDateLong(point.date)}</th>
							<td class="py-2 pl-3 text-right tabular-nums">
								{formatBodyValue(selectedKind, point.canonicalValue, units)}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</details>
</figure>
