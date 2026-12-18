<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { ArrowLeft, Plus } from '@lucide/svelte';
	import type { ExerciseCatalogueEntry } from '@kirifina/shared';
	import ExerciseArt from '$lib/components/exercise-art.svelte';
	import WgerMediaSection from '$lib/wger/wger-media-section.svelte';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { loadCatalogue } from '$lib/catalogue/data';
	import { resolveCatalogueEntry } from '$lib/catalogue/detail';
	import { equipmentLabel, regionLabel } from '$lib/catalogue/filter';
	import { withDatabaseTimeout } from '$lib/data/db-timeout';
	import { sets as setsRepo, workouts as workoutsRepo } from '$lib/data/repository';
	import { localDateString } from '$lib/progress/progress';
	import { planExerciseStart } from '$lib/session/quick-start';

	type DetailStatus = 'loading' | 'ready' | 'not-found' | 'error';

	let catalogue = $state.raw<ExerciseCatalogueEntry[] | null>(null);
	let catalogueError = $state<string | null>(null);
	let adding = $state(false);
	let addError = $state<string | null>(null);

	const identifier = $derived(page.params.slug ?? '');
	const entry = $derived(
		catalogue === null ? undefined : resolveCatalogueEntry(catalogue, identifier)
	);
	const status = $derived<DetailStatus>(
		entry !== undefined
			? 'ready'
			: catalogueError !== null
				? 'error'
				: catalogue === null
					? 'loading'
					: 'not-found'
	);
	// The Library row records this on the detail history entry, so Back can
	// return through history (restoring the list's scroll and focus)
	// instead of pushing a fresh Library visit.
	const fromLibrary = $derived(page.state.fromLibrary === true);

	function loadCatalogueData(): void {
		catalogue = null;
		catalogueError = null;
		try {
			catalogue = loadCatalogue();
		} catch (cause) {
			catalogueError = cause instanceof Error ? cause.message : String(cause);
		}
	}

	onMount(loadCatalogueData);

	function goBack(): void {
		if (fromLibrary) {
			history.back();
			return;
		}
		void goto('/library');
	}

	async function addToWorkout(): Promise<void> {
		if (entry === undefined || adding) return;
		adding = true;
		addError = null;
		try {
			const [workoutResult, setResult] = await Promise.all([
				withDatabaseTimeout(workoutsRepo.list()),
				withDatabaseTimeout(setsRepo.list())
			]);
			const plan = planExerciseStart(workoutResult.records, setResult.records, {
				nowIso: new Date().toISOString(),
				date: localDateString(),
				exerciseId: entry.id,
				exerciseName: entry.name,
				workoutId: crypto.randomUUID(),
				setId: crypto.randomUUID()
			});
			if (!plan.continued) await workoutsRepo.put(plan.workout);
			try {
				await setsRepo.put(plan.set);
			} catch (cause) {
				// The repository has no cross-store transaction: drop the
				// workout this action just created rather than leave it empty.
				if (!plan.continued) {
					try {
						await workoutsRepo.delete(plan.workout.id);
					} catch {
						// Best effort; an empty workout is harmless.
					}
				}
				throw cause;
			}
			await goto('/train/session/' + plan.workout.id);
		} catch (cause) {
			adding = false;
			addError =
				'The exercise could not be added to a workout on this device. ' +
				(cause instanceof Error ? cause.message : String(cause));
		}
	}
</script>

<div class="w-full">
	<Button variant="ghost" onclick={goBack} class="min-h-11 px-3 text-base">
		<ArrowLeft aria-hidden="true" />
		Back to Library
	</Button>

	{#if status === 'loading'}
		<div aria-busy="true" aria-label="Loading exercise" class="mt-6">
			<div class="h-10 w-2/3 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
			<div
				class="mt-4 aspect-square w-full max-w-sm animate-pulse rounded-xl bg-muted motion-reduce:animate-none"
			></div>
		</div>
	{:else if status === 'error'}
		<Card.Root class="mt-6 w-full" role="alert">
			<Card.Header>
				<h1 class="font-heading text-2xl uppercase tracking-wide">
					Exercises could not be loaded
				</h1>
				<Card.Description class="text-base">
					The exercise catalogue on this device did not pass its check. {catalogueError ?? ''}
				</Card.Description>
			</Card.Header>
			<Card.Footer class="flex flex-col gap-3 sm:flex-row">
				<Button type="button" onclick={loadCatalogueData} class="min-h-11 w-full px-4 text-base sm:w-auto">
					Try loading again
				</Button>
				<Button href="/library" variant="outline" class="min-h-11 w-full px-4 text-base sm:w-auto">
					Back to Library
				</Button>
			</Card.Footer>
		</Card.Root>
	{:else if status === 'not-found'}
		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<h1 class="font-heading text-2xl uppercase tracking-wide">
					Exercise not found
				</h1>
				<Card.Description class="text-base">
					No exercise in the Library matches “{identifier}”. It may have been renamed or
					removed from this device's catalogue.
				</Card.Description>
			</Card.Header>
			<Card.Footer>
				<Button href="/library" class="min-h-11 w-full px-4 text-base sm:w-auto">
					Back to Library
				</Button>
			</Card.Footer>
		</Card.Root>
	{:else if entry}
		<header class="mt-4">
			<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">Library</p>
			<h1
				class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl"
			>
				{entry.name}
			</h1>
			{#if entry.aliases.length > 0}
				<p class="mt-3 text-base text-muted-foreground">
					Also called {entry.aliases.join(', ')}.
				</p>
			{/if}
		</header>

		<div class="mt-6 grid gap-8 lg:grid-cols-2">
			<div class="min-w-0">
				<ExerciseArt
					artId={entry.artId}
					name={entry.name}
					cycling={true}
					controls={true}
					tapToToggle={true}
					boxClass="flex aspect-square w-full max-w-sm items-center justify-center overflow-hidden rounded-xl bg-muted ring-1 ring-border"
					imgClass="size-full object-contain p-3"
				/>
				<dl class="mt-4 flex flex-wrap items-center gap-2">
					<div class="flex items-center gap-2">
						<dt class="text-sm font-medium text-muted-foreground">Equipment</dt>
						<dd><Badge variant="secondary">{equipmentLabel(entry.equipment)}</Badge></dd>
					</div>
					{#if entry.level}
						<div class="flex items-center gap-2">
							<dt class="text-sm font-medium text-muted-foreground">Level</dt>
							<dd><Badge variant="outline" class="capitalize">{entry.level}</Badge></dd>
						</div>
					{/if}
				</dl>
				<Button
					type="button"
					size="lg"
					onclick={addToWorkout}
					disabled={adding}
					class="mt-4 min-h-11 w-full px-5 text-base sm:w-auto"
				>
					{#if adding}
						Adding…
					{:else}
						<Plus aria-hidden="true" />
						Add to workout
					{/if}
				</Button>
				{#if addError}
					<p
						role="alert"
						class="mt-3 rounded-lg border border-destructive bg-destructive/10 px-3 py-2 text-sm text-destructive"
					>
						{addError}
					</p>
				{/if}
			</div>

			<div class="min-w-0">
				<section aria-labelledby="exercise-muscles-heading">
					<h2
						id="exercise-muscles-heading"
						class="font-heading text-2xl font-semibold uppercase tracking-wide"
					>
						Muscles
					</h2>
					<p class="mt-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
						Primary
					</p>
					<ul class="mt-2 flex list-none flex-wrap gap-2 p-0">
						{#each entry.primaryMuscles as region (region)}
							<li><Badge>{regionLabel(region)}</Badge></li>
						{/each}
					</ul>
					{#if entry.secondaryMuscles.length > 0}
						<p class="mt-4 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
							Secondary
						</p>
						<ul class="mt-2 flex list-none flex-wrap gap-2 p-0">
							{#each entry.secondaryMuscles as region (region)}
								<li><Badge variant="secondary">{regionLabel(region)}</Badge></li>
							{/each}
						</ul>
					{/if}
				</section>

				<section aria-labelledby="exercise-instructions-heading" class="mt-8">
					<h2
						id="exercise-instructions-heading"
						class="font-heading text-2xl font-semibold uppercase tracking-wide"
					>
						How to do it
					</h2>
					{#if entry.instructions.length > 0}
						<ol class="mt-3 list-decimal space-y-2 pl-5 text-base leading-relaxed">
							{#each entry.instructions as instruction, index (index)}
								<li>{instruction}</li>
							{/each}
						</ol>
					{:else}
						<p class="mt-3 text-base leading-relaxed text-muted-foreground">
							Instructions are being written.
						</p>
					{/if}
					{#if entry.tips.length > 0}
						<h3 class="mt-6 font-heading text-xl font-semibold uppercase tracking-wide">
							Tips
						</h3>
						<ul class="mt-2 list-disc space-y-2 pl-5 text-base leading-relaxed">
							{#each entry.tips as tip, index (index)}
								<li>{tip}</li>
							{/each}
						</ul>
					{/if}
				</section>
			</div>
		</div>

		<div class="mt-8">
			<WgerMediaSection exerciseName={entry.name} />
		</div>
	{/if}
</div>
