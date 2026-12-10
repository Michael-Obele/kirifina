<script lang="ts">
	import { RotateCcw } from '@lucide/svelte';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import {
		profiles as profilesRepo,
		sets as setsRepo,
		workouts as workoutsRepo,
		routines as routinesRepo
	} from '#lib/data/repository.ts';
	import { resolveUnits } from '$lib/body/body';
	import { displayWeightUnitLabel, formatDisplayWeight } from '$lib/body/units';
	import type { UnitsPreference } from '@kirifina/shared';
	import { parseRoutineProvenance } from '$lib/routine/routine';
	import {
		formatDurationSec,
		sortWorkoutsNewestFirst,
		summarizeWorkout,
		type WorkoutSummary
	} from '$lib/session/session';

	type HistoryStatus = 'loading' | 'ready' | 'error';

	/** Heading level for the In progress / Finished sections. Host pages
	 * pass 2 when they only have an h1 above this component (/history)
	 * and 3 when an h2 already introduced the history section (/train),
	 * so headings never skip a level. Workout titles sit one level deeper. */
	type WorkoutHistoryProps = {
		sectionHeadingLevel?: 2 | 3;
	};

	let { sectionHeadingLevel = 3 }: WorkoutHistoryProps = $props();

	const sectionHeadingTag = $derived(sectionHeadingLevel === 2 ? 'h2' : 'h3');
	const workoutHeadingTag = $derived(sectionHeadingLevel === 2 ? 'h3' : 'h4');

	let status = $state<HistoryStatus>('loading');
	let summaries = $state<WorkoutSummary[]>([]);
	let routineNames = $state.raw(new Map<string, string>());
	let errorMessage = $state<string | null>(null);
	let unitsPreference = $state<UnitsPreference>('metric');
	let reloadCount = $state(0);
	let corruptRowCount = $state(0);
	let loadGeneration = 0;

	const finished = $derived(summaries.filter((s) => s.workout.finishedAt !== null));
	const inProgress = $derived(summaries.filter((s) => s.workout.finishedAt === null));

	async function loadHistory(): Promise<void> {
		const generation = ++loadGeneration;
		const isCurrent = () => generation === loadGeneration;
		status = 'loading';
		errorMessage = null;
		corruptRowCount = 0;
		try {
			const [workoutResult, setResult, routineResult, profileResult] = await Promise.all([
				workoutsRepo.list(),
				setsRepo.list(),
				routinesRepo.list(),
				profilesRepo.list()
			]);
			if (!isCurrent()) return;
			unitsPreference = resolveUnits(profileResult.records);
			corruptRowCount = workoutResult.corrupt.length + setResult.corrupt.length;
			routineNames = new Map(routineResult.records.map((r) => [r.id, r.name]));
			const setsByWorkout = new Map<string, typeof setResult.records>();
			for (const set of setResult.records) {
				const existing = setsByWorkout.get(set.workoutId) ?? [];
				existing.push(set);
				setsByWorkout.set(set.workoutId, existing);
			}
			summaries = sortWorkoutsNewestFirst(workoutResult.records).map((workout) =>
				summarizeWorkout(workout, setsByWorkout.get(workout.id) ?? [])
			);
			status = 'ready';
		} catch (cause) {
			if (!isCurrent()) return;
			status = 'error';
			errorMessage = cause instanceof Error ? cause.message : String(cause);
		}
	}

	$effect(() => {
		void reloadCount;
		void loadHistory();
	});

	function formattedDate(isoDate: string): string {
		const parsed = new Date(isoDate + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return isoDate;
		return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(parsed);
	}

	function summaryLine(summary: WorkoutSummary): string {
		const exerciseWord = summary.exerciseCount === 1 ? 'exercise' : 'exercises';
		const setWord = summary.setCount === 1 ? 'set' : 'sets';
		const parts = [
			summary.exerciseCount + ' ' + exerciseWord,
			summary.completedSetCount + ' of ' + summary.setCount + ' ' + setWord + ' done'
		];
		if (summary.durationSec !== null) parts.push(formatDurationSec(summary.durationSec));
		if (summary.volumeKg > 0)
			parts.push(
				formatDisplayWeight(summary.volumeKg, unitsPreference) +
					' ' +
					displayWeightUnitLabel(unitsPreference) +
					' volume'
			);
		return parts.join(' · ');
	}
</script>

{#snippet workoutRow(summary: WorkoutSummary)}
	{@const isFinished = summary.workout.finishedAt !== null}
	{@const provenance = parseRoutineProvenance(summary.workout.notes)}
	<li class="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3">
		<div class="min-w-0 flex-1 basis-52">
			<svelte:element
				this={workoutHeadingTag}
				title={summary.workout.title}
				class="line-clamp-2 text-base font-semibold leading-snug"
			>
				{summary.workout.title || 'Workout'}
			</svelte:element>
			<p class="mt-1 text-sm leading-snug text-muted-foreground">
				{formattedDate(summary.workout.date)} · {summaryLine(summary)}
			</p>
			<div class="mt-2 flex flex-wrap gap-2">
				{#if isFinished}
					<Badge variant="secondary">Finished</Badge>
				{:else}
					<Badge variant="outline">In progress</Badge>
				{/if}
				{#if summary.workout.routineId !== null}
					<Badge variant="outline">
						Routine: {routineNames.get(summary.workout.routineId) ?? 'saved routine'}
					</Badge>
				{/if}
				{#if provenance.dayName !== null}
					<Badge variant="secondary">Day: {provenance.dayName}</Badge>
				{/if}
				{#if provenance.deload}
					<Badge variant="secondary">Deload week</Badge>
				{/if}
			</div>
		</div>
		<Button
			href={'/train/session/' + summary.workout.id}
			variant={isFinished ? 'outline' : 'default'}
			class="min-h-11 min-w-11 shrink-0 px-4 text-base"
			aria-label={(isFinished ? 'Open finished workout ' : 'Resume workout ') + (summary.workout.title || 'Workout')}
		>
			{isFinished ? 'Open' : 'Resume'}
		</Button>
	</li>
{/snippet}

{#if corruptRowCount > 0}
	<Card.Root class="mt-4 w-full" role="alert">
		<Card.Header>
			<Card.Title class="font-heading text-2xl uppercase tracking-wide">
				Some saved workouts could not be read
			</Card.Title>
			<Card.Description class="text-base">
				{corruptRowCount}
				{corruptRowCount === 1 ? 'saved record' : 'saved records'} on this device failed its
				check and {corruptRowCount === 1 ? 'is' : 'are'} not shown here, so counts below may
				be incomplete. Those records were left untouched on this device, nothing was
				deleted. Try reading again.
			</Card.Description>
		</Card.Header>
		<Card.Footer>
			<Button type="button" onclick={() => (reloadCount += 1)} class="min-h-11 px-4 text-base">
				<RotateCcw aria-hidden="true" /> Try reading again
			</Button>
		</Card.Footer>
	</Card.Root>
{/if}

{#if status === 'loading'}
	<div aria-busy="true" aria-label="Loading workout history" class="mt-4">
		<div class="space-y-3" aria-hidden="true">
			<div class="h-20 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
			<div class="h-20 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
		</div>
		<p class="mt-4 text-base text-muted-foreground">Reading workouts saved on this device.</p>
	</div>
{:else if status === 'error'}
	<Card.Root class="mt-4 w-full" role="alert">
		<Card.Header>
			<Card.Title class="font-heading text-2xl uppercase tracking-wide">History could not be read</Card.Title>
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
{:else if summaries.length === 0}
	<Card.Root class="mt-4 w-full">
		<Card.Header>
			<Card.Title class="font-heading text-2xl uppercase tracking-wide">No workouts yet</Card.Title>
			<Card.Description class="text-base">
				No workout has been saved on this device yet. Plan a workout in Train to fill your history.
			</Card.Description>
		</Card.Header>
		<Card.Footer>
			<Button href="/train" class="min-h-11 w-full px-4 text-base sm:w-auto">Plan a workout in Train</Button>
		</Card.Footer>
	</Card.Root>
{:else}
	{#if inProgress.length > 0}
		<svelte:element
			this={sectionHeadingTag}
			class="mt-6 font-heading text-xl font-semibold uppercase tracking-wide"
		>
			In progress
		</svelte:element>
		<ul class="mt-3 list-none space-y-3 p-0" aria-label="Workouts in progress">
			{#each inProgress as summary (summary.workout.id)}
				{@render workoutRow(summary)}
			{/each}
		</ul>
	{/if}

	<svelte:element
		this={sectionHeadingTag}
		class="mt-6 font-heading text-xl font-semibold uppercase tracking-wide"
	>
		Finished workouts
	</svelte:element>
	{#if finished.length === 0}
		<p class="mt-2 text-base text-muted-foreground">
			No finished workout yet. Finish an in-progress workout and it will appear here.
		</p>
	{:else}
		<ul class="mt-3 list-none space-y-3 p-0" aria-label="Finished workouts, newest first">
			{#each finished as summary (summary.workout.id)}
				{@render workoutRow(summary)}
			{/each}
		</ul>
	{/if}
{/if}