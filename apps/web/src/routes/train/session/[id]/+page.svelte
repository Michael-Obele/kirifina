<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { ArrowLeft, Copy, Flag, Plus, Trash } from '@lucide/svelte';
	import {
		SetTypes,
		type ExerciseCatalogueEntry,
		type SetType,
		type Workout,
		type WorkoutSet
	} from '@kirifina/shared';
	import RestTimer from '$lib/components/rest-timer.svelte';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button, buttonVariants } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Checkbox } from '$lib/components/ui/checkbox/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import * as NativeSelect from '$lib/components/ui/native-select/index.js';
	import { loadCatalogue } from '$lib/catalogue/data';
	import { equipmentLabel, regionLabel } from '$lib/catalogue/filter';
	import { sets as setsRepo, workouts as workoutsRepo } from '$lib/data/repository';
	import {
		applyEffort,
		bumpSetVersion,
		bumpWorkoutVersion,
		canFinishWorkout,
		completedSetCount,
		duplicateSourceFor,
		effortModeForSet,
		formatDurationSec,
		formatKg,
		groupSetsByExercise,
		insertSetAfter,
		nextOrder,
		parseNullableIntegerInput,
		parseNullableNumberInput,
		plannedSetFrom,
		sessionVolumeKg,
		setTypeLabel,
		validateWorkoutSet,
		type EffortMode
	} from '$lib/session/session';
	import { DEFAULT_REST_SEC, clampRestDurationSec } from '$lib/session/rest-timer';

	type SessionStatus = 'loading' | 'ready' | 'not-found' | 'error';
	type NumericField = 'reps' | 'loadKg' | 'restSec';

	const workoutId = $derived(page.params.id ?? '');

	let status = $state<SessionStatus>('loading');
	let workout = $state<Workout | null>(null);
	let allSets = $state<WorkoutSet[]>([]);
	let catalogueById = $state.raw(new Map<string, ExerciseCatalogueEntry>());
	let errorMessage = $state<string | null>(null);
	let saveError = $state<string | null>(null);
	let rowErrors = $state<Record<string, string>>({});
	let finishing = $state(false);
	let showNoCompletedConfirm = $state(false);
	let nowMs = $state(Date.now());

	let restDurationSec = $state(DEFAULT_REST_SEC);
	let restEndsAt = $state<number | null>(null);
	let restPausedRemainingSec = $state<number | null>(null);
	let restNotifiedEndsAt = $state<number | null>(null);
	let soundEnabled = $state(true);
	let vibrationEnabled = $state(false);

	const readOnly = $derived(workout !== null && workout.finishedAt !== null);
	const groups = $derived(groupSetsByExercise(allSets));
	const exerciseCount = $derived(groups.length);
	const completedCount = $derived(completedSetCount(allSets));
	const volumeKg = $derived(sessionVolumeKg(allSets));
	const canFinishCleanly = $derived(canFinishWorkout(allSets));
	const elapsedSec = $derived.by(() => {
		if (workout === null) return 0;
		if (workout.finishedAt !== null) {
			const start = Date.parse(workout.createdAt);
			const end = Date.parse(workout.finishedAt);
			if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
			return Math.max(0, Math.floor((end - start) / 1000));
		}
		const start = Date.parse(workout.createdAt);
		if (!Number.isFinite(start)) return 0;
		return Math.max(0, Math.floor((nowMs - start) / 1000));
	});
	const formattedDate = $derived.by(() => {
		if (workout === null) return '';
		const parsed = new Date(workout.date + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return workout.date;
		return new Intl.DateTimeFormat(undefined, { dateStyle: 'full' }).format(parsed);
	});

	function restStorageKey(id: string): string {
		return 'kirifina:rest-timer:' + id;
	}

	function loadRestState(id: string): void {
		restDurationSec = DEFAULT_REST_SEC;
		restEndsAt = null;
		restPausedRemainingSec = null;
		restNotifiedEndsAt = null;
		try {
			const raw = window.localStorage.getItem(restStorageKey(id));
			if (raw) {
				const parsed = JSON.parse(raw) as Record<string, unknown>;
				if (typeof parsed.durationSec === 'number') {
					restDurationSec = clampRestDurationSec(parsed.durationSec);
				}
				if (typeof parsed.endsAt === 'number' && Number.isFinite(parsed.endsAt)) {
					restEndsAt = parsed.endsAt;
				}
				if (typeof parsed.pausedRemainingSec === 'number') {
					restPausedRemainingSec = parsed.pausedRemainingSec;
				}
				if (typeof parsed.notifiedEndsAt === 'number') {
					restNotifiedEndsAt = parsed.notifiedEndsAt;
				}
			}
			const sound = window.localStorage.getItem('kirifina:rest-sound');
			if (sound !== null) soundEnabled = sound === 'true';
			const vibrate = window.localStorage.getItem('kirifina:rest-vibrate');
			if (vibrate !== null) vibrationEnabled = vibrate === 'true';
		} catch {
			// Storage unavailable: timer still works from in-memory state.
		}
	}

	// Persist the wall-clock rest target so a killed process resumes correctly.
	$effect(() => {
		const id = workout?.id;
		const duration = restDurationSec;
		const endsAt = restEndsAt;
		const paused = restPausedRemainingSec;
		const notified = restNotifiedEndsAt;
		const sound = soundEnabled;
		const vibrate = vibrationEnabled;
		if (!id) return;
		try {
			window.localStorage.setItem(
				restStorageKey(id),
				JSON.stringify({
					durationSec: duration,
					endsAt,
					pausedRemainingSec: paused,
					notifiedEndsAt: notified
				})
			);
			window.localStorage.setItem('kirifina:rest-sound', String(sound));
			window.localStorage.setItem('kirifina:rest-vibrate', String(vibrate));
		} catch {
			// Ignore: logging never blocks on timer storage.
		}
	});

	// Tick elapsed time once a second while the workout is live.
	$effect(() => {
		if (status !== 'ready' || workout === null || workout.finishedAt !== null) return;
		nowMs = Date.now();
		const interval = window.setInterval(() => {
			nowMs = Date.now();
		}, 1000);
		return () => window.clearInterval(interval);
	});

	async function loadSession(id: string): Promise<void> {
		status = 'loading';
		errorMessage = null;
		saveError = null;
		rowErrors = {};
		workout = null;
		allSets = [];
		restEndsAt = null;
		restPausedRemainingSec = null;
		restNotifiedEndsAt = null;
		try {
			catalogueById = new Map(loadCatalogue().map((entry) => [entry.id, entry]));
			const record = await workoutsRepo.get(id);
			if (record === null) {
				status = 'not-found';
				return;
			}
			const setResult = await setsRepo.list();
			workout = record;
			allSets = setResult.records
				.filter((set) => set.workoutId === id)
				.sort((a, b) => a.order - b.order);
			nowMs = Date.now();
			loadRestState(id);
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

	function setRowError(setId: string, field: string, message: string | null): void {
		const key = setId + ':' + field;
		const next = { ...rowErrors };
		if (message === null) delete next[key];
		else next[key] = message;
		rowErrors = next;
	}

	function rowError(setId: string, field: string): string | undefined {
		return rowErrors[setId + ':' + field];
	}

	function describeSaveError(cause: unknown): string {
		return cause instanceof Error ? cause.message : String(cause);
	}

	/** Optimistic persist: the row updates on tap, the repository write follows.
	 * Returns false (and rolls back) when the device write fails. */
	async function persistSet(candidate: WorkoutSet, previous: WorkoutSet): Promise<boolean> {
		const checked = validateWorkoutSet(candidate);
		if (!checked.success) {
			saveError = 'That set could not be saved: ' + checked.issues.join('; ');
			return false;
		}
		allSets = allSets.map((set) => (set.id === candidate.id ? checked.data : set));
		try {
			const saved = await setsRepo.put(checked.data);
			allSets = allSets.map((set) => (set.id === saved.id ? saved : set));
			saveError = null;
			return true;
		} catch (cause) {
			allSets = allSets.map((set) => (set.id === previous.id ? previous : set));
			saveError = 'Could not save on this device. Your last saved values are still shown. ' + describeSaveError(cause);
			return false;
		}
	}

	async function persistRows(rowsToSave: WorkoutSet[]): Promise<boolean> {
		try {
			for (const row of rowsToSave) {
				const checked = validateWorkoutSet(row);
				if (!checked.success) throw new Error(checked.issues.join('; '));
				await setsRepo.put(checked.data);
			}
			return true;
		} catch (cause) {
			saveError = 'Could not save on this device. Reloading the saved workout. ' + describeSaveError(cause);
			if (workout) await loadSession(workout.id);
			return false;
		}
	}

	function onNumericField(event: Event, set: WorkoutSet, field: NumericField): void {
		const target = event.currentTarget as HTMLInputElement;
		const raw = target.value;
		const label = field === 'reps' ? 'Reps' : field === 'loadKg' ? 'Load' : 'Rest';
		const parsed =
			field === 'loadKg'
				? parseNullableNumberInput(raw, label, { min: 0 })
				: parseNullableIntegerInput(raw, label, { min: 0 });
		if (!parsed.ok) {
			setRowError(set.id, field, parsed.message);
			target.value = set[field] === null ? '' : String(set[field]);
			return;
		}
		setRowError(set.id, field, null);
		if (parsed.value === set[field]) return;
		const candidate = bumpSetVersion({ ...set, [field]: parsed.value }, new Date().toISOString());
		void persistSet(candidate, set);
	}

	function onSetTypeChange(event: Event, set: WorkoutSet): void {
		const target = event.currentTarget as HTMLSelectElement;
		const value = target.value as SetType;
		if (!SetTypes.includes(value)) {
			target.value = set.setType;
			setRowError(set.id, 'setType', 'Choose a set type.');
			return;
		}
		setRowError(set.id, 'setType', null);
		if (value === set.setType) return;
		void persistSet(bumpSetVersion({ ...set, setType: value }, new Date().toISOString()), set);
	}

	function setEffortMode(set: WorkoutSet, mode: EffortMode): void {
		if (effortModeForSet(set) === mode && set.rpe !== null === (mode === 'rpe')) return;
		const candidate = bumpSetVersion(applyEffort(set, mode, null), new Date().toISOString());
		void persistSet(candidate, set);
	}

	function onEffortChange(event: Event, set: WorkoutSet): void {
		const target = event.currentTarget as HTMLInputElement;
		const mode = effortModeForSet(set);
		const label = mode === 'rpe' ? 'RPE' : 'RIR';
		const parsed = parseNullableNumberInput(target.value, label, {
			min: mode === 'rpe' ? 1 : 0,
			max: mode === 'rpe' ? 10 : undefined
		});
		if (!parsed.ok) {
			setRowError(set.id, 'effort', parsed.message);
			const current = mode === 'rpe' ? set.rpe : set.rir;
			target.value = current === null ? '' : String(current);
			return;
		}
		setRowError(set.id, 'effort', null);
		const candidate = bumpSetVersion(applyEffort(set, mode, parsed.value), new Date().toISOString());
		void persistSet(candidate, set);
	}

	function onCompletedChange(checked: boolean, set: WorkoutSet): void {
		const candidate = bumpSetVersion({ ...set, completed: checked }, new Date().toISOString());
		void persistSet(candidate, set).then((saved) => {
			if (!saved || !checked) return;
			const duration = candidate.restSec ?? restDurationSec;
			if (duration > 0) {
				const now = Date.now();
				restDurationSec = clampRestDurationSec(duration);
				restEndsAt = now + clampRestDurationSec(duration) * 1000;
				restPausedRemainingSec = null;
				restNotifiedEndsAt = null;
			}
		});
	}

	async function addSetForExercise(exerciseId: string, groupSets: WorkoutSet[]): Promise<void> {
		if (readOnly || workout === null) return;
		const source = groupSets[groupSets.length - 1];
		const nowIso = new Date().toISOString();
		const fresh: WorkoutSet = {
			id: crypto.randomUUID(),
			version: 1,
			createdAt: nowIso,
			updatedAt: nowIso,
			deletedAt: null,
			workoutId: workout.id,
			exerciseId,
			order: nextOrder(allSets),
			setType: source?.setType ?? 'working',
			reps: null,
			loadKg: null,
			durationSec: null,
			rpe: null,
			rir: null,
			restSec: source?.restSec ?? null,
			completed: false
		};
		const checked = validateWorkoutSet(fresh);
		if (!checked.success) {
			saveError = 'New set could not be created: ' + checked.issues.join('; ');
			return;
		}
		allSets = [...allSets, checked.data].sort((a, b) => a.order - b.order);
		try {
			await setsRepo.put(checked.data);
			saveError = null;
		} catch (cause) {
			await loadSession(workout.id);
			saveError = 'New set could not be saved on this device. ' + describeSaveError(cause);
		}
	}

	async function duplicatePreviousSet(current: WorkoutSet, groupSets: WorkoutSet[]): Promise<void> {
		if (readOnly) return;
		const source = duplicateSourceFor(groupSets, current.id);
		if (!source) return;
		const nowIso = new Date().toISOString();
		const fresh = plannedSetFrom(source, {
			id: crypto.randomUUID(),
			nowIso,
			order: -1
		});
		const renumbered = insertSetAfter(allSets, source.id, fresh);
		const byId = new Map(allSets.map((set) => [set.id, set]));
		const prepared = renumbered.map((row) => {
			if (row.id === fresh.id) {
				return { ...row, order: renumbered.findIndex((r) => r.id === row.id) };
			}
			const original = byId.get(row.id);
			if (original && original.order !== row.order) return bumpSetVersion(row, nowIso);
			return row;
		});
		allSets = prepared;
		await persistRows(prepared.filter((row) => row.id === fresh.id || byId.get(row.id)?.order !== row.order));
	}

	async function deleteSet(set: WorkoutSet): Promise<void> {
		if (readOnly) return;
		const previous = allSets;
		allSets = allSets.filter((row) => row.id !== set.id);
		try {
			await setsRepo.delete(set.id);
			saveError = null;
		} catch (cause) {
			allSets = previous;
			saveError = 'Set could not be deleted on this device. ' + describeSaveError(cause);
		}
	}

	async function finishWorkout(): Promise<void> {
		if (workout === null || readOnly || finishing) return;
		finishing = true;
		showNoCompletedConfirm = false;
		saveError = null;
		const nowIso = new Date().toISOString();
		const candidate = bumpWorkoutVersion({ ...workout, finishedAt: nowIso }, nowIso);
		try {
			await workoutsRepo.put(candidate);
			try {
				window.localStorage.removeItem(restStorageKey(workout.id));
			} catch {
				// Storage cleanup is optional.
			}
			await goto('/history');
		} catch (cause) {
			finishing = false;
			saveError = 'Workout could not be finished on this device. Nothing was lost; try again. ' + describeSaveError(cause);
		}
	}

	function onFinishClick(): void {
		if (workout === null || readOnly || finishing) return;
		if (!canFinishCleanly) {
			showNoCompletedConfirm = true;
			return;
		}
		void finishWorkout();
	}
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
					<ArrowLeft aria-hidden="true" /> Back to Train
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
				<Button href="/train" class="min-h-11 w-full px-4 text-base sm:w-auto">Plan a workout in Train</Button>
				<Button href="/" variant="outline" class="min-h-11 w-full px-4 text-base sm:w-auto">Go to Today</Button>
			</Card.Footer>
		</Card.Root>
	{:else}
		<div class="flex flex-wrap items-start justify-between gap-4">
			<div class="min-w-0 flex-1 basis-64">
				<h1
					title={workout.title}
					class="mt-2 truncate font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl"
				>
					{workout.title || 'Workout'}
				</h1>
				<p class="mt-3 text-base text-muted-foreground" aria-label="Workout date {formattedDate}">
					{formattedDate} · {exerciseCount}
					{exerciseCount === 1 ? 'exercise' : 'exercises'} ·
					<span class="tabular-nums">{formatDurationSec(elapsedSec)}</span>
					{readOnly ? 'total' : 'elapsed'}
				</p>
				{#if workout.notes}
					<p class="mt-2 max-w-prose text-base leading-relaxed text-muted-foreground">{workout.notes}</p>
				{/if}
			</div>
			<div class="flex shrink-0 flex-col gap-2">
				{#if readOnly}
					<Badge variant="secondary" class="min-h-11 items-center px-4 text-base">Finished</Badge>
					<Button href="/history" variant="outline" class="min-h-11 px-4 text-base">
						<ArrowLeft aria-hidden="true" /> History
					</Button>
				{:else}
					<Button
						type="button"
						disabled={finishing}
						onclick={onFinishClick}
						class="min-h-11 min-w-11 px-5 text-base"
					>
						<Flag aria-hidden="true" />
						{finishing ? 'Finishing…' : 'Finish workout'}
					</Button>
					<Button href="/history" variant="outline" class="min-h-11 px-4 text-base">
						<ArrowLeft aria-hidden="true" /> History
					</Button>
				{/if}
			</div>
		</div>

		<dl class="mt-6 grid grid-cols-3 gap-2 sm:gap-3" aria-label="Workout totals">
			<div class="rounded-lg border border-border bg-card px-3 py-3">
				<dt class="text-sm font-medium text-muted-foreground">Exercises</dt>
				<dd class="mt-1 font-heading text-2xl font-semibold tabular-nums leading-none">{exerciseCount}</dd>
			</div>
			<div class="rounded-lg border border-border bg-card px-3 py-3">
				<dt class="text-sm font-medium text-muted-foreground">Sets done</dt>
				<dd class="mt-1 font-heading text-2xl font-semibold tabular-nums leading-none">
					{completedCount}
					<span class="text-base font-medium text-muted-foreground">/ {allSets.length}</span>
				</dd>
			</div>
			<div class="rounded-lg border border-border bg-card px-3 py-3">
				<dt class="text-sm font-medium text-muted-foreground">Volume</dt>
				<dd class="mt-1 font-heading text-2xl font-semibold tabular-nums leading-none">
					{formatKg(volumeKg)}
					<span class="text-base font-medium text-muted-foreground">kg</span>
				</dd>
			</div>
		</dl>

		{#if saveError}
			<p role="alert" class="mt-4 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
				{saveError}
			</p>
		{/if}

		{#if readOnly}
			<p class="mt-4 rounded-lg border border-border bg-muted px-4 py-3 text-base" role="note">
				This workout is finished, so its sets are read-only. Repeating a workout starts a new
				session from History or Train.
			</p>
		{:else}
			<p class="mt-4 rounded-lg border border-border bg-muted px-4 py-3 text-base" role="note">
				Blank rows are planned sets from your picks. Fill in reps and load, mark a set complete,
				and it saves right away on this device.
			</p>
			<div class="mt-4">
				<RestTimer
					bind:durationSec={restDurationSec}
					bind:endsAt={restEndsAt}
					bind:pausedRemainingSec={restPausedRemainingSec}
					bind:notifiedEndsAt={restNotifiedEndsAt}
					bind:soundEnabled={soundEnabled}
					bind:vibrationEnabled={vibrationEnabled}
				/>
			</div>
		{/if}

		{#if groups.length === 0}
			<Card.Root class="mt-6 w-full">
				<Card.Header>
					<Card.Title class="font-heading text-2xl uppercase tracking-wide">
						No sets in this workout
					</Card.Title>
					<Card.Description class="text-base">
						This workout was saved without sets. Start a new workout from the body map to pick
						exercises.
					</Card.Description>
				</Card.Header>
				<Card.Footer>
					<Button href="/train" class="min-h-11 w-full px-4 text-base sm:w-auto">Start from the body map</Button>
				</Card.Footer>
			</Card.Root>
		{:else}
			{#each groups as group (group.exerciseId)}
				{@const exercise = catalogueById.get(group.exerciseId)}
				<section aria-labelledby={'exercise-' + group.exerciseId + '-heading'} class="mt-8">
					<div class="flex flex-wrap items-center gap-3">
						{#if exercise}
							<div
								class="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground"
								aria-hidden="true"
							>
								<img
									src={'/art/' + exercise.artId + '/frame-1.svg'}
									alt=""
									loading="lazy"
									width="512"
									height="512"
									class="size-12"
								/>
							</div>
							<div class="min-w-0 flex-1 basis-52">
								<h2
									id={'exercise-' + group.exerciseId + '-heading'}
									title={exercise.name}
									class="truncate font-heading text-2xl font-semibold uppercase leading-tight tracking-wide"
								>
									{exercise.name}
								</h2>
								<p class="mt-1 text-sm leading-snug text-muted-foreground">
									Primary: {exercise.primaryMuscles.map(regionLabel).join(', ')}
								</p>
								<div class="mt-2">
									<Badge variant="secondary">{equipmentLabel(exercise.equipment)}</Badge>
								</div>
							</div>
						{:else}
							<div class="min-w-0 flex-1 basis-52">
								<h2
									id={'exercise-' + group.exerciseId + '-heading'}
									title={group.exerciseId}
									class="truncate font-heading text-2xl font-semibold uppercase leading-tight tracking-wide"
								>
									{group.exerciseId}
								</h2>
								<p class="mt-1 text-sm leading-snug text-muted-foreground">
									This exercise is no longer in the catalogue.
								</p>
							</div>
						{/if}
					</div>

					<ul class="mt-4 list-none space-y-3 p-0" aria-label={'Sets for ' + (exercise?.name ?? group.exerciseId)}>
						{#each group.sets as set, setIndex (set.id)}
							{@const effortMode = effortModeForSet(set)}
							{@const effortValue = effortMode === 'rpe' ? set.rpe : set.rir}
							<li class="rounded-lg border border-border bg-card p-3 sm:p-4">
								<div class="flex flex-wrap items-center gap-2">
									<h3 class="text-base font-semibold">Set {setIndex + 1}</h3>
									{#if set.completed}
										<Badge variant="secondary">Completed</Badge>
									{:else}
										<Badge variant="outline">Planned</Badge>
									{/if}
									{#if !readOnly}
										<div class="ml-auto flex gap-2">
											<Button
												type="button"
												variant="outline"
												aria-label={'Duplicate previous set for set ' + (setIndex + 1)}
												onclick={() => void duplicatePreviousSet(set, group.sets)}
												class="min-h-11 min-w-11 shrink-0 px-3 text-base"
											>
												<Copy aria-hidden="true" />
												<span class="hidden sm:inline">Duplicate previous</span>
											</Button>
											<Button
												type="button"
												variant="ghost"
												aria-label={'Delete set ' + (setIndex + 1)}
												onclick={() => void deleteSet(set)}
												class="min-h-11 min-w-11 shrink-0 px-3 text-base text-destructive"
											>
												<Trash aria-hidden="true" />
												<span class="hidden sm:inline">Delete</span>
											</Button>
										</div>
									{/if}
								</div>

								<div class="mt-3 flex min-h-11 items-center gap-3">
									<Checkbox
										id={'set-' + set.id + '-completed'}
										checked={set.completed}
										disabled={readOnly}
										onCheckedChange={(checked) => onCompletedChange(checked === true, set)}
										class="size-6 shrink-0"
									/>
									<Label for={'set-' + set.id + '-completed'} class="flex min-h-11 cursor-pointer items-center text-base">
										Completed — starts the rest timer
									</Label>
								</div>

								<div class="mt-3 grid grid-cols-2 gap-3">
									<div class="col-span-2 sm:col-span-1">
										<label for={'set-' + set.id + '-type'} class="text-base font-medium">Set type</label>
										<NativeSelect.Root
											id={'set-' + set.id + '-type'}
											value={set.setType}
											disabled={readOnly}
											onchange={(event: Event) => onSetTypeChange(event, set)}
											aria-invalid={rowError(set.id, 'setType') !== undefined}
											aria-describedby={rowError(set.id, 'setType') ? 'set-' + set.id + '-type-error' : undefined}
											class="mt-2 w-full"
										>
											{#each SetTypes as setType (setType)}
												<NativeSelect.Option value={setType}>{setTypeLabel(setType)}</NativeSelect.Option>
											{/each}
										</NativeSelect.Root>
										{#if rowError(set.id, 'setType')}
											<p id={'set-' + set.id + '-type-error'} role="alert" class="mt-2 text-sm leading-snug text-destructive">
												{rowError(set.id, 'setType')}
											</p>
										{/if}
									</div>

									<div>
										<label for={'set-' + set.id + '-reps'} class="text-base font-medium">Reps</label>
										<Input
											id={'set-' + set.id + '-reps'}
											type="number"
											inputmode="numeric"
											min={0}
											step={1}
											disabled={readOnly}
											value={set.reps ?? ''}
											onchange={(event: Event) => onNumericField(event, set, 'reps')}
											aria-invalid={rowError(set.id, 'reps') !== undefined}
											aria-describedby={rowError(set.id, 'reps') ? 'set-' + set.id + '-reps-error' : undefined}
											placeholder="—"
											class="mt-2 min-h-11 text-base tabular-nums md:text-base"
										/>
										{#if rowError(set.id, 'reps')}
											<p id={'set-' + set.id + '-reps-error'} role="alert" class="mt-2 text-sm leading-snug text-destructive">
												{rowError(set.id, 'reps')}
											</p>
										{/if}
									</div>

									<div>
										<label for={'set-' + set.id + '-load'} class="text-base font-medium">Load (kg)</label>
										<Input
											id={'set-' + set.id + '-load'}
											type="number"
											inputmode="decimal"
											min={0}
											step={0.5}
											disabled={readOnly}
											value={set.loadKg ?? ''}
											onchange={(event: Event) => onNumericField(event, set, 'loadKg')}
											aria-invalid={rowError(set.id, 'loadKg') !== undefined}
											aria-describedby={rowError(set.id, 'loadKg') ? 'set-' + set.id + '-load-error' : undefined}
											placeholder="—"
											class="mt-2 min-h-11 text-base tabular-nums md:text-base"
										/>
										{#if rowError(set.id, 'loadKg')}
											<p id={'set-' + set.id + '-load-error'} role="alert" class="mt-2 text-sm leading-snug text-destructive">
												{rowError(set.id, 'loadKg')}
											</p>
										{/if}
									</div>

									<div class="col-span-2 sm:col-span-1">
										<span id={'set-' + set.id + '-effort-label'} class="text-base font-medium">Effort</span>
										<div role="group" aria-labelledby={'set-' + set.id + '-effort-label'} class="mt-2 flex gap-2">
											<Button
												type="button"
												variant={effortMode === 'rpe' ? 'default' : 'outline'}
												disabled={readOnly}
												aria-pressed={effortMode === 'rpe'}
												onclick={() => setEffortMode(set, 'rpe')}
												class="min-h-11 min-w-11 flex-1 px-4 text-base"
											>
												RPE
											</Button>
											<Button
												type="button"
												variant={effortMode === 'rir' ? 'default' : 'outline'}
												disabled={readOnly}
												aria-pressed={effortMode === 'rir'}
												onclick={() => setEffortMode(set, 'rir')}
												class="min-h-11 min-w-11 flex-1 px-4 text-base"
											>
												RIR
											</Button>
										</div>
										<label for={'set-' + set.id + '-effort'} class="sr-only">
											{effortMode === 'rpe' ? 'RPE from 1 to 10' : 'RIR, reps in reserve'}
										</label>
										<Input
											id={'set-' + set.id + '-effort'}
											type="number"
											inputmode="decimal"
											min={effortMode === 'rpe' ? 1 : 0}
											max={effortMode === 'rpe' ? 10 : undefined}
											step={0.5}
											disabled={readOnly}
											value={effortValue ?? ''}
											onchange={(event: Event) => onEffortChange(event, set)}
											aria-invalid={rowError(set.id, 'effort') !== undefined}
											aria-describedby={rowError(set.id, 'effort') ? 'set-' + set.id + '-effort-error' : 'set-' + set.id + '-effort-hint'}
											placeholder={effortMode === 'rpe' ? '1 to 10' : 'Reps in reserve'}
											class="mt-2 min-h-11 text-base tabular-nums md:text-base"
										/>
										{#if rowError(set.id, 'effort')}
											<p id={'set-' + set.id + '-effort-error'} role="alert" class="mt-2 text-sm leading-snug text-destructive">
												{rowError(set.id, 'effort')}
											</p>
										{:else}
											<p id={'set-' + set.id + '-effort-hint'} class="mt-2 text-sm leading-snug text-muted-foreground">
												{effortMode === 'rpe' ? 'RPE 1 (easy) to 10 (max).' : 'RIR 0 means no reps left.'}
											</p>
										{/if}
									</div>

									<div>
										<label for={'set-' + set.id + '-rest'} class="text-base font-medium">Rest (seconds)</label>
										<Input
											id={'set-' + set.id + '-rest'}
											type="number"
											inputmode="numeric"
											min={0}
											step={15}
											disabled={readOnly}
											value={set.restSec ?? ''}
											onchange={(event: Event) => onNumericField(event, set, 'restSec')}
											aria-invalid={rowError(set.id, 'restSec') !== undefined}
											aria-describedby={rowError(set.id, 'restSec') ? 'set-' + set.id + '-rest-error' : undefined}
											placeholder="90"
											class="mt-2 min-h-11 text-base tabular-nums md:text-base"
										/>
										{#if rowError(set.id, 'restSec')}
											<p id={'set-' + set.id + '-rest-error'} role="alert" class="mt-2 text-sm leading-snug text-destructive">
												{rowError(set.id, 'restSec')}
											</p>
										{/if}
									</div>
								</div>
							</li>
						{/each}
					</ul>

					{#if !readOnly}
						<Button
							type="button"
							variant="outline"
							onclick={() => void addSetForExercise(group.exerciseId, group.sets)}
							class="mt-3 min-h-11 w-full px-4 text-base sm:w-auto"
							aria-label={'Add a set for ' + (exercise?.name ?? group.exerciseId)}
						>
							<Plus aria-hidden="true" /> Add set
						</Button>
					{/if}
				</section>
			{/each}
		{/if}

		<div class="mt-8 flex flex-wrap gap-3">
			<Button href="/train" variant="outline" class="min-h-11 px-4 text-base">
				<ArrowLeft aria-hidden="true" /> Back to Train
			</Button>
			{#if !readOnly}
				<Button type="button" disabled={finishing} onclick={onFinishClick} class="min-h-11 px-5 text-base">
					<Flag aria-hidden="true" /> {finishing ? 'Finishing…' : 'Finish workout'}
				</Button>
			{/if}
		</div>
	{/if}
</div>

<AlertDialog.Root bind:open={showNoCompletedConfirm}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Finish with no completed sets?</AlertDialog.Title>
			<AlertDialog.Description>
				No set is marked complete yet, so this workout will be saved to history with 0 sets done.
				You can finish now, or keep editing and complete a set first.
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel class={buttonVariants({ variant: 'outline' })}>Keep editing</AlertDialog.Cancel>
			<AlertDialog.Action class={buttonVariants({ variant: 'destructive' })} onclick={() => void finishWorkout()}>
				Finish anyway
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>