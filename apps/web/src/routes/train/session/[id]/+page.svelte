<script lang="ts">
	import { page } from '$app/state';
	import { ArrowLeft } from '@lucide/svelte';
	import type { ExerciseCatalogueEntry, Workout, WorkoutSet } from '@kirifina/shared';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { loadCatalogue } from '$lib/catalogue/data';
	import { equipmentLabel, regionLabel } from '$lib/catalogue/filter';
	import { sets, workouts } from '$lib/data/repository';

	type SessionStatus = 'loading' | 'ready' | 'not-found' | 'error';

	type SessionRow = {
		set: WorkoutSet;
		exercise: ExerciseCatalogueEntry | undefined;
	};

	const workoutId = $derived(page.params.id ?? '');

	let status = $state<SessionStatus>('loading');
	let workout = $state<Workout | null>(null);
	let rows = $state<SessionRow[]>([]);
	let errorMessage = $state<string | null>(null);

	async function loadSession(id: string): Promise<void> {
		status = 'loading';
		errorMessage = null;
		workout = null;
		rows = [];
		try {
			const catalogueById = new Map<string, ExerciseCatalogueEntry>(
				loadCatalogue().map((entry) => [entry.id, entry])
			);
			const record = await workouts.get(id);
			if (record === null) {
				status = 'not-found';
				return;
			}
			const setResult = await sets.list();
			workout = record;
			rows = setResult.records
				.filter((set) => set.workoutId === id)
				.sort((a, b) => a.order - b.order)
				.map((set) => ({ set, exercise: catalogueById.get(set.exerciseId) }));
			status = 'ready';
		} catch (cause) {
			status = 'error';
			errorMessage = cause instanceof Error ? cause.message : String(cause);
		}
	}

	$effect(() => {
		const id = workoutId;
		if (id.length === 0) return;
		void loadSession(id);
	});

	const formattedDate = $derived.by(() => {
		if (workout === null) return '';
		const parsed = new Date(workout.date + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return workout.date;
		return new Intl.DateTimeFormat(undefined, { dateStyle: 'full' }).format(parsed);
	});
</script>

<div class="w-full">
	<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">Train session</p>

	{#if status === 'loading'}
		<h1 class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide">
			Loading workout…
		</h1>
		<div aria-busy="true" aria-label="Loading workout" class="mt-6">
			<div class="space-y-3" aria-hidden="true">
				<div class="h-24 animate-pulse rounded-lg bg-muted"></div>
				<div class="h-24 animate-pulse rounded-lg bg-muted"></div>
			</div>
			<p class="mt-4 text-base text-muted-foreground">Reading the workout saved on this device.</p>
		</div>
	{:else if status === 'error'}
		<h1 class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide">
			Workout could not be opened
		</h1>
		<Card.Root class="mt-6 w-full" role="alert">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Something went wrong</Card.Title>
				<Card.Description class="text-base">
					This workout could not be read from this device. {errorMessage ?? ''}
				</Card.Description>
			</Card.Header>
			<Card.Footer>
				<Button href="/train" variant="outline" class="min-h-11 w-full px-4 text-base sm:w-auto">
					<ArrowLeft aria-hidden="true" />
					Back to Train
				</Button>
			</Card.Footer>
		</Card.Root>
	{:else if status === 'not-found' || workout === null}
		<h1 class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide">
			Workout not found
		</h1>
		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Not on this device</Card.Title>
				<Card.Description class="text-base">
					This workout is not saved on this device, so there is nothing to show. It may have
					been created on another device and not synced yet.
				</Card.Description>
			</Card.Header>
			<Card.Footer class="flex flex-col gap-3 sm:flex-row">
				<Button href="/train" class="min-h-11 w-full px-4 text-base sm:w-auto">
					Plan a workout in Train
				</Button>
				<Button href="/" variant="outline" class="min-h-11 w-full px-4 text-base sm:w-auto">
					Go to Today
				</Button>
			</Card.Footer>
		</Card.Root>
	{:else}
		<h1
			title={workout.title}
			class="mt-2 truncate font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl"
		>
			{workout.title || 'Workout'}
		</h1>
		<p class="mt-3 text-base text-muted-foreground">
			{formattedDate} · {workout.finishedAt === null ? 'Not finished yet' : 'Finished'}
		</p>
		{#if workout.notes}
			<p class="mt-2 max-w-prose text-base leading-relaxed text-muted-foreground">{workout.notes}</p>
		{/if}

		<p class="mt-6 rounded-lg border border-border bg-muted px-4 py-3 text-base" role="note">
			Logging sets and the rest timer arrives in the next task. This page only shows the
			exercises saved with this workout.
		</p>

		{#if rows.length === 0}
			<Card.Root class="mt-6 w-full">
				<Card.Header>
					<Card.Title class="font-heading text-2xl uppercase tracking-wide">
						No exercises in this workout
					</Card.Title>
					<Card.Description class="text-base">
						This workout was saved without exercises. Start a new workout from the body map to
						pick exercises.
					</Card.Description>
				</Card.Header>
				<Card.Footer>
					<Button href="/train" class="min-h-11 w-full px-4 text-base sm:w-auto">
						Start from the body map
					</Button>
				</Card.Footer>
			</Card.Root>
		{:else}
			<h2 class="mt-8 font-heading text-2xl font-semibold uppercase tracking-wide">Exercises</h2>
			<ul class="mt-4 list-none space-y-3 p-0" aria-label="Exercises in this workout">
				{#each rows as row (row.set.id)}
					<li class="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3">
						{#if row.exercise}
							<div
								class="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground"
								aria-hidden="true"
							>
								<img
									src={'/art/' + row.exercise.artId + '/frame-1.svg'}
									alt=""
									loading="lazy"
									width="512"
									height="512"
									class="size-16"
								/>
							</div>
							<div class="min-w-0 flex-1 basis-44">
								<h3 title={row.exercise.name} class="truncate text-base font-semibold leading-snug">
									{row.exercise.name}
								</h3>
								<p class="mt-1 text-sm leading-snug text-muted-foreground">
									Primary: {row.exercise.primaryMuscles.map(regionLabel).join(', ')}
								</p>
								<div class="mt-2">
									<Badge variant="secondary">{equipmentLabel(row.exercise.equipment)}</Badge>
								</div>
							</div>
						{:else}
							<div class="min-w-0 flex-1 basis-44">
								<h3 title={row.set.exerciseId} class="truncate text-base font-semibold leading-snug">
									{row.set.exerciseId}
								</h3>
								<p class="mt-1 text-sm leading-snug text-muted-foreground">
									This exercise is no longer in the catalogue.
								</p>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}

		<div class="mt-8">
			<Button href="/train" variant="outline" class="min-h-11 px-4 text-base">
				<ArrowLeft aria-hidden="true" />
				Back to Train
			</Button>
		</div>
	{/if}
</div>
