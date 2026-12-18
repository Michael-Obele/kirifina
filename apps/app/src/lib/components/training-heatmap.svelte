<script lang="ts">
	// LayerChart Calendar was evaluated for this heatmap (M9) and rejected
	// on evidence from its 2.16.0 source: Calendar lays days out Sunday-first
	// (date.getDay() rows) while every Kirifina week runs Monday to Sunday,
	// and its default cells are colour-only fills with pointer-only tooltips,
	// no per-cell title and no pattern overlays. Reaching this heatmap's
	// level patterns and per-day titles through Calendar's children snippet
	// would mean hand-drawing the same rects again, so the accessible
	// hand-built grid (with its daily and monthly tables) stays.

	import type { UnitsPreference } from '@kirifina/shared';
	import ChartTableToggle from '$lib/components/chart-table-toggle.svelte';
	import {
		diffDays,
		formatDisplayWeight,
		mondayOfWeek,
		type HeatmapDay
	} from '$lib/progress/progress';

	type TrainingHeatmapProps = {
		days: readonly HeatmapDay[];
		units: UnitsPreference;
	};

	let { days, units }: TrainingHeatmapProps = $props();

	const rowCount = 7;
	// Labels stay at 12px or more at every width; the cells take the space
	// that is left, so the whole year fits a 312px phone column instead of
	// scrolling inside it.
	const labelSize = 12;
	// Room for the weekday labels (left) and month labels (top).
	const leftGutter = 36;
	const topGutter = 20;
	const minCell = 3;
	const maxCell = 14;
	let containerWidth = $state(0);
	const weekdayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
	const weekdayLabels = weekdayNames
		.map((label, row) => ({ label, row }))
		.filter((entry) => entry.row % 2 === 0);

	const weeks = $derived.by(() => {
		if (days.length === 0) return [];
		const leading = diffDays(mondayOfWeek(days[0].date), days[0].date);
		const cells: (HeatmapDay | null)[] = [
			...Array.from({ length: leading }, () => null),
			...days
		];
		while (cells.length % rowCount !== 0) cells.push(null);
		const columns: (HeatmapDay | null)[][] = [];
		for (let start = 0; start < cells.length; start += rowCount) {
			columns.push(cells.slice(start, start + rowCount));
		}
		return columns;
	});

	const layoutWidth = $derived(containerWidth > 0 ? containerWidth : 660);
	const step = $derived(
		Math.max(
			minCell + 1,
			Math.min(
				maxCell + 2,
				Math.floor((layoutWidth - leftGutter) / Math.max(1, weeks.length))
			)
		)
	);
	const gap = $derived(step >= 8 ? 2 : 1);
	const cell = $derived(step - gap);
	const chartWidth = $derived(Math.max(1, weeks.length * step - gap));
	const width = $derived(leftGutter + chartWidth);
	const height = $derived(topGutter + rowCount * step - gap);

	const monthLabels = $derived.by(() => {
		const labels: { x: number; label: string }[] = [];
		let lastMonth = '';
		weeks.forEach((week, column) => {
			const first = week.find((day): day is HeatmapDay => day !== null);
			if (first === undefined) return;
			const month = first.date.slice(0, 7);
			if (month === lastMonth) return;
			lastMonth = month;
			const x = leftGutter + column * step;
			const previous = labels[labels.length - 1];
			// Skip a month label that would crowd the one before it; the
			// next month still gets its own label.
			if (previous !== undefined && x - previous.x < 32) return;
			labels.push({ x, label: formatMonthShort(first.date) });
		});
		return labels;
	});

	const trainingDayCount = $derived(days.filter((day) => day.completedSetCount > 0).length);
	const workoutCount = $derived(days.reduce((sum, day) => sum + day.workoutCount, 0));
	const summary = $derived(
		'Training heatmap for the last 12 months: ' +
			trainingDayCount +
			(trainingDayCount === 1 ? ' training day' : ' training days') +
			' and ' +
			workoutCount +
			(workoutCount === 1 ? ' workout' : ' workouts') +
			'. Training days can be focused for their values. The daily table below the chart lists every day, including rest days, so every day is reachable with a keyboard there.'
	);

	function formatDateLong(isoDate: string): string {
		const parsed = new Date(isoDate + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return isoDate;
		return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(parsed);
	}

	function formatMonthShort(isoDate: string): string {
		const parsed = new Date(isoDate + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return isoDate.slice(0, 7);
		return new Intl.DateTimeFormat(undefined, { month: 'short' }).format(parsed);
	}

	function cellTitle(day: HeatmapDay): string {
		const sets =
			day.completedSetCount + (day.completedSetCount === 1 ? ' completed set' : ' completed sets');
		const workouts = day.workoutCount + (day.workoutCount === 1 ? ' workout' : ' workouts');
		return (
			formatDateLong(day.date) +
			': ' +
			sets +
			' in ' +
			workouts +
			', volume ' +
			formatDisplayWeight(day.volumeKg, units) +
			' ' +
			(units === 'imperial' ? 'lb' : 'kg')
		);
	}
</script>

<div class="overflow-x-auto" bind:clientWidth={containerWidth}>
	<svg
		width={width}
		height={height}
		viewBox="0 0 {width} {height}"
		class="block h-auto max-w-full"
		role="group"
		aria-labelledby="training-heatmap-title training-heatmap-desc"
	>
		<title id="training-heatmap-title">Training heatmap, last 12 months</title>
		<desc id="training-heatmap-desc">{summary}</desc>
		<defs>
			<pattern
				id="heatmap-level-pattern"
				width="4"
				height="4"
				patternUnits="userSpaceOnUse"
				patternTransform="rotate(45)"
			>
				<rect width="4" height="4" fill="transparent" />
				<line x1="0" y1="0" x2="0" y2="4" stroke="var(--background)" stroke-width="1.4" opacity="0.55" />
			</pattern>
			<pattern
				id="heatmap-level2-pattern"
				width="4"
				height="4"
				patternUnits="userSpaceOnUse"
			>
				<rect width="4" height="4" fill="transparent" />
				<line x1="0" y1="2" x2="4" y2="2" stroke="var(--background)" stroke-width="1.4" opacity="0.55" />
			</pattern>
		</defs>
		{#each monthLabels as label (label.x)}
			<text x={label.x} y={labelSize} font-size={labelSize} fill="var(--muted-foreground)"
				>{label.label}</text
			>
		{/each}
		{#each weekdayLabels as entry (entry.row)}
			<text
				x={leftGutter - 6}
				y={topGutter + entry.row * step + cell / 2}
				text-anchor="end"
				dominant-baseline="middle"
				font-size={labelSize}
				fill="var(--muted-foreground)">{entry.label}</text>
		{/each}
		{#each weeks as week, column (column)}
			{#each week as day, row (row)}
				{#if day !== null}
					{@const focusable = day.completedSetCount > 0}
					<!-- svelte-ignore a11y_no_noninteractive_tabindex (a focusable img is a reading stop, not an action: its aria-label carries the day's values, and the daily table below carries the same data) -->
					<rect
						x={leftGutter + column * step}
						y={topGutter + row * step}
						width={cell}
						height={cell}
						rx={Math.min(2, cell / 4)}
						style="fill: {day.level === 0 ? 'var(--muted)' : 'var(--accent-text)'};"
						stroke={day.level >= 4 ? 'var(--foreground)' : 'var(--border)'}
						stroke-width={day.level >= 4 ? 1.4 : 0.75}
						tabindex={focusable ? 0 : undefined}
						role={focusable ? 'img' : undefined}
						aria-label={focusable ? cellTitle(day) : undefined}
					>
						<title>{cellTitle(day)}</title>
					</rect>
					{#if day.level === 2}
						<rect
							x={leftGutter + column * step}
							y={topGutter + row * step}
							width={cell}
							height={cell}
							rx={Math.min(2, cell / 4)}
							fill="url(#heatmap-level2-pattern)"
							aria-hidden="true"
						/>
					{/if}
					{#if day.level >= 3}
						<rect
							x={leftGutter + column * step}
							y={topGutter + row * step}
							width={cell}
							height={cell}
							rx={Math.min(2, cell / 4)}
							fill="url(#heatmap-level-pattern)"
							aria-hidden="true"
						/>
					{/if}
				{/if}
			{/each}
		{/each}
	</svg>
</div>
<ul class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm leading-snug text-muted-foreground" aria-label="Heatmap legend">
	<li class="flex items-center gap-2">
		<span aria-hidden="true" class="inline-block size-3.5 rounded-sm border border-border bg-muted"></span>
		No completed sets
	</li>
	<li class="flex items-center gap-2">
		<span aria-hidden="true" class="inline-block size-3.5 rounded-sm border border-border bg-accent-text"></span>
		1 to 3 sets
	</li>
	<li class="flex items-center gap-2">
		<span aria-hidden="true" class="inline-block size-3.5 rounded-sm border border-border bg-accent-text" style="background-image: repeating-linear-gradient(0deg, transparent 0 2px, var(--background) 2px 3px);"></span>
		4 to 7 sets, lined
	</li>
	<li class="flex items-center gap-2">
		<span aria-hidden="true" class="inline-block size-3.5 rounded-sm border border-border bg-accent-text" style="background-image: repeating-linear-gradient(45deg, transparent 0 2px, var(--background) 2px 3px);"></span>
		8 to 12 sets, hatched
	</li>
	<li class="flex items-center gap-2">
		<span aria-hidden="true" class="inline-block size-3.5 rounded-sm border-2 border-foreground bg-accent-text" style="background-image: repeating-linear-gradient(45deg, transparent 0 2px, var(--background) 2px 3px);"></span>
		13 or more sets, hatched and outlined
	</li>
</ul>

<div class="mt-3">
	<ChartTableToggle tableId="training-heatmap-daily-table" label="View daily values as a table" />
</div>
<details id="training-heatmap-daily-table" class="mt-2">
	<summary class="flex min-h-11 cursor-pointer items-center rounded-lg text-base font-medium">
		Daily training values table
	</summary>
	<div class="table-scroll">
		<table class="w-full border-collapse text-left text-sm leading-snug">
			<caption class="sr-only"
				>Completed sets, workouts and volume for every day in the last 12 months, including
				rest days, in {units === 'imperial' ? 'pounds' : 'kilograms'}.</caption
			>
			<thead>
				<tr>
					<th scope="col" class="py-2 pr-3 font-semibold">Date</th>
					<th scope="col" class="px-3 py-2 font-semibold">Completed sets</th>
					<th scope="col" class="px-3 py-2 font-semibold">Workouts</th>
					<th scope="col" class="py-2 pl-3 text-right font-semibold">
						Volume ({units === 'imperial' ? 'lb' : 'kg'})
					</th>
				</tr>
			</thead>
			<tbody>
				{#each days as day (day.date)}
					<tr class="border-t border-border">
						<th scope="row" class="py-2 pr-3 font-medium">{formatDateLong(day.date)}</th>
						<td class="px-3 py-2 tabular-nums">{day.completedSetCount}</td>
						<td class="px-3 py-2 tabular-nums">{day.workoutCount}</td>
						<td class="py-2 pl-3 text-right tabular-nums"
							>{formatDisplayWeight(day.volumeKg, units)}</td
						>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
</details>

<style>
	rect:focus-visible {
		outline: 2px solid var(--ring);
		outline-offset: 2px;
	}
</style>
