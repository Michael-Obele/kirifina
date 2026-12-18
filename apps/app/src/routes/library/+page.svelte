<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { goto, snapshot } from '$app/navigation';
	import { Image, Search, X } from '@lucide/svelte';
	import {
		BodyRegions,
		Equipments,
		type BodyRegion,
		type Equipment,
		type ExerciseCatalogueEntry
	} from '@kirifina/shared';
	import ExerciseArt from '$lib/components/exercise-art.svelte';
	import { getWgerProviderStore } from '$lib/ai/secure-key-store.ts';
	import WgerMediaSection from '$lib/wger/wger-media-section.svelte';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { loadCatalogue } from '$lib/catalogue/data';
	import { catalogueEntryHref } from '$lib/catalogue/detail';
	import {
		equipmentLabel,
		filterCatalogue,
		regionLabel,
		toggleBodyRegion,
		toggleEquipment
	} from '$lib/catalogue/filter';

	type CatalogueStatus = 'loading' | 'ready' | 'error';

	let catalogue = $state<ExerciseCatalogueEntry[]>([]);
	let status = $state<CatalogueStatus>('loading');
	let catalogueError = $state<string | null>(null);
	let query = $state('');
	let regionFilter = $state<BodyRegion[]>([]);
	let equipmentFilter = $state<Equipment[]>([]);
	// wger media (optional): checked once here so 302 rows never each read
	// the key store, and only the selected exercise mounts a section.
	let wgerEnabled = $state(false);
	let wgerExercise = $state.raw<ExerciseCatalogueEntry | null>(null);

	onMount(() => {
		try {
			catalogue = loadCatalogue();
			status = 'ready';
		} catch (cause) {
			status = 'error';
			catalogueError = cause instanceof Error ? cause.message : String(cause);
		}
		void getWgerProviderStore()
			.get()
			.then((config) => {
				wgerEnabled = config.enabled;
			})
			.catch(() => {
				wgerEnabled = false;
			});
	});

	const results = $derived(
		status === 'ready'
			? filterCatalogue(catalogue, {
					regions: regionFilter,
					query,
					equipment: equipmentFilter
				})
			: []
	);
	const hasActiveFilters = $derived(
		query.trim().length > 0 || regionFilter.length > 0 || equipmentFilter.length > 0
	);

	function clearFilters(): void {
		query = '';
		regionFilter = [];
		equipmentFilter = [];
	}

	/** The row opened last, kept so a back navigation can restore focus. */
	let openedExerciseId = $state<string | null>(null);

	// SvelteKit snapshots this before leaving the page and restores it when
	// traversing history, so coming back lands on the row that was opened
	// (with the scroll position it was at). Plain visits restore nothing.
	snapshot<{ exerciseId: string; scrollY: number } | null>({
		capture: () =>
			openedExerciseId === null
				? null
				: { exerciseId: openedExerciseId, scrollY: window.scrollY },
		restore: (value) => {
			if (value === null) return;
			// Consume it: a later navigation away from this entry must not
			// capture the same row again.
			openedExerciseId = null;
			void tick().then(() => {
				window.scrollTo({ top: value.scrollY });
				document.getElementById('library-exercise-' + value.exerciseId)?.focus();
			});
		}
	});

	/** Open an exercise as a real history entry. The detail entry carries
	 * fromLibrary so its Back control returns through history instead of
	 * pushing a fresh Library visit. Modified clicks (new tab, new window)
	 * keep the plain link. */
	function openExercise(event: MouseEvent, exercise: ExerciseCatalogueEntry): void {
		if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)
			return;
		event.preventDefault();
		openedExerciseId = exercise.id;
		void goto(catalogueEntryHref(exercise), {
			state: { fromLibrary: true },
			persistState: true
		});
	}
</script>

<div class="w-full">
	<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">Library</p>
	<h1
		class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl"
	>
		Exercise library
	</h1>
	<p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">
		Every exercise bundled on this device, with the muscles it trains and the equipment it needs.
		Search by name or alias, then narrow by muscle or equipment.
	</p>

	<div class="mt-6 rounded-xl border border-border bg-card p-4 sm:p-6">
		<label for="library-search" class="text-base font-medium">Search exercises</label>
		<div class="relative mt-2">
			<Search
				aria-hidden="true"
				class="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground"
			/>
			<Input
				id="library-search"
				type="search"
				bind:value={query}
				placeholder="Try bench, press-up or air squat"
				autocomplete="off"
				class="min-h-11 pl-11 pr-3 text-base md:text-base"
			/>
		</div>

		<fieldset class="mt-5">
			<legend class="text-base font-medium">Muscles</legend>
			<ul class="mt-3 flex list-none flex-wrap gap-2 p-0">
				{#each BodyRegions as region (region)}
					{@const active = regionFilter.includes(region)}
					<li>
						<Button
							type="button"
							variant={active ? 'default' : 'outline'}
							aria-pressed={active}
							onclick={() => (regionFilter = toggleBodyRegion(regionFilter, region))}
							class="min-h-11 px-3 text-base"
						>
							{regionLabel(region)}
						</Button>
					</li>
				{/each}
			</ul>
		</fieldset>

		<fieldset class="mt-5">
			<legend class="text-base font-medium">Equipment</legend>
			<ul class="mt-3 flex list-none flex-wrap gap-2 p-0">
				{#each Equipments as equipment (equipment)}
					{@const active = equipmentFilter.includes(equipment)}
					<li>
						<Button
							type="button"
							variant={active ? 'default' : 'outline'}
							aria-pressed={active}
							onclick={() => (equipmentFilter = toggleEquipment(equipmentFilter, equipment))}
							class="min-h-11 px-3 text-base"
						>
							{equipmentLabel(equipment)}
						</Button>
					</li>
				{/each}
			</ul>
		</fieldset>

		{#if status === 'ready'}
			<div class="mt-5 flex flex-wrap items-center gap-3 border-t border-border pt-4">
				<p class="text-base font-medium" role="status" aria-live="polite">
					{results.length}
					{results.length === 1 ? 'exercise' : 'exercises'}
					{hasActiveFilters ? 'match these filters' : 'in the library'}
				</p>
				{#if hasActiveFilters}
					<Button
						type="button"
						variant="outline"
						onclick={clearFilters}
						class="min-h-11 px-4 text-base"
					>
						<X aria-hidden="true" />
						Clear filters
					</Button>
				{/if}
			</div>
		{/if}
	</div>

	{#if status === 'loading'}
		<div aria-busy="true" aria-label="Loading exercises" class="mt-6">
			<p class="text-base text-muted-foreground">Loading exercises…</p>
			<div class="mt-4 space-y-3" aria-hidden="true">
				<div class="h-24 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
				<div class="h-24 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
				<div class="h-24 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
			</div>
		</div>
	{:else if status === 'error'}
		<Card.Root class="mt-6 w-full" role="alert">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">
					Exercises could not be loaded
				</Card.Title>
				<Card.Description class="text-base">
					The exercise catalogue on this device did not pass its check. {catalogueError ?? ''}
				</Card.Description>
			</Card.Header>
			<Card.Footer>
				<Button href="/train" variant="outline" class="min-h-11 px-4 text-base">
					Open Train
				</Button>
			</Card.Footer>
		</Card.Root>
	{:else if results.length === 0}
		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">
					No exercises match those filters
				</Card.Title>
				<Card.Description class="text-base">
					Try a shorter search or fewer muscle and equipment picks.
				</Card.Description>
			</Card.Header>
			{#if hasActiveFilters}
				<Card.Footer>
					<Button type="button" onclick={clearFilters} class="min-h-11 px-4 text-base">
						Clear filters
					</Button>
				</Card.Footer>
			{/if}
		</Card.Root>
	{:else}
		<ul class="mt-6 list-none space-y-3 p-0" aria-label="Exercises in the library">
			{#each results as exercise (exercise.id)}
				<li class="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3">
					<a
						href={catalogueEntryHref(exercise)}
						id={'library-exercise-' + exercise.id}
						aria-label={'View ' + exercise.name + ' details'}
						onclick={(event) => openExercise(event, exercise)}
						class="flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
					>
						<ExerciseArt
							artId={exercise.artId}
							name={exercise.name}
							boxClass="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground"
							imgClass="size-16"
						/>
						<div class="min-w-0 flex-1 basis-44">
							<h2 class="line-clamp-2 text-base font-semibold leading-snug">{exercise.name}</h2>
							<p class="mt-1 text-sm leading-snug text-muted-foreground">
								Primary: {exercise.primaryMuscles.map(regionLabel).join(', ')}
								{#if exercise.secondaryMuscles.length > 0}
									· Also: {exercise.secondaryMuscles.map(regionLabel).join(', ')}
								{/if}
							</p>
							<div class="mt-2">
								<Badge variant="secondary">{equipmentLabel(exercise.equipment)}</Badge>
							</div>
						</div>
					</a>
					{#if wgerEnabled}
						<div class="basis-full">
							<Button
								type="button"
								variant="outline"
								aria-expanded={wgerExercise?.id === exercise.id}
								onclick={() =>
									(wgerExercise = wgerExercise?.id === exercise.id ? null : exercise)}
								class="min-h-11 px-3 text-base"
							>
								<Image aria-hidden="true" /> wger media
							</Button>
						</div>
						{#if wgerExercise?.id === exercise.id}
							<div class="basis-full">
								<WgerMediaSection exerciseName={exercise.name} openByDefault />
							</div>
						{/if}
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</div>
