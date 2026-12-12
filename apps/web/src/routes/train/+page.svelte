<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount, tick } from 'svelte';
	import { ArrowLeft, ArrowRight, Check, Plus, RotateCcw, Search, X } from '@lucide/svelte';
	import { BodyRegions, Equipments, type BodyRegion, type Equipment, type ExerciseCatalogueEntry, type Workout, type WorkoutSet } from '@kirifina/shared';
	import BodyMap from '$lib/components/body-map.svelte';
	import ExerciseArt from '$lib/components/exercise-art.svelte';
	import WorkoutHistory from '$lib/components/workout-history.svelte';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Checkbox } from '$lib/components/ui/checkbox/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { ScrollArea } from '$lib/components/ui/scroll-area/index.js';
	import { loadCatalogue } from '$lib/catalogue/data';
	import {
		equipmentLabel,
		filterExercises,
		regionLabel,
		toggleBodyRegion,
		toggleEquipment,
		toggleExerciseId,
		exerciseMatchesRegions
	} from '$lib/catalogue/filter';
	import { capPickerResults, recentlyTrainedExercises } from '$lib/catalogue/picker';
	import { performanceSetsFrom, type PerformanceSet } from '$lib/routine/routine';
	import { withDatabaseTimeout } from '$lib/data/db-timeout';
	import { sets, workouts } from '$lib/data/repository';
	import { TRAIN_BUILDER_KEY, TrainUiStateSchema, uiState } from '$lib/data/ui-state';

	type Step = 'regions' | 'picker';
	type CatalogueStatus = 'loading' | 'ready' | 'error';

	/** Regions requested by link (Today's suggested focus passes
	 * ?regions=chest,shoulders,...). Invalid values are dropped, and a
	 * request wins over the restored builder pick below. */
	function regionsFromParam(raw: string | null): BodyRegion[] {
		if (raw === null || raw.length === 0) return [];
		const valid = new Set<string>(BodyRegions);
		const seen = new Set<BodyRegion>();
		const regions: BodyRegion[] = [];
		for (const part of raw.split(',')) {
			const value = part.trim().toLowerCase();
			if (valid.has(value) && !seen.has(value as BodyRegion)) {
				seen.add(value as BodyRegion);
				regions.push(value as BodyRegion);
			}
		}
		return regions;
	}

	function initialUrlRegions(): BodyRegion[] {
		return regionsFromParam(page.url.searchParams.get('regions'));
	}

	let lastAppliedRegionsParam: string | null = null;

	let step = $state<Step>('regions');
	let selectedRegions = $state<BodyRegion[]>(initialUrlRegions());
	let selectedExerciseIds = $state<string[]>([]);
	let query = $state('');
	let equipmentFilter = $state<Equipment[]>([]);
	// Persisted builder state (ui-state.ts): hydrated once on mount, then
	// every change writes through. The flag keeps defaults from
	// overwriting the stored copy before hydration lands.
	let builderUiHydrated = $state(false);

	let catalogue = $state<ExerciseCatalogueEntry[]>([]);
	let trainedHistory = $state.raw<PerformanceSet[]>([]);
	let catalogueStatus = $state<CatalogueStatus>('loading');
	let catalogueError = $state<string | null>(null);

	type StartAttempt = {
		signature: string;
		workout: Workout;
		workoutSets: WorkoutSet[];
	};

	let starting = $state(false);
	let pendingStart = $state<StartAttempt | null>(null);
	let startError = $state<string | null>(null);
	let stepHeading = $state<HTMLHeadingElement | null>(null);
	let resultsViewport = $state<HTMLElement | null>(null);

	// The ScrollArea viewport is the keyboard-scrollable region: make it
	// focusable and labelled so arrow keys and screen readers can reach
	// the results list (the wrapper does not forward viewport props).
	$effect(() => {
		if (resultsViewport) {
			resultsViewport.tabIndex = 0;
			resultsViewport.setAttribute('role', 'region');
			resultsViewport.setAttribute('aria-label', 'Matching exercises');
		}
	});

	const results = $derived(
		catalogueStatus === 'ready'
			? filterExercises(catalogue, {
					regions: selectedRegions,
					query,
					equipment: equipmentFilter
				})
			: []
	);

	const selectedExercises = $derived(
		selectedExerciseIds
			.map((id) => catalogue.find((entry) => entry.id === id))
			.filter((entry): entry is ExerciseCatalogueEntry => entry !== undefined)
	);

	const selectedRegionSummary = $derived(
		selectedRegions.length === 0
			? 'No muscles selected yet.'
			: selectedRegions.length === 1
				? 'Selected: ' + regionLabel(selectedRegions[0])
				: 'Selected (' + selectedRegions.length + '): ' + selectedRegions.map(regionLabel).join(', ')
	);

	const canContinue = $derived(selectedRegions.length > 0);
	const canStart = $derived(selectedExerciseIds.length > 0 && !starting);
	const hasActiveFilters = $derived(query.trim().length > 0 || equipmentFilter.length > 0);
	const cappedResults = $derived(capPickerResults(results));
	const visibleResults = $derived(cappedResults.visible);
	// Recently trained exercises (finished workouts only) head the list
	// when no search or equipment filter is active, narrowed to the
	// muscles picked on the body-map step like every other result.
	const recentExercises = $derived.by(() => {
		if (hasActiveFilters || catalogueStatus !== 'ready') return [];
		const byId = new Map(catalogue.map((entry) => [entry.id, entry]));
		return recentlyTrainedExercises(trainedHistory, byId).filter((entry) =>
			exerciseMatchesRegions(entry, selectedRegions)
		);
	});

	function loadCatalogueData(): void {
		catalogueStatus = 'loading';
		catalogueError = null;
		try {
			catalogue = loadCatalogue();
			catalogueStatus = 'ready';
		} catch (cause) {
			catalogueStatus = 'error';
			catalogueError = cause instanceof Error ? cause.message : String(cause);
		}
	}

	/** Recently trained picks come from finished-workout history. The
	 * waits are bounded and a failure just leaves the section out: the
	 * picker itself must never hang or fail on history reads. */
	async function loadTrainedHistory(): Promise<void> {
		try {
			const [workoutResult, setResult] = await Promise.all([
				withDatabaseTimeout(workouts.list()),
				withDatabaseTimeout(sets.list())
			]);
			trainedHistory = performanceSetsFrom(workoutResult.records, setResult.records);
		} catch {
			trainedHistory = [];
		}
	}

	onMount(() => {
		loadCatalogueData();
		void loadTrainedHistory();
		void (async () => {
			try {
				const saved = await uiState.get(TRAIN_BUILDER_KEY, TrainUiStateSchema);
				if (saved !== null && initialUrlRegions().length === 0) {
					selectedRegions = saved.selectedRegions;
					selectedExerciseIds = saved.selectedExerciseIds;
					query = saved.query;
					equipmentFilter = saved.equipment;
					// The picker step is only reachable with a region pick.
					step = saved.step === 'picker' && saved.selectedRegions.length > 0 ? 'picker' : 'regions';
				}
			} catch {
				// Storage unavailable: start from the defaults above.
			} finally {
				builderUiHydrated = true;
			}
		})();
	});

	// A regions param arriving while mounted (Today's suggested-focus
	// link) replaces the pick once per distinct value; manual toggles
	// afterwards are untouched, and an absent param never clears them.
	$effect(() => {
		const raw = page.url.searchParams.get('regions');
		if (raw === null || raw === lastAppliedRegionsParam) return;
		lastAppliedRegionsParam = raw;
		const regions = regionsFromParam(raw);
		if (regions.length > 0) {
			selectedRegions = regions;
			step = 'regions';
		}
	});

	$effect(() => {
		const snapshot = {
			step,
			selectedRegions,
			selectedExerciseIds,
			query,
			equipment: equipmentFilter
		};
		if (!builderUiHydrated) return;
		void uiState.set(TRAIN_BUILDER_KEY, snapshot, TrainUiStateSchema).catch(() => undefined);
	});

	function captureStepHeading(node: HTMLHeadingElement) {
		stepHeading = node;
		return () => {
			if (stepHeading === node) stepHeading = null;
		};
	}

	async function focusStepHeading(): Promise<void> {
		await tick();
		stepHeading?.focus();
	}

	async function goToPicker(): Promise<void> {
		if (!canContinue) return;
		step = 'picker';
		await focusStepHeading();
	}

	async function goToRegions(): Promise<void> {
		step = 'regions';
		await focusStepHeading();
	}

	function clearSearchAndEquipment(): void {
		query = '';
		equipmentFilter = [];
	}

	function todayIsoDate(): string {
		const now = new Date();
		const month = String(now.getMonth() + 1).padStart(2, '0');
		const day = String(now.getDate()).padStart(2, '0');
		return now.getFullYear() + '-' + month + '-' + day;
	}

	function workoutTitle(): string {
		const labels = selectedRegions.map(regionLabel);
		if (labels.length === 0) return 'Workout';
		if (labels.length === 1) return labels[0] + ' workout';
		if (labels.length === 2) return labels[0] + ' and ' + labels[1] + ' workout';
		return labels[0] + ', ' + labels[1] + ' and ' + (labels.length - 2) + ' more workout';
	}

	/** Best-effort compensation for a half-written start: tombstone the sets
	 * already written and then the workout itself. The repository has no
	 * multi-store transaction, so this is how a failed start avoids leaving
	 * an orphan workout behind. Failures here are swallowed because the
	 * caller keeps the attempt and a retry reuses (and re-puts) the same ids. */
	async function discardStartAttempt(
		attempt: StartAttempt,
		setIds: readonly string[]
	): Promise<void> {
		for (const setId of setIds) {
			try {
				await sets.delete(setId);
			} catch {
				// Best-effort: the retry reuses this id, so a missed tombstone
				// is overwritten by the same set rather than duplicated.
			}
		}
		try {
			await workouts.delete(attempt.workout.id);
		} catch {
			// Best-effort for the same reason as above.
		}
	}

	async function startWorkout(): Promise<void> {
		if (!canStart) return;
		starting = true;
		startError = null;
		const signature = selectedRegions.join('|') + '::' + selectedExerciseIds.join('|');
		if (pendingStart !== null && pendingStart.signature !== signature) {
			await discardStartAttempt(
				pendingStart,
				pendingStart.workoutSets.map((set) => set.id)
			);
			pendingStart = null;
		}
		if (pendingStart === null) {
			const now = new Date().toISOString();
			const workout: Workout = {
				id: crypto.randomUUID(),
				version: 1,
				createdAt: now,
				updatedAt: now,
				deletedAt: null,
				date: todayIsoDate(),
				title: workoutTitle(),
				routineId: null,
				routineDayId: null,
				placeId: null,
				notes:
					'Started from the body map. Muscles: ' +
					selectedRegions.map(regionLabel).join(', ') +
					'.',
				finishedAt: null
			};
			const workoutSets: WorkoutSet[] = selectedExerciseIds.map((exerciseId, index) => ({
				id: crypto.randomUUID(),
				version: 1,
				createdAt: now,
				updatedAt: now,
				deletedAt: null,
				workoutId: workout.id,
				exerciseId,
				order: index,
				setType: 'working',
				reps: null,
				loadKg: null,
				durationSec: null,
				rpe: null,
				rir: null,
				restSec: null,
				completed: false
			}));
			pendingStart = { signature, workout, workoutSets };
		}
		const attempt = pendingStart;
		const writtenSetIds: string[] = [];
		try {
			await workouts.put(attempt.workout);
			for (const workoutSet of attempt.workoutSets) {
				await sets.put(workoutSet);
				writtenSetIds.push(workoutSet.id);
			}
			pendingStart = null;
			await goto('/train/session/' + attempt.workout.id);
		} catch (cause) {
			await discardStartAttempt(attempt, writtenSetIds);
			starting = false;
			startError =
				'The workout could not be saved on this device yet. ' +
				(cause instanceof Error ? cause.message : String(cause)) +
				' Nothing is lost and no half-saved workout was left behind: starting again reuses the same workout.';
		}
	}

</script>

<div class="w-full">
	<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">Train</p>
	<h1
		{@attach captureStepHeading}
		tabindex="-1"
		class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl"
	>
		{step === 'regions' ? 'Pick muscles to train' : 'Choose exercises'}
	</h1>

	{#if step === 'regions'}
		<p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">
			Tap muscles on the figure or in the list. You can pick more than one, and the exercises
			on the next step will match them.
		</p>

		<Card.Root class="mt-6 w-full">
			<Card.Content class="pt-6">
				<BodyMap
					selected={selectedRegions}
					onToggle={(region) => (selectedRegions = toggleBodyRegion(selectedRegions, region))}
				/>
				<p role="status" aria-live="polite" class="mt-6 text-base font-medium">
					{selectedRegionSummary}
				</p>
				<div class="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
					<Button
						type="button"
						size="lg"
						disabled={!canContinue}
						aria-describedby={canContinue ? undefined : 'continue-reason'}
						onclick={goToPicker}
						class="min-h-11 w-full px-5 text-base sm:w-auto"
					>
						Continue to exercises
						<ArrowRight aria-hidden="true" />
					</Button>
					{#if !canContinue}
						<p id="continue-reason" class="text-base text-muted-foreground">
							Select at least one muscle to continue.
						</p>
					{/if}
				</div>
			</Card.Content>
		</Card.Root>
	{:else}
		<p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">
			Exercises match your picked muscles as a primary or secondary muscle. Select at least one
			exercise to start the workout.
		</p>

		<div class="mt-6">
			<Button
				type="button"
				variant="outline"
				onclick={goToRegions}
				class="min-h-11 px-4 text-base"
			>
				<ArrowLeft aria-hidden="true" />
				Back to body map
			</Button>
			<p class="mt-3 text-base" role="status" aria-live="polite">{selectedRegionSummary}</p>
		</div>

		<div class="mt-6 rounded-xl border border-border bg-card">
			<div class="border-b border-border px-4 py-4 sm:px-6">
				<h2 class="font-heading text-2xl font-semibold uppercase tracking-wide">Find exercises</h2>
				<p class="mt-1 text-base text-muted-foreground">
					Search by name or alias, then narrow by equipment if you need to.
				</p>
				<div class="flex flex-col gap-2 sm:flex-row sm:items-end">
					<div class="min-w-0 flex-1">
						<label for="exercise-search" class="text-base font-medium">Search exercises</label>
						<div class="relative mt-2">
							<Search
								aria-hidden="true"
								class="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground"
							/>
							<Input
								id="exercise-search"
								type="search"
								bind:value={query}
								placeholder="Try bench, press-up or air squat"
								autocomplete="off"
								class="min-h-11 pl-11 pr-3 text-base md:text-base"
							/>
						</div>
						<p class="mt-2 text-sm leading-snug text-muted-foreground">
							Aliases include names other apps use for the same movement.
						</p>
					</div>
					{#if query.trim().length > 0}
						<Button
							type="button"
							variant="ghost"
							aria-label="Clear search"
							onclick={() => (query = '')}
							class="min-h-11 min-w-11 shrink-0"
						>
							<X aria-hidden="true" class="size-5" />
							<span class="sm:sr-only">Clear search</span>
						</Button>
					{/if}
				</div>

				{#if catalogueStatus === 'ready'}
					<div class="mt-3 flex flex-wrap items-center gap-3">
						<p class="text-base font-medium" role="status" aria-live="polite">
							{#if cappedResults.capped}
								Showing {cappedResults.visible.length} of {cappedResults.total} exercises
							{:else}
								{results.length}
								{results.length === 1 ? ' exercise found' : ' exercises found'}
							{/if}
						</p>
						{#if hasActiveFilters}
							<Button
								type="button"
								variant="outline"
								onclick={clearSearchAndEquipment}
								class="min-h-11 px-4 text-base"
							>
								Clear filters
							</Button>
						{/if}
					</div>
				{/if}

				<fieldset class="mt-5">
					<legend class="text-base font-medium">Equipment</legend>
					<p class="mt-1 text-sm leading-snug text-muted-foreground">
						Leave everything off to include all equipment.
					</p>
					<ul class="mt-3 grid list-none grid-cols-2 gap-2 p-0 sm:grid-cols-3 lg:grid-cols-5">
						{#each Equipments as equipment (equipment)}
							<li>
								<label
									class="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-background px-3 py-2 text-base"
								>
									<Checkbox
										id={'equipment-' + equipment}
										aria-label={equipmentLabel(equipment)}
										checked={equipmentFilter.includes(equipment)}
										onCheckedChange={() => {
											equipmentFilter = toggleEquipment(equipmentFilter, equipment);
										}}
										class="size-5 shrink-0"
									/>
									<span>{equipmentLabel(equipment)}</span>
								</label>
							</li>
						{/each}
					</ul>
				</fieldset>
			</div>

			<ScrollArea
				bind:viewportRef={resultsViewport}
				class="h-[60svh] w-full rounded-b-xl sm:h-[65svh]"
			>
			<div class="px-4 py-4 sm:px-6">
		{#if catalogueStatus === 'loading'}
			<div aria-busy="true" aria-label="Loading exercises" class="mt-6">
				<p class="text-base text-muted-foreground">Loading exercises…</p>
				<div class="mt-4 space-y-3" aria-hidden="true">
					<div class="h-24 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
					<div class="h-24 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
					<div class="h-24 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
				</div>
			</div>
		{:else if catalogueStatus === 'error'}
			<Card.Root class="mt-6 w-full" role="alert">
				<Card.Header>
					<Card.Title class="font-heading text-2xl uppercase tracking-wide">
						Exercises could not be loaded
					</Card.Title>
					<Card.Description class="text-base">
						The exercise catalogue on this device did not pass its check. {catalogueError ?? ''}
					</Card.Description>
				</Card.Header>
				<Card.Footer class="flex flex-col gap-3 sm:flex-row">
					<Button
						type="button"
						onclick={loadCatalogueData}
						class="min-h-11 w-full px-4 text-base sm:w-auto"
					>
						<RotateCcw aria-hidden="true" />
						Try loading again
					</Button>
					<Button
						type="button"
						variant="outline"
						onclick={goToRegions}
						class="min-h-11 w-full px-4 text-base sm:w-auto"
					>
						Back to body map
					</Button>
				</Card.Footer>
			</Card.Root>
		{:else}
			{#if results.length === 0}
				<Card.Root class="mt-4 w-full">
					<Card.Header>
						<Card.Title class="font-heading text-2xl uppercase tracking-wide">
							No exercises match those filters
						</Card.Title>
						<Card.Description class="text-base">
							Try clearing the search or choosing different equipment. Your muscle picks stay
							the same unless you change them on the body map.
						</Card.Description>
					</Card.Header>
					<Card.Footer class="flex flex-col gap-3 sm:flex-row">
						{#if hasActiveFilters}
							<Button
								type="button"
								onclick={clearSearchAndEquipment}
								class="min-h-11 w-full px-4 text-base sm:w-auto"
							>
								Clear search and equipment
							</Button>
						{/if}
						<Button
							type="button"
							variant="outline"
							onclick={goToRegions}
							class="min-h-11 w-full px-4 text-base sm:w-auto"
						>
							<ArrowLeft aria-hidden="true" />
							Change muscles
						</Button>
					</Card.Footer>
				</Card.Root>
			{:else}
				{#snippet exerciseRow(exercise: ExerciseCatalogueEntry)}
					{@const isPicked = selectedExerciseIds.includes(exercise.id)}
					<li class="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3">
						<ExerciseArt
							artId={exercise.artId}
							name={exercise.name}
							boxClass="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground"
							imgClass="size-16"
						/>
						<div class="min-w-0 flex-1 basis-44">
							<h4 title={exercise.name} class="line-clamp-2 text-base font-semibold leading-snug">
								{exercise.name}
							</h4>
							<p class="mt-1 text-sm leading-snug text-muted-foreground">
								Primary: {exercise.primaryMuscles.map(regionLabel).join(', ')}
							</p>
							<div class="mt-2">
								<Badge variant="secondary">{equipmentLabel(exercise.equipment)}</Badge>
							</div>
						</div>
						<Button
							type="button"
							variant={isPicked ? 'default' : 'outline'}
							aria-pressed={isPicked}
							aria-label={isPicked
								? 'Selected ' + exercise.name + ', activate to remove'
								: 'Select ' + exercise.name}
							onclick={() => {
								selectedExerciseIds = toggleExerciseId(selectedExerciseIds, exercise.id);
							}}
							class="min-h-11 min-w-11 shrink-0 gap-2 px-4 text-base"
						>
							{#if isPicked}
								<Check aria-hidden="true" />
								Selected
							{:else}
								<Plus aria-hidden="true" />
								Select
							{/if}
						</Button>
					</li>
				{/snippet}
				{#if recentExercises.length > 0}
					<h3 class="mt-4 font-heading text-base font-semibold uppercase tracking-wide">
						Recently trained
					</h3>
					<ul class="mt-3 list-none space-y-3 p-0" aria-label="Recently trained exercises">
						{#each recentExercises as exercise (exercise.id)}
							{@render exerciseRow(exercise)}
						{/each}
					</ul>
					<h3 class="mt-6 font-heading text-base font-semibold uppercase tracking-wide">
						All exercises
					</h3>
				{/if}
				<ul class="mt-4 list-none space-y-3 p-0" aria-label="Matching exercises">
					{#each visibleResults as exercise (exercise.id)}
						{@render exerciseRow(exercise)}
					{/each}
				</ul>
				{#if cappedResults.capped}
					<p class="mt-3 text-base text-muted-foreground">
						Showing {cappedResults.visible.length} of {cappedResults.total} exercises. Search
						by name or clear filters to see the rest.
					</p>
				{/if}
			{/if}
		{/if}
			</div>
		</ScrollArea>

		{#if catalogueStatus === 'ready'}
			<section
				aria-labelledby="workout-picks-heading"
				class="border-t border-border px-4 py-4 sm:px-6"
			>
				<h2 id="workout-picks-heading" class="font-heading text-2xl font-semibold uppercase tracking-wide">
					In your workout
				</h2>
				{#if selectedExercises.length === 0}
					<p class="mt-2 text-base text-muted-foreground">
						No exercises selected yet. Select at least one exercise above to start.
					</p>
				{:else}
					<ul class="mt-3 list-none space-y-2 p-0" aria-label="Exercises in your workout">
						{#each selectedExercises as exercise (exercise.id)}
							<li class="flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-3 py-1">
								<Check aria-hidden="true" class="size-5 shrink-0 text-primary-text" />
								<span title={exercise.name} class="min-w-0 flex-1 line-clamp-2 text-base">
									{exercise.name}
								</span>
								<Button
									type="button"
									variant="ghost"
									aria-label={'Remove ' + exercise.name + ' from workout'}
									onclick={() => {
										selectedExerciseIds = toggleExerciseId(selectedExerciseIds, exercise.id);
									}}
									class="min-h-11 min-w-11 shrink-0"
								>
									<X aria-hidden="true" class="size-5" />
								</Button>
							</li>
						{/each}
					</ul>
				{/if}

				{#if startError}
					<p role="alert" class="mt-4 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
						{startError}
					</p>
				{/if}

				<div class="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
					<Button
						type="button"
						size="lg"
						disabled={!canStart}
						aria-describedby={canStart ? undefined : 'start-reason'}
						onclick={startWorkout}
						class="min-h-11 w-full px-5 text-base sm:w-auto"
					>
						{starting ? 'Starting…' : 'Start workout'}
						{#if !starting}
							<ArrowRight aria-hidden="true" />
						{/if}
					</Button>
					{#if !canStart && !starting}
						<p id="start-reason" class="text-base text-muted-foreground">
							Select at least one exercise to start.
						</p>
					{/if}
				</div>
			</section>
		{/if}
		</div>
	{/if}

	<section aria-labelledby="train-history-heading" class="mt-10">
		<div class="flex flex-wrap items-center justify-between gap-3">
			<h2 id="train-history-heading" class="font-heading text-2xl font-semibold uppercase tracking-wide">
				History
			</h2>
			<Button href="/train/routines" variant="outline" class="min-h-11 px-4 text-base">Routines</Button>
			<Button href="/history" variant="outline" class="min-h-11 px-4 text-base">View all history</Button>
		</div>
		<p class="mt-2 max-w-prose text-base leading-relaxed text-muted-foreground">
			Finished workouts newest first. Open a past workout to read it, or resume one in progress.
		</p>
		<WorkoutHistory sectionHeadingLevel={3} />
	</section>
</div>
