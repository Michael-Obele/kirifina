<script lang="ts">
	import { onMount } from 'svelte';
	import { CalendarDays, ChartColumn, Flame, History, RotateCcw, Target, Trophy } from '@lucide/svelte';
	import type { BodyRegion, ExerciseCatalogueEntry, Profile, Workout, WorkoutSet } from '@kirifina/shared';
	import ChartTableToggle from '$lib/components/chart-table-toggle.svelte';
	import EmptyState from '$lib/components/empty-state.svelte';
	import MuscleDistributionChart from '$lib/components/muscle-distribution-chart.svelte';
	import OneRepMaxChart from '$lib/components/one-rep-max-chart.svelte';
	import SetTypeChart from '$lib/components/set-type-chart.svelte';
	import WorkoutDurationChart from '$lib/components/workout-duration-chart.svelte';
	import TrainingHeatmap from '$lib/components/training-heatmap.svelte';
	import VolumeChart from '$lib/components/volume-chart.svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import * as NativeSelect from '$lib/components/ui/native-select/index.js';
	import { Progress } from '$lib/components/ui/progress/index.js';
	import { loadCatalogue } from '$lib/catalogue/data';
	import { exerciseIdentityIndex } from '$lib/catalogue/resolve';
	import {
		customExercises as customExercisesRepo,
		profiles as profilesRepo,
		sets as setsRepo,
		workouts as workoutsRepo
	} from '#lib/data/repository.ts';
	import {
		PROGRESS_ONE_REP_MAX_KEY,
		ProgressExerciseIdSchema,
		uiState
	} from '$lib/data/ui-state';
	import {
		buildHeatmap,
		currentWeekRange,
		estimateOneRepMaxes,
		exercisesWithOneRepMaxData,
		heatmapMonthSummaries,
		localDateString,
		muscleDistribution,
		oneRepMaxSeries,
		personalRecords,
		resolveWeeklyGoal,
		setTypeWeeklySeries,
		summarizeProgress,
		weeklyGoalProgress,
		weeklyVolumeSeries,
		workoutDurations
	} from '$lib/progress/progress';
	import { displayUnitLabel, formatDisplayWeight } from '$lib/body/units';

	type ProgressStatus = 'loading' | 'ready' | 'error';

	// Refreshed at load time below and by the today-refresh effect further
	// down, so an app open across midnight does not keep stating
	// yesterday's streak, week, or heatmap.
	let today = $state(localDateString());

	let status = $state<ProgressStatus>('loading');
	let workouts = $state.raw<Workout[]>([]);
	let sets = $state.raw<WorkoutSet[]>([]);
	let profile = $state.raw<Profile | null>(null);
	let nameById = $state.raw(new Map<string, string>());
	let musclesById = $state.raw(new Map<string, readonly BodyRegion[]>());
	let catalogueError = $state<string | null>(null);
	let errorMessage = $state<string | null>(null);
	let corruptRowCount = $state(0);
	let reloadCount = $state(0);
	let chosenExerciseId = $state('');
	// Persisted 1RM chart pick (ui-state.ts), hydrated once below.
	let exerciseUiHydrated = $state(false);
	let loadGeneration = 0;

	const units = $derived(profile?.unitsPreference ?? 'metric');
	const unit = $derived(displayUnitLabel(units));
	const summary = $derived(summarizeProgress(workouts, sets, today));
	const weekRange = $derived(currentWeekRange(today));
	const goalInfo = $derived(resolveWeeklyGoal(profile?.weeklyGoal));
	const goalProgress = $derived(weeklyGoalProgress(workouts, sets, today, goalInfo.goal));
	const weeklySeries = $derived(weeklyVolumeSeries(workouts, sets, today, 12));
	const records = $derived(personalRecords(workouts, sets));
	const loadExerciseIds = $derived(exercisesWithOneRepMaxData(workouts, sets));
	const heatmapDays = $derived(buildHeatmap(workouts, sets, today));
	const muscleSlices = $derived(
		muscleDistribution(workouts, sets, (exerciseId) => musclesById.get(exerciseId) ?? [])
	);
	const setTypeSeries = $derived(setTypeWeeklySeries(workouts, sets, today, 12));
	const hasSetTypeData = $derived(setTypeSeries.some((bucket) => bucket.totalCompletedSetCount > 0));
	const durationPoints = $derived(workoutDurations(workouts, sets));
	const monthSummaries = $derived(heatmapMonthSummaries(heatmapDays));
	// The chooser owns the user pick; the effective selection falls back to
	// the most recently trained exercise with load data.
	const selectedExerciseId = $derived(
		loadExerciseIds.includes(chosenExerciseId) ? chosenExerciseId : (loadExerciseIds[0] ?? '')
	);
	const oneRepSeries = $derived(
		selectedExerciseId === '' ? [] : oneRepMaxSeries(workouts, sets, selectedExerciseId)
	);
	const bestOneRepPoint = $derived.by(() => {
		let best: (typeof oneRepSeries)[number] | undefined;
		for (const point of oneRepSeries) {
			if (best === undefined || point.epleyKg > best.epleyKg) best = point;
		}
		return best;
	});
	const isEmpty = $derived(status === 'ready' && summary.countableWorkoutCount === 0);

	function onExerciseChange(event: Event): void {
		chosenExerciseId = (event.currentTarget as HTMLSelectElement).value;
	}

	onMount(() => {
		void (async () => {
			try {
				const saved = await uiState.get(PROGRESS_ONE_REP_MAX_KEY, ProgressExerciseIdSchema);
				if (saved !== null) chosenExerciseId = saved;
			} catch {
				// Storage unavailable: fall back to the most recent exercise.
			} finally {
				exerciseUiHydrated = true;
			}
		})();
	});

	$effect(() => {
		const pick = chosenExerciseId;
		if (!exerciseUiHydrated) return;
		void uiState.set(PROGRESS_ONE_REP_MAX_KEY, pick, ProgressExerciseIdSchema).catch(() => undefined);
	});

	async function loadProgress(): Promise<void> {
		today = localDateString();
		const generation = ++loadGeneration;
		const isCurrent = () => generation === loadGeneration;
		status = 'loading';
		errorMessage = null;
		corruptRowCount = 0;
		try {
			let entries: ExerciseCatalogueEntry[] = [];
			try {
				entries = loadCatalogue();
				catalogueError = null;
			} catch (cause) {
				entries = [];
				catalogueError = cause instanceof Error ? cause.message : String(cause);
			}
			const [workoutResult, setResult, profileResult, customResult] = await Promise.all([
				workoutsRepo.list(),
				setsRepo.list(),
				profilesRepo.list(),
				customExercisesRepo.list()
			]);
			if (!isCurrent()) return;
			corruptRowCount =
				workoutResult.corrupt.length +
				setResult.corrupt.length +
				profileResult.corrupt.length +
				customResult.corrupt.length;
			workouts = workoutResult.records;
			sets = setResult.records;
			const identities = exerciseIdentityIndex(entries, customResult.records);
			nameById = identities.nameById;
			musclesById = identities.musclesById;
			const sortedProfiles = [...profileResult.records].sort((a, b) =>
				a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0
			);
			profile = sortedProfiles[0] ?? null;
			status = 'ready';
		} catch (cause) {
			if (!isCurrent()) return;
			status = 'error';
			errorMessage = cause instanceof Error ? cause.message : String(cause);
		}
	}

	$effect(() => {
		void reloadCount;
		void loadProgress();
	});

	// Keep today current while mounted: refresh on return (focus or
	// visibility) and again at local midnight, so an app left open
	// across midnight does not keep stating yesterday (or last month).
	$effect(() => {
		const refreshToday = () => {
			today = localDateString();
		};
		let midnightTimer: number | undefined;
		const scheduleMidnightRefresh = () => {
			const now = new Date();
			const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
			midnightTimer = window.setTimeout(
				() => {
					refreshToday();
					scheduleMidnightRefresh();
				},
				Math.max(1000, midnight.getTime() - now.getTime())
			);
		};
		const onVisibilityChange = () => {
			if (document.visibilityState === 'visible') refreshToday();
		};
		document.addEventListener('visibilitychange', onVisibilityChange);
		window.addEventListener('focus', refreshToday);
		scheduleMidnightRefresh();
		return () => {
			document.removeEventListener('visibilitychange', onVisibilityChange);
			window.removeEventListener('focus', refreshToday);
			if (midnightTimer !== undefined) window.clearTimeout(midnightTimer);
		};
	});

	function exerciseName(exerciseId: string): string {
		return nameById.get(exerciseId) ?? exerciseId;
	}

	function formatDateMedium(isoDate: string): string {
		const parsed = new Date(isoDate + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return isoDate;
		return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(parsed);
	}

	function formatMonth(month: string): string {
		const parsed = new Date(month + '-02T00:00:00');
		if (Number.isNaN(parsed.getTime())) return month;
		return new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(parsed);
	}

	function count(n: number): string {
		return new Intl.NumberFormat().format(n);
	}

	function weight(kg: number): string {
		return formatDisplayWeight(kg, units) + ' ' + unit;
	}

	function dayWord(n: number): string {
		return n === 1 ? 'day' : 'days';
	}
</script>

{#if isEmpty}
	<EmptyState
		eyebrow="Progress"
		title="No progress to show yet"
		description="Finish a workout with at least one completed set and progress starts here: volume, streaks, records, estimated one-rep max and your training heatmap."
		meta="Every number on this screen will trace back to a completed set in a finished workout on this device. Nothing else counts."
		actionLabel="Plan a workout in Train"
		actionHref="/train"
	/>
	<div class="mt-4 flex flex-wrap gap-3">
		<Button href="/progress/recap" variant="outline" class="min-h-11 w-full px-4 text-base sm:w-auto">
			<CalendarDays aria-hidden="true" /> Monthly recap
		</Button>
		<Button href="/history" variant="outline" class="min-h-11 w-full px-4 text-base sm:w-auto">
			<History aria-hidden="true" /> View all history
		</Button>
	</div>
{:else}
	<div class="w-full">
		<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">Progress</p>
		<h1
			class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl"
		>
			Progress
		</h1>
		<p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">
			Proof it is working, worked out from your logged sets. Only finished workouts count, and
			only the sets you completed inside them.
		</p>
		<div class="mt-4 flex flex-wrap gap-3">
			<Button href="/progress/recap" variant="outline" class="min-h-11 px-4 text-base">
				<CalendarDays aria-hidden="true" /> Monthly recap
			</Button>
			<Button href="/history" variant="outline" class="min-h-11 px-4 text-base">
				<History aria-hidden="true" /> View all history
			</Button>
		</div>

		{#if status === 'loading'}
			<div aria-busy="true" aria-label="Loading progress" class="mt-8">
				<div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-hidden="true">
					<div class="h-36 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
					<div class="h-36 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
					<div class="h-36 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
					<div class="h-36 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
				</div>
				<div class="mt-6 h-64 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" aria-hidden="true"></div>
				<p class="mt-4 text-base text-muted-foreground">Reading workouts saved on this device.</p>
			</div>
		{:else if status === 'error'}
			<Card.Root class="mt-8 w-full" role="alert">
				<Card.Header>
					<h2 class="font-heading text-2xl font-semibold uppercase tracking-wide">
						Progress could not be read
					</h2>
					<Card.Description class="text-base">
						Your saved workouts could not be read from this device. {errorMessage ?? ''}
					</Card.Description>
				</Card.Header>
				<Card.Footer>
					<Button type="button" onclick={() => (reloadCount += 1)} class="min-h-11 px-4 text-base">
						<RotateCcw aria-hidden="true" /> Try reading again
					</Button>
				</Card.Footer>
			</Card.Root>
		{:else}
			{#if corruptRowCount > 0}
				<Card.Root class="mt-8 w-full" role="alert">
					<Card.Header>
						<h2 class="font-heading text-2xl font-semibold uppercase tracking-wide">
							Some saved workouts could not be read
						</h2>
						<Card.Description class="text-base">
							{count(corruptRowCount)}
							{corruptRowCount === 1 ? 'saved record' : 'saved records'} on this device failed its check
							and is not counted here, so the numbers below may be incomplete. Those records were
							left untouched on this device, nothing was deleted. Try reading again.
						</Card.Description>
					</Card.Header>
					<Card.Footer>
						<Button
							type="button"
							onclick={() => (reloadCount += 1)}
							class="min-h-11 px-4 text-base"
						>
							<RotateCcw aria-hidden="true" /> Try reading again
						</Button>
					</Card.Footer>
				</Card.Root>
			{/if}

			{#if catalogueError !== null}
				<p role="alert" class="mt-6 text-base leading-relaxed text-destructive">
					Exercise names could not be loaded, so records below show exercise IDs instead. Your
					numbers are unaffected.
				</p>
			{/if}

			<div class="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Progress summary">
				<Card.Root>
					<Card.Header>
						<p
							class="flex min-h-11 items-center gap-2 text-sm font-semibold uppercase tracking-widest text-muted-foreground"
						>
							<CalendarDays aria-hidden="true" class="size-5 shrink-0" /> Workouts this week
						</p>
						<p class="font-heading text-5xl font-semibold leading-none tabular-nums">
							{count(summary.workoutsThisWeek)}
						</p>
						<Card.Description class="text-base">
							Week of {formatDateMedium(weekRange.start)} to {formatDateMedium(weekRange.end)}
						</Card.Description>
					</Card.Header>
				</Card.Root>

				<Card.Root>
					<Card.Header>
						<p
							class="flex min-h-11 items-center gap-2 text-sm font-semibold uppercase tracking-widest text-muted-foreground"
						>
							<Target aria-hidden="true" class="size-5 shrink-0" /> Weekly goal
						</p>
						<p class="font-heading text-5xl font-semibold leading-none tabular-nums">
							{count(goalProgress.workoutsThisWeek)} <span class="text-3xl text-muted-foreground">of {count(goalProgress.goal)}</span
							>
						</p>
						<Card.Description class="text-base">
							{goalProgress.complete
								? 'Goal reached this week.'
								: count(goalProgress.remaining) +
									(goalProgress.remaining === 1 ? ' workout' : ' workouts') +
									' to go this week.'}
							{#if goalInfo.isDefault}
								{' '}Default goal of 3, since none is set in your profile. Change it in
								<a
									href="/more"
									class="font-medium text-primary-text underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
								>
									More
								</a>.
							{/if}
						</Card.Description>
					</Card.Header>
					<Card.Content>
						<Progress
							value={goalProgress.percent}
							max={100}
							class="h-3 [&>[data-slot=progress-indicator]]:bg-chart-1"
							aria-label="Weekly goal progress: {goalProgress.workoutsThisWeek} of {goalProgress.goal} workouts this week"
						/>
					</Card.Content>
				</Card.Root>

				<Card.Root>
					<Card.Header>
						<p
							class="flex min-h-11 items-center gap-2 text-sm font-semibold uppercase tracking-widest text-muted-foreground"
						>
							<Flame aria-hidden="true" class="size-5 shrink-0" /> Streak
						</p>
						<p class="font-heading text-5xl font-semibold leading-none tabular-nums">
							{count(summary.currentStreakDays)} <span class="text-3xl text-muted-foreground">{dayWord(summary.currentStreakDays)}</span
							>
						</p>
						<Card.Description class="text-base">
							{#if summary.currentStreakDays === 0}
								No current streak. A finished workout today starts one.
							{:else}
								Longest streak: {count(summary.longestStreakDays)}
								{dayWord(summary.longestStreakDays)}.
							{/if}
						</Card.Description>
					</Card.Header>
				</Card.Root>

				<Card.Root>
					<Card.Header>
						<p
							class="flex min-h-11 items-center gap-2 text-sm font-semibold uppercase tracking-widest text-muted-foreground"
						>
							<ChartColumn aria-hidden="true" class="size-5 shrink-0" /> Total volume
						</p>
						<p class="font-heading text-5xl font-semibold leading-none tabular-nums">
							{formatDisplayWeight(summary.totalVolumeKg, units)} <span class="text-3xl text-muted-foreground">{unit}</span></p>
						<Card.Description class="text-base">
							{count(summary.completedSetCount)} completed sets in {count(
								summary.countableWorkoutCount
							)}
							finished {summary.countableWorkoutCount === 1 ? 'workout' : 'workouts'}, all time.
						</Card.Description>
					</Card.Header>
				</Card.Root>
			</div>

			<div class="mt-6 space-y-6">
				<Card.Root class="w-full">
					<Card.Header>
						<h2 class="font-heading text-2xl font-semibold uppercase tracking-wide">
							Volume per week
						</h2>
						<Card.Description class="text-base">
							Volume from completed sets with reps and a load, grouped by Monday week. Last 12
							weeks, in {unit}. Hover a bar for its exact volume, or open the table below.
						</Card.Description>
					</Card.Header>
					<Card.Content>
						{#if summary.totalVolumeKg > 0}
							<VolumeChart buckets={weeklySeries} {units} />
							<div class="mt-3">
								<ChartTableToggle tableId="progress-volume-table" />
							</div>
						{:else}
							<p class="text-base leading-relaxed text-muted-foreground">
								No volume logged yet. Sets with reps and a load count here; bodyweight and
								duration sets still count toward your streak and heatmap.
							</p>
							<Button href="/train" class="mt-3 min-h-11 w-full px-4 text-base sm:w-auto">
								Plan a workout in Train
							</Button>
						{/if}
						<details id="progress-volume-table" class="mt-4">
							<summary
								class="flex min-h-11 cursor-pointer items-center rounded-lg text-base font-medium"
							>
								Week-by-week volume table
							</summary>
							<p class="text-sm leading-snug text-muted-foreground sm:hidden">
								Scroll sideways for all columns.
							</p>
							<div class="table-scroll">
								<table class="w-full border-collapse text-left text-sm leading-snug">
									<caption class="sr-only"
										>Weekly volume for the last 12 weeks, in {unit}</caption
									>
									<thead>
										<tr>
											<th scope="col" class="py-2 pr-3 font-semibold">Week of</th>
											<th scope="col" class="px-3 py-2 font-semibold">Workouts</th>
											<th scope="col" class="px-3 py-2 font-semibold">Completed sets</th>
											<th scope="col" class="py-2 pl-3 text-right font-semibold">
												Volume ({unit})
											</th>
										</tr>
									</thead>
									<tbody>
										{#each weeklySeries as bucket (bucket.weekStart)}
											<tr class="border-t border-border">
												<th scope="row" class="py-2 pr-3 font-medium">
													{formatDateMedium(bucket.weekStart)}
												</th>
												<td class="px-3 py-2 tabular-nums">{count(bucket.workoutCount)}</td>
												<td class="px-3 py-2 tabular-nums"
													>{count(bucket.completedSetCount)}</td
												>
												<td class="py-2 pl-3 text-right tabular-nums"
													>{weight(bucket.volumeKg)}</td
												>
											</tr>
										{/each}
									</tbody>
								</table>
							</div>
						</details>
					</Card.Content>
				</Card.Root>

				<Card.Root class="w-full">
					<Card.Header>
						<h2 class="font-heading text-2xl font-semibold uppercase tracking-wide">
							Estimated 1RM
						</h2>
						<Card.Description class="text-base">
							Best set of each training day for the chosen exercise. Epley is the solid line and
							Brzycki is the dashed line, both with filled markers and named in the legend. Both come
							from that same best set.
						</Card.Description>
					</Card.Header>
					<Card.Content>
						{#if loadExerciseIds.length === 0}
							<p class="text-base leading-relaxed text-muted-foreground">
								No loads logged yet. Log a set with reps and a load, finish the workout, and its
								estimated one-rep max will be charted here.
							</p>
							<Button href="/train" variant="outline" class="mt-3 min-h-11 w-full px-4 text-base sm:w-auto">
								Plan a workout in Train
							</Button>
						{:else}
							<div class="max-w-md">
								<Label for="one-rep-exercise" class="text-base font-medium">Exercise</Label>
								<NativeSelect.Root
									id="one-rep-exercise"
									value={selectedExerciseId}
									onchange={onExerciseChange}
									class="mt-2 min-h-11 w-full [&_select]:h-11 [&_select]:min-h-11 [&_select]:text-base"
								>
									{#each loadExerciseIds as exerciseId (exerciseId)}
										<NativeSelect.Option value={exerciseId}>
											{exerciseName(exerciseId)}
										</NativeSelect.Option>
									{/each}
								</NativeSelect.Root>
							</div>

							<div class="mt-4">
								<OneRepMaxChart
									points={oneRepSeries}
									exerciseName={exerciseName(selectedExerciseId)}
									{units}
								/>
							</div>
							<div class="mt-3">
								<ChartTableToggle tableId="progress-one-rep-max-table" />
							</div>

							{#if bestOneRepPoint !== undefined}
								{@const bestEstimates = estimateOneRepMaxes(
									bestOneRepPoint.loadKg,
									bestOneRepPoint.reps
								)}
								<p class="mt-3 text-base leading-relaxed">
									Best estimated 1RM for {exerciseName(selectedExerciseId)}:
									<span class="tabular-nums">
										Epley {weight(bestOneRepPoint.epleyKg)}{#if bestEstimates.brzycki !== null},
											Brzycki {weight(bestEstimates.brzycki)}{/if}
									</span>
									from {weight(bestOneRepPoint.loadKg)} x {bestOneRepPoint.reps} on {formatDateMedium(
										bestOneRepPoint.date
									)}.
									{#if bestEstimates.brzycki === null}
										Brzycki has no value at that many reps.
									{/if}
								</p>
							{/if}

							<details id="progress-one-rep-max-table" class="mt-4">
								<summary
									class="flex min-h-11 cursor-pointer items-center rounded-lg text-base font-medium"
								>
									Estimated 1RM data table
								</summary>
								<p class="text-sm leading-snug text-muted-foreground sm:hidden">
									Scroll sideways for all columns.
								</p>
								<div class="table-scroll">
									<table class="w-full border-collapse text-left text-sm leading-snug">
										<caption class="sr-only">
											Estimated one-rep max per training day for {exerciseName(
												selectedExerciseId
											)}, in {unit}
										</caption>
										<thead>
											<tr>
												<th scope="col" class="py-2 pr-3 font-semibold">Date</th>
												<th scope="col" class="px-3 py-2 font-semibold">Load</th>
												<th scope="col" class="px-3 py-2 font-semibold">Reps</th>
												<th scope="col" class="px-3 py-2 font-semibold">Epley ({unit})</th>
												<th scope="col" class="py-2 pl-3 font-semibold">Brzycki ({unit})</th>
											</tr>
										</thead>
										<tbody>
											{#each oneRepSeries as point (point.date + point.setId)}
												<tr class="border-t border-border">
													<th scope="row" class="py-2 pr-3 font-medium">
														{formatDateMedium(point.date)}
													</th>
													<td class="px-3 py-2 tabular-nums">{weight(point.loadKg)}</td>
													<td class="px-3 py-2 tabular-nums">{point.reps}</td>
													<td class="px-3 py-2 tabular-nums">{weight(point.epleyKg)}</td>
													<td class="py-2 pl-3 tabular-nums">
														{point.brzyckiKg !== null ? weight(point.brzyckiKg) : 'Not available'}
													</td>
												</tr>
											{/each}
										</tbody>
									</table>
								</div>
							</details>
						{/if}
					</Card.Content>
				</Card.Root>

				<Card.Root class="w-full">
					<Card.Header>
						<h2 class="font-heading text-2xl font-semibold uppercase tracking-wide">
							Muscle distribution
						</h2>
						<Card.Description class="text-base">
							Completed sets per primary muscle region, all time. A set with two primary muscles
							counts once for each; exercises with no known primary muscle count as other.
						</Card.Description>
					</Card.Header>
					<Card.Content>
						{#if muscleSlices.length === 0}
							<p class="text-base leading-relaxed text-muted-foreground">
								No completed sets yet. Finish a workout and its completed sets will be counted here.
							</p>
						{:else}
							<MuscleDistributionChart slices={muscleSlices} />
						{/if}
					</Card.Content>
				</Card.Root>

				<Card.Root class="w-full">
					<Card.Header>
						<h2 class="font-heading text-2xl font-semibold uppercase tracking-wide">
							Set types per week
						</h2>
						<Card.Description class="text-base">
							Completed sets stacked by set type, grouped by Monday week. Last 12 weeks. Tap a
							legend button to show or hide that type. Each button announces whether
							its type is shown.
						</Card.Description>
					</Card.Header>
					<Card.Content>
						{#if hasSetTypeData}
							<SetTypeChart buckets={setTypeSeries} />
						{:else}
							<p class="text-base leading-relaxed text-muted-foreground">
								No completed sets in the last 12 weeks. Finish a workout and its set types will
								be stacked here by week.
							</p>
						{/if}
					</Card.Content>
				</Card.Root>

				<Card.Root class="w-full">
					<Card.Header>
						<h2 class="font-heading text-2xl font-semibold uppercase tracking-wide">
							Workout duration
						</h2>
						<Card.Description class="text-base">
							Elapsed time from creating a workout to finishing it, in minutes, for finished
							workouts with at least one completed set.
						</Card.Description>
					</Card.Header>
					<Card.Content>
						{#if durationPoints.length === 0}
							<p class="text-base leading-relaxed text-muted-foreground">
								No workout durations yet. Finish a workout and its elapsed time will be charted
								here.
							</p>
						{:else}
							<WorkoutDurationChart points={durationPoints} />
						{/if}
					</Card.Content>
				</Card.Root>

				<Card.Root class="w-full">
					<Card.Header>
						<p
							class="flex items-center gap-2 text-sm font-semibold uppercase tracking-widest text-primary-text"
						>
							<Trophy aria-hidden="true" class="size-5 shrink-0" /> Records
						</p>
						<h2 class="font-heading text-2xl font-semibold uppercase tracking-wide">
							Personal records
						</h2>
						<Card.Description class="text-base">
							Heaviest load and best estimated 1RM per exercise, from completed sets with a load.
						</Card.Description>
					</Card.Header>
					<Card.Content>
						{#if records.length === 0}
							<p class="text-base leading-relaxed text-muted-foreground">
								No records yet. A completed set with reps and a load, inside a finished workout,
								sets your first record here.
							</p>
						{:else}
							<ul class="list-none space-y-3 p-0" aria-label="Personal records by exercise">
								{#each records as record (record.exerciseId)}
									<li
										class="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-border bg-background p-3"
									>
										<div class="min-w-0 flex-1 basis-64">
											<h3 class="text-base font-semibold leading-snug">
												<span class="line-clamp-2">{exerciseName(record.exerciseId)}</span>
											</h3>
											<p class="mt-1 text-sm leading-snug text-muted-foreground">
												Max load {weight(record.maxLoadSet.loadKg)} x {record.maxLoadSet.reps} on
												{formatDateMedium(record.maxLoadSet.date)}
												{#if record.bestOneRepMax !== null}
													· Best estimated 1RM {weight(record.bestOneRepMax.epleyKg)} (Epley)
													{#if record.bestOneRepMax.brzyckiKg !== null}
														/ {weight(record.bestOneRepMax.brzyckiKg)} (Brzycki)
													{/if}
												{/if}
											</p>
											<p class="mt-1 text-sm leading-snug text-muted-foreground">
												{count(record.completedSetCount)}
												{record.completedSetCount === 1 ? 'completed set' : 'completed sets'} ·
												last trained {formatDateMedium(record.lastTrainedDate)}
											</p>
										</div>
										<div class="shrink-0 text-right">
											<p class="font-heading text-2xl font-semibold leading-none tabular-nums">
												{weight(record.totalVolumeKg)}
											</p>
											<p class="mt-1 text-sm text-muted-foreground">total volume</p>
										</div>
									</li>
								{/each}
							</ul>
						{/if}
					</Card.Content>
				</Card.Root>

				<Card.Root class="w-full">
					<Card.Header>
						<h2 class="font-heading text-2xl font-semibold uppercase tracking-wide">
							Training heatmap
						</h2>
						<Card.Description class="text-base">
							Completed sets per day over the last 12 months. Each step is darker, and the busiest
							days are hatched and outlined, so the pattern reads without colour alone.
						</Card.Description>
					</Card.Header>
					<Card.Content>
						<TrainingHeatmap days={heatmapDays} {units} />
						<details class="mt-4">
							<summary
								class="flex min-h-11 cursor-pointer items-center rounded-lg text-base font-medium"
							>
								Monthly training totals table
							</summary>
							<p class="text-sm leading-snug text-muted-foreground sm:hidden">
								Scroll sideways for all columns.
							</p>
							<div class="table-scroll">
								<table class="w-full border-collapse text-left text-sm leading-snug">
									<caption class="sr-only"
										>Training days, workouts, completed sets and volume by month for the last 12
										months. Months marked partial cover only part of the month in this window, so
										their totals are not full-month totals.</caption
									>
									<thead>
										<tr>
											<th scope="col" class="py-2 pr-3 font-semibold">Month</th>
											<th scope="col" class="px-3 py-2 font-semibold">Training days</th>
											<th scope="col" class="px-3 py-2 font-semibold">Workouts</th>
											<th scope="col" class="px-3 py-2 font-semibold">Completed sets</th>
											<th scope="col" class="py-2 pl-3 text-right font-semibold">
												Volume ({unit})
											</th>
										</tr>
									</thead>
									<tbody>
										{#each monthSummaries as month (month.month)}
											<tr class="border-t border-border">
												<th scope="row" class="py-2 pr-3 font-medium">
													{formatMonth(month.month)}
													{#if month.partial}
														<span class="block text-sm font-normal text-muted-foreground">(partial month)</span>
													{/if}
												</th>
												<td class="px-3 py-2 tabular-nums">{count(month.trainingDays)}</td>
												<td class="px-3 py-2 tabular-nums">{count(month.workoutCount)}</td>
												<td class="px-3 py-2 tabular-nums">{count(month.completedSetCount)}</td>
												<td class="py-2 pl-3 text-right tabular-nums">{weight(month.volumeKg)}</td>
											</tr>
										{/each}
									</tbody>
								</table>
							</div>
						</details>
					</Card.Content>
				</Card.Root>
			</div>

			<p class="mt-6 max-w-prose text-sm leading-relaxed text-muted-foreground">
				Counting rule: finished workouts only, completed sets only. Loads are stored in kilograms
				and shown in {unit}. Weeks run Monday to Sunday.
			</p>
		{/if}
	</div>
{/if}
