<script lang="ts">
	import { goto } from '$app/navigation';
	import { tick } from 'svelte';
	import { page } from '$app/state';
	import { ArrowLeft, Check, ChevronLeft, ChevronRight, Copy, Flag, Plus, Trash } from '@lucide/svelte';
	import {
		SetTypes,
		type ExerciseCatalogueEntry,
		type SetType,
		type Workout,
		type WorkoutSet,
		type UnitsPreference
	} from '@kirifina/shared';
	import * as v from 'valibot';
	import ExerciseArt from '$lib/components/exercise-art.svelte';
	import RestTimer from '$lib/components/rest-timer.svelte';
	import WgerMediaSection from '$lib/wger/wger-media-section.svelte';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Checkbox } from '$lib/components/ui/checkbox/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import * as NativeSelect from '$lib/components/ui/native-select/index.js';
	import { loadCatalogue } from '$lib/catalogue/data';
	import { equipmentLabel, regionLabel } from '$lib/catalogue/filter';
	import {
		profiles as profilesRepo,
		sets as setsRepo,
		workouts as workoutsRepo,
		routines as routinesRepo,
		type CorruptRow
	} from '$lib/data/repository';
	import {
		SessionEffortModesSchema,
		sessionEffortModesKey,
		uiState
	} from '$lib/data/ui-state';
	import { resolveUnits } from '$lib/body/body';
	import {
		displayToCanonicalValue,
		displayWeightInputValue,
		displayWeightUnitLabel,
		formatDisplayWeight
	} from '$lib/body/units';
	import { mostRecentPerformance, parseRoutineProvenance, performanceSetsFrom } from '$lib/routine/routine';
	import {
		applyEffort,
		bumpSetVersion,
		bumpWorkoutVersion,
		canFinishWorkout,
		completedSetCount,
	corruptRowsForWorkout,
		duplicateSourceFor,
	elapsedSecBetween,
		effortModeForSet,
		formatDurationSec,
		groupSetsByExercise,
	exerciseProgress,
	firstPendingSet,
	isBlankPlannedSet,
	isExerciseComplete,
	nextPendingExerciseIndex,
		insertSetAfter,
		nextOrder,
		parseNullableIntegerInput,
		parseNullableNumberInput,
		plannedSetFrom,
	prefersDurationTracking,
	prefillValuesFrom,
	resolveEffortMode,
		sessionRecords,
	sessionVolumeKg,
		setTypeLabel,
		validateWorkoutSet,
		type EffortMode,
	type SessionRecord
	} from '$lib/session/session';
	import {
		DEFAULT_REST_SEC,
		clampRestDurationSec,
		parseStoredRestDuration
	} from '$lib/session/rest-timer';

	type SessionStatus = 'loading' | 'ready' | 'not-found' | 'error';
	type NumericField = 'reps' | 'loadKg' | 'durationSec' | 'restSec';
	type SummarySnapshot = {
		durationSec: number;
		volumeKg: number;
		completed: number;
		total: number;
		exercises: number;
		records: SessionRecord[];
	};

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
	let effortModes = $state<Record<string, EffortMode>>({});
	// Persisted per-set RPE/RIR choices (ui-state.ts), merged over the
	// seeded modes in loadSession; plain flag gating the persist effect
	// so a workout switch cannot save stale modes under the new id.
	let effortUiHydrated = false;
	let corruptSets = $state<CorruptRow[]>([]);
	let routineName = $state<string | null>(null);
	let unitsPreference = $state<UnitsPreference>('metric');
	let pendingWriteCount = $state(0);
	let showDeleteConfirm = $state(false);
	let pendingDeleteSet = $state<WorkoutSet | null>(null);
	let pendingDeleteExerciseId = $state('');
	let deleteSetIndex = $state(0);
	let deleteAnnouncement = $state('');
	let setAnnouncement = $state('');
	let currentExerciseId = $state<string | null>(null);
	let exerciseAnnouncement = $state('');
	let historyWorkouts = $state.raw<Workout[]>([]);
	let historySets = $state.raw<WorkoutSet[]>([]);
	let prefilledExerciseIds = $state<string[]>([]);
	let showSummary = $state(false);
	let summarySnapshot = $state<SummarySnapshot | null>(null);

	// Write coordination (not reactive): one chain per set so writes land in
	// order, the pending set so Finish can flush, and deleted ids so a late
	// write can never resurrect a tombstoned set.
	const writeChains = new Map<string, Promise<unknown>>();
	const pendingWrites = new Set<Promise<unknown>>();
	const deletedSetIds = new Set<string>();
	// A write that fails while a reload is flushing it is stale by the time
	// it settles, so persistSet cannot show the error itself: loadSession
	// picks this up (tagged with its workout) and re-raises it after reload.
	let deferredSaveError: { workoutId: string; message: string } | null = null;
	let loadGeneration = 0;
	let autoAdvanceTimer: number | null = null;
	let swipeStartX: number | null = null;
	let swipeStartY: number | null = null;
	const SET_DELETED = '__kirifina_set_deleted__';

	let restDurationSec = $state(DEFAULT_REST_SEC);
	let restEndsAt = $state<number | null>(null);
	let restPausedRemainingSec = $state<number | null>(null);
	let restNotifiedEndsAt = $state<number | null>(null);
	// The set that started the current rest, with the endsAt it produced.
	// RestTimer edits (manual start, pause/resume, duration restart) change
	// endsAt, so a later uncheck only cancels a rest that still matches both.
	let restStartedBySet = $state<{ setId: string; endsAt: number } | null>(null);
	let soundEnabled = $state(true);
	let vibrationEnabled = $state(false);
	// The rest length is a device preference; this gates its persist effect
	// until the stored value has been read, so defaults never overwrite it.
	let restHydrated = false;

	const readOnly = $derived(workout !== null && workout.finishedAt !== null);
	// While finishing, every set control is disabled so no edit or delete can
	// land after finishedAt (or fail on the page we are leaving).
	const controlsDisabled = $derived(readOnly || finishing);
	const groups = $derived(groupSetsByExercise(allSets));
	const currentIndex = $derived.by(() => {
		const index = groups.findIndex((group) => group.exerciseId === currentExerciseId);
		return index >= 0 ? index : 0;
	});
	const currentGroup = $derived(groups[currentIndex] ?? null);
	const currentExercise = $derived(
		currentGroup ? catalogueById.get(currentGroup.exerciseId) : undefined
	);
	const currentProgress = $derived(
		currentGroup ? exerciseProgress(currentGroup.sets) : { done: 0, total: 0 }
	);
	const firstPendingInCurrent = $derived(
		currentGroup ? firstPendingSet(currentGroup.sets) : undefined
	);
	// The next set to log has no reps/load/duration yet: completing it would
	// record an empty set, so Set done stays disabled until a value exists.
	const pendingIsBlank = $derived(
		firstPendingInCurrent !== undefined && isBlankPlannedSet(firstPendingInCurrent)
	);
	const nextPendingIndex = $derived(nextPendingExerciseIndex(groups, currentIndex));
	const performanceHistory = $derived(performanceSetsFrom(historyWorkouts, historySets));
	const exerciseCount = $derived(groups.length);
	const completedCount = $derived(completedSetCount(allSets));
	const volumeKg = $derived(sessionVolumeKg(allSets));
	const canFinishCleanly = $derived(canFinishWorkout(allSets));
	const loadUnit = $derived(displayWeightUnitLabel(unitsPreference));
	const isSaving = $derived(pendingWriteCount > 0);
	const hasCorruptSets = $derived(corruptSets.length > 0);
	const routineProvenance = $derived.by(() => {
		if (workout === null) return null;
		const parsed = parseRoutineProvenance(workout.notes);
		if (workout.routineId === null && parsed.dayName === null) return null;
		return { dayName: parsed.dayName, deload: parsed.deload };
	});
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

	const REST_DEFAULT_STORAGE_KEY = 'kirifina:rest-default';

	function loadRestState(id: string): void {
		restDurationSec = DEFAULT_REST_SEC;
		restEndsAt = null;
		restPausedRemainingSec = null;
		restNotifiedEndsAt = null;
		// A restored rest has no known owning set, so no uncheck cancels it.
		restStartedBySet = null;
		try {
			// The chosen rest length is a device preference (one key, not per
			// workout), so a reload or the next session keeps it.
			const storedDefault = parseStoredRestDuration(
				window.localStorage.getItem(REST_DEFAULT_STORAGE_KEY)
			);
			if (storedDefault !== null) restDurationSec = storedDefault;
			const raw = window.localStorage.getItem(restStorageKey(id));
			if (raw) {
				const parsed = JSON.parse(raw) as Record<string, unknown>;
				// Older records kept a per-workout copy; read it only to
				// migrate when no device default has been saved yet.
				if (storedDefault === null && typeof parsed.durationSec === 'number') {
					restDurationSec = clampRestDurationSec(parsed.durationSec);
				}
				if (typeof parsed.endsAt === 'number' && Number.isFinite(parsed.endsAt)) {
					restEndsAt = parsed.endsAt;
				}
				// Stored paused remainder is untrusted: validate it as a finite
				// non-negative number, then clamp it to [0, durationSec].
				const pausedParsed = v.safeParse(
					v.pipe(v.number(), v.finite(), v.minValue(0)),
					parsed.pausedRemainingSec
				);
				if (pausedParsed.success) {
					restPausedRemainingSec = Math.min(
						restDurationSec,
						Math.max(0, Math.round(pausedParsed.output))
					);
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
		restHydrated = true;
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
		if (!id || !restHydrated) return;
		try {
			window.localStorage.setItem(
				restStorageKey(id),
				JSON.stringify({
					endsAt,
					pausedRemainingSec: paused,
					notifiedEndsAt: notified
				})
			);
			// One device-wide key for the chosen rest length (see loadRestState).
			window.localStorage.setItem(REST_DEFAULT_STORAGE_KEY, String(duration));
			window.localStorage.setItem('kirifina:rest-sound', String(sound));
			window.localStorage.setItem('kirifina:rest-vibrate', String(vibrate));
		} catch {
			// Ignore: logging never blocks on timer storage.
		}
	});

	// Persist the focused exercise so a reload mid-session restores where
	// the user was (brief verify: reload mid-session restores position).
	$effect(() => {
		const id = workout?.id;
		const exerciseId = currentExerciseId;
		if (!id || !exerciseId) return;
		try {
			window.localStorage.setItem(currentExerciseStorageKey(id), exerciseId);
		} catch {
			// Ignore: position restore is a nicety, logging never blocks on it.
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

	function currentExerciseStorageKey(id: string): string {
		return 'kirifina:session-current-exercise:' + id;
	}

	function prefilledStorageKey(id: string): string {
		return 'kirifina:prefilled-exercises:' + id;
	}

	function readPrefilledIds(id: string): string[] {
		try {
			const raw = window.localStorage.getItem(prefilledStorageKey(id));
			if (!raw) return [];
			const parsed: unknown = JSON.parse(raw);
			return Array.isArray(parsed)
				? parsed.filter((value): value is string => typeof value === 'string')
				: [];
		} catch {
			return [];
		}
	}

	function markPrefilled(id: string, exerciseId: string): void {
		const next = readPrefilledIds(id);
		if (!next.includes(exerciseId)) next.push(exerciseId);
		prefilledExerciseIds = next;
		try {
			window.localStorage.setItem(prefilledStorageKey(id), JSON.stringify(next));
		} catch {
			// Storage unavailable: the note simply will not survive a reload.
		}
	}

	function exerciseNameFor(exerciseId: string): string {
		return catalogueById.get(exerciseId)?.name ?? exerciseId;
	}

	/** Move the focused exercise, announce it, and (by default) move focus
	 * to its heading so keyboard and screen-reader users land on the newly
	 * presented exercise instead of hunting for it. */
	async function goToExercise(
		index: number,
		options: { prefix?: string; focus?: boolean } = {}
	): Promise<void> {
		const group = groups[index];
		if (!group) return;
		currentExerciseId = group.exerciseId;
		const progress = exerciseProgress(group.sets);
		exerciseAnnouncement =
			(options.prefix ?? '') +
			'Exercise ' +
			(index + 1) +
			' of ' +
			groups.length +
			': ' +
			exerciseNameFor(group.exerciseId) +
			'. ' +
			progress.done +
			' of ' +
			progress.total +
			' sets done.';
		if (options.focus ?? true) {
			await tick();
			document.getElementById('exercise-' + group.exerciseId + '-heading')?.focus();
		}
	}

	function goToPreviousExercise(): void {
		if (currentIndex > 0) void goToExercise(currentIndex - 1);
	}

	function goToNextExercise(): void {
		if (currentIndex < groups.length - 1) void goToExercise(currentIndex + 1);
	}

	function goToNextPendingExercise(): void {
		if (nextPendingIndex >= 0) void goToExercise(nextPendingIndex);
	}

	function onSwipeStart(event: TouchEvent): void {
		const target = event.target as HTMLElement | null;
		if (target?.closest('input, select, textarea, button')) return;
		const touch = event.changedTouches[0];
		if (!touch) return;
		swipeStartX = touch.clientX;
		swipeStartY = touch.clientY;
	}

	function onSwipeEnd(event: TouchEvent): void {
		const startX = swipeStartX;
		const startY = swipeStartY;
		swipeStartX = null;
		swipeStartY = null;
		if (startX === null || startY === null) return;
		const touch = event.changedTouches[0];
		if (!touch) return;
		const deltaX = touch.clientX - startX;
		const deltaY = touch.clientY - startY;
		if (Math.abs(deltaX) < 60 || Math.abs(deltaY) >= Math.abs(deltaX)) return;
		if (deltaX < 0) goToNextExercise();
		else goToPreviousExercise();
	}

	/** "Last time: 8 reps @ 60 kg" for the focused exercise, from the most
	 * recent earlier finished workout. Empty when never performed. */
	function lastPerformanceText(exerciseId: string): string {
		const performance = mostRecentPerformance(performanceHistory, exerciseId);
		const source = performance.find((set) => set.setType === 'working') ?? performance[0];
		if (!source) return '';
		const parts: string[] = [];
		if (source.reps !== null && source.loadKg !== null) {
			parts.push(
				source.reps + ' reps @ ' + formatDisplayWeight(source.loadKg, unitsPreference) + ' ' + loadUnit
			);
		} else if (source.reps !== null) {
			parts.push(source.reps + ' reps');
		} else if (source.loadKg !== null) {
			parts.push(formatDisplayWeight(source.loadKg, unitsPreference) + ' ' + loadUnit);
		}
		if (source.durationSec !== null) parts.push(source.durationSec + ' seconds');
		return parts.length > 0 ? 'Last time: ' + parts.join(' · ') + '.' : '';
	}

	/** RestTimer fired: when the focused exercise is fully done, present the
	 * next pending exercise. Finishing is never automatic: when nothing is
	 * pending the morphing action offers Finish and the user chooses. */
	function onRestFinished(): void {
		if (readOnly || finishing || showSummary) return;
		if (!currentGroup || !isExerciseComplete(currentGroup.sets)) return;
		const next = nextPendingExerciseIndex(groups, currentIndex);
		if (next < 0) return;
		void goToExercise(next, { prefix: 'Rest finished. ' });
	}

	/** With the rest timer off (zero-length rest), a completed exercise
	 * advances shortly afterwards instead of waiting for a rest end that
	 * will never fire. Re-checked at fire time, so uncompleting a set or
	 * navigating away in between cancels the move. */
	function scheduleAutoAdvanceAfterCompletion(exerciseId: string): void {
		if (autoAdvanceTimer !== null) window.clearTimeout(autoAdvanceTimer);
		autoAdvanceTimer = window.setTimeout(() => {
			autoAdvanceTimer = null;
			if (readOnly || finishing || showSummary) return;
			if (currentExerciseId !== exerciseId) return;
			const currentGroups = groupSetsByExercise(allSets);
			const index = currentGroups.findIndex((group) => group.exerciseId === exerciseId);
			if (index < 0) return;
			const group = currentGroups[index];
			if (!group || !isExerciseComplete(group.sets)) return;
			const next = nextPendingExerciseIndex(currentGroups, index);
			if (next >= 0) void goToExercise(next, { prefix: 'Exercise complete. ' });
		}, 900);
	}

	async function loadSession(id: string): Promise<void> {
		const generation = ++loadGeneration;
		const isCurrent = () => generation === loadGeneration;
		const hadPendingWrites = pendingWrites.size > 0;
		// Flush in-flight writes before reloading, so the reload reads what
		// those writes saved instead of racing them. A newer load that starts
		// while we wait supersedes this one.
		const flushed = await flushPendingWrites();
		if (!isCurrent()) return;
		// A write failing during the flush reverts on reload, so its error
		// must survive the saveError reset below (the same way finishWorkout
		// honours the flush result): keep it and re-raise it once ready.
		const deferred = deferredSaveError;
		deferredSaveError = null;
		const flushSaveError =
			deferred?.workoutId === id
				? deferred.message
				: hadPendingWrites && !flushed
					? saveError
					: null;
		status = 'loading';
		errorMessage = null;
		saveError = null;
		rowErrors = {};
		workout = null;
		routineName = null;
		allSets = [];
		corruptSets = [];
		unitsPreference = 'metric';
		restEndsAt = null;
		restPausedRemainingSec = null;
		restNotifiedEndsAt = null;
		restStartedBySet = null;
		restHydrated = false;
		currentExerciseId = null;
		exerciseAnnouncement = '';
		historyWorkouts = [];
		historySets = [];
		prefilledExerciseIds = [];
		showSummary = false;
		summarySnapshot = null;
		effortUiHydrated = false;
		if (autoAdvanceTimer !== null) {
			window.clearTimeout(autoAdvanceTimer);
			autoAdvanceTimer = null;
		}
		try {
			catalogueById = new Map(loadCatalogue().map((entry) => [entry.id, entry]));
			const record = await workoutsRepo.get(id);
			if (!isCurrent()) return;
			if (record === null) {
				status = 'not-found';
				return;
			}
			const [setResult, profileResult] = await Promise.all([setsRepo.list(), profilesRepo.list()]);
			if (!isCurrent()) return;
			unitsPreference = resolveUnits(profileResult.records);
			workout = record;
			if (record.routineId !== null) {
				try {
					const routineRecord = await routinesRepo.get(record.routineId);
					if (!isCurrent()) return;
					routineName =
						routineRecord !== null && routineRecord.deletedAt === null ? routineRecord.name : null;
				} catch {
					routineName = null;
				}
			}
			allSets = setResult.records
				.filter((set) => set.workoutId === id)
				.sort((a, b) => a.order - b.order);
			corruptSets = corruptRowsForWorkout(setResult.corrupt, id);
			// Earlier finished workouts drive the last-time note, the first-set
			// prefill and the summary records. Best effort only: a history read
			// failing must never block opening this session.
			try {
				const historyResult = await workoutsRepo.list();
				if (!isCurrent()) return;
				historyWorkouts = historyResult.records.filter(
					(candidate) => candidate.id !== id && candidate.deletedAt === null
				);
				historySets = setResult.records.filter((set) => set.workoutId !== id);
			} catch {
				historyWorkouts = [];
				historySets = [];
			}
			seedEffortModes(allSets);
			try {
				const savedModes = await uiState.get(
					sessionEffortModesKey(id),
					SessionEffortModesSchema
				);
				if (!isCurrent()) return;
				if (savedModes !== null) {
					const merged = { ...effortModes };
					for (const set of allSets) {
						const mode = savedModes[set.id];
						if (mode) merged[set.id] = mode;
					}
					effortModes = merged;
				}
			} catch {
				// Storage unavailable: seeded modes from stored ratings stand.
			}
			effortUiHydrated = true;
			prefilledExerciseIds = readPrefilledIds(id);
			// Pre-fill each exercise's blank first set from its last completed
			// performance (reps/load/duration), persisted like any other edit.
			// The per-workout marker means a first set the user later cleared
			// is not refilled on the next reload. Finished workouts are
			// read-only, so they are never pre-filled.
			if (record.finishedAt === null) {
				const history = performanceSetsFrom(historyWorkouts, historySets);
				for (const group of groupSetsByExercise(allSets)) {
					if (!isCurrent()) return;
					if (prefilledExerciseIds.includes(group.exerciseId)) continue;
					const first = group.sets[0];
					if (!first || !isBlankPlannedSet(first)) continue;
					const performance = mostRecentPerformance(history, group.exerciseId);
					const source =
						performance.find((set) => set.setType === 'working') ?? performance[0];
					const values = source ? prefillValuesFrom(source) : null;
					if (!source || !values) continue;
					const candidate = bumpSetVersion(
						{ ...first, ...values },
						new Date().toISOString()
					);
					const saved = await persistSet(candidate, first);
					if (saved && isCurrent()) markPrefilled(id, group.exerciseId);
				}
			}
			// Restore the focused exercise: the saved position when it still
			// exists, else the first exercise with pending sets, else the first.
			{
				const loadedGroups = groupSetsByExercise(allSets);
				let restoredId: string | null = null;
				try {
					const stored = window.localStorage.getItem(currentExerciseStorageKey(id));
					if (stored && loadedGroups.some((group) => group.exerciseId === stored)) {
						restoredId = stored;
					}
				} catch {
					// Storage unavailable: fall through to the pending default.
				}
				if (restoredId === null) {
					const pending = loadedGroups.find((group) => !isExerciseComplete(group.sets));
					restoredId = pending?.exerciseId ?? loadedGroups[0]?.exerciseId ?? null;
				}
				currentExerciseId = restoredId;
			}
			nowMs = Date.now();
			loadRestState(id);
			status = 'ready';
			if (flushSaveError !== null) saveError = flushSaveError;
		} catch (cause) {
			if (!isCurrent()) return;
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

	/** Track a device write so Finish can wait for it and disable itself
	 * while one is in flight. */
	function trackWrite<T>(promise: Promise<T>): Promise<T> {
		pendingWrites.add(promise);
		pendingWriteCount += 1;
		const done = () => {
			pendingWrites.delete(promise);
			pendingWriteCount -= 1;
		};
		void promise.then(done, done);
		return promise;
	}

	/** Run write tasks for one set strictly in call order: a slower earlier
	 * put can no longer land after (and overwrite) a newer edit. */
	function enqueueSetWrite<T>(setId: string, task: () => Promise<T>): Promise<T> {
		const previous = writeChains.get(setId) ?? Promise.resolve();
		const run = previous.then(task, task);
		writeChains.set(setId, run);
		const cleanup = () => {
			if (writeChains.get(setId) === run) writeChains.delete(setId);
		};
		void run.then(cleanup, cleanup);
		return trackWrite(run);
	}

	/** Seed the per-set effort mode from any stored rating, once per set.
	 * Later toggles live in effortModes and are never re-derived from nulls. */
	function seedEffortModes(setsToSeed: readonly WorkoutSet[]): void {
		const next = { ...effortModes };
		let changed = false;
		for (const set of setsToSeed) {
			if (!(set.id in next)) {
				next[set.id] = effortModeForSet(set);
				changed = true;
			}
		}
		if (changed) effortModes = next;
	}

	function effortModeFor(set: WorkoutSet): EffortMode {
		return resolveEffortMode(set, effortModes[set.id]);
	}

	// Write through every effort-mode toggle (including rollbacks, which
	// reassign effortModes) once hydration has merged the stored choices.
	$effect(() => {
		const modes = { ...effortModes };
		const id = workout?.id;
		if (!effortUiHydrated || !id) return;
		void uiState
			.set(sessionEffortModesKey(id), modes, SessionEffortModesSchema)
			.catch(() => undefined);
	});

	/** Optimistic persist: the row updates on tap, the repository write follows
	 * serialized per set. A saved or rolled-back result is only applied while
	 * it is still the latest version on screen, so a stale completion cannot
	 * overwrite a newer edit or resurrect a deleted set. Returns false (and
	 * rolls back) when the device write fails. */
	async function persistSet(candidate: WorkoutSet, previous: WorkoutSet): Promise<boolean> {
		const generation = loadGeneration;
		if (deletedSetIds.has(candidate.id)) return false;
		const checked = validateWorkoutSet(candidate);
		if (!checked.success) {
			saveError = 'That set could not be saved: ' + checked.issues.join('; ');
			return false;
		}
		allSets = allSets.map((set) => (set.id === candidate.id ? checked.data : set));
		try {
			const saved = await enqueueSetWrite(candidate.id, async () => {
				if (deletedSetIds.has(candidate.id)) throw new Error(SET_DELETED);
				return setsRepo.put(checked.data);
			});
			// A reload superseded this completion: the reloaded state already
			// reflects the saved write, so do not mutate it from this stale
			// result. The write itself did land on the device.
			if (generation !== loadGeneration) return true;
			const stillLatest = allSets.some(
				(set) => set.id === saved.id && set.version === saved.version
			);
			if (stillLatest) {
				allSets = allSets.map((set) => (set.id === saved.id ? saved : set));
				saveError = null;
			}
			return true;
		} catch (cause) {
			if (deletedSetIds.has(candidate.id)) return false;
			const message =
				'Could not save on this device. Your last saved values are still shown. ' +
				describeSaveError(cause);
			// Reloaded state already reflects the last saved values; a stale
			// rollback would corrupt it, so leave it alone — but hand the error
			// to the reload (tagged with this workout) so a write failing during
			// its flush is not silently reverted by that reload.
			if (generation !== loadGeneration) {
				deferredSaveError = { workoutId: candidate.workoutId, message };
				return false;
			}
			allSets = allSets.map((set) =>
				set.id === previous.id && set.version === checked.data.version ? previous : set
			);
			saveError = message;
			return false;
		}
	}

	async function persistRows(rowsToSave: WorkoutSet[]): Promise<boolean> {
		try {
			for (const row of rowsToSave) {
				const checked = validateWorkoutSet(row);
				if (!checked.success) throw new Error(checked.issues.join('; '));
				if (deletedSetIds.has(row.id)) continue;
				await enqueueSetWrite(row.id, () => setsRepo.put(checked.data));
			}
			return true;
		} catch (cause) {
			const message =
				'Could not save on this device. Reloading the saved workout. ' +
				describeSaveError(cause);
			if (workout) await loadSession(workout.id);
			saveError = message;
			return false;
		}
	}

	function onNumericField(event: Event, set: WorkoutSet, field: NumericField): void {
		if (finishing) return;
		const target = event.currentTarget as HTMLInputElement;
		const raw = target.value;
		const label =
			field === 'reps'
				? 'Reps'
				: field === 'loadKg'
					? 'Load'
					: field === 'durationSec'
						? 'Duration'
						: 'Rest';
		const parsed =
			field === 'loadKg'
				? parseNullableNumberInput(raw, label, { min: 0 })
				: parseNullableIntegerInput(raw, label, { min: 0 });
		if (!parsed.ok) {
			setRowError(set.id, field, parsed.message);
			target.value =
				field === 'loadKg'
					? displayWeightInputValue(set.loadKg, unitsPreference)
					: set[field] === null
						? ''
						: String(set[field]);
			return;
		}
		setRowError(set.id, field, null);
		// Loads are typed in the reader units and stored as canonical kg.
		const canonicalValue =
			field === 'loadKg' && parsed.value !== null
				? displayToCanonicalValue('weight', parsed.value, unitsPreference)
				: parsed.value;
		if (canonicalValue === set[field]) return;
		const candidate = bumpSetVersion({ ...set, [field]: canonicalValue }, new Date().toISOString());
		void persistSet(candidate, set);
	}

	function onSetTypeChange(event: Event, set: WorkoutSet): void {
		if (finishing) return;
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
		if (finishing) return;
		const currentMode = effortModeFor(set);
		effortModes = { ...effortModes, [set.id]: mode };
		if (currentMode === mode) return;
		// Switching mode clears the other rating, so a set that actually holds
		// a rating in the old mode needs a write. A fresh set with no rating
		// either way needs none: its chosen mode is UI state only, and this
		// toggle must not bump its version.
		const hasRatingToClear = mode === 'rpe' ? set.rir !== null : set.rpe !== null;
		if (!hasRatingToClear) return;
		const candidate = bumpSetVersion(applyEffort(set, mode, null), new Date().toISOString());
		void persistSet(candidate, set).then((saved) => {
			// persistSet rolls back the set on failure; revert the mode too,
			// unless a newer toggle has since chosen a different mode.
			if (!saved && effortModes[set.id] === mode) {
				effortModes = { ...effortModes, [set.id]: currentMode };
			}
		});
	}

	function onEffortChange(event: Event, set: WorkoutSet): void {
		if (finishing) return;
		const target = event.currentTarget as HTMLInputElement;
		const mode = effortModeFor(set);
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
		const currentValue = mode === 'rpe' ? set.rpe : set.rir;
		if (parsed.value === currentValue) return;
		const candidate = bumpSetVersion(applyEffort(set, mode, parsed.value), new Date().toISOString());
		void persistSet(candidate, set);
	}

	function onCompletedChange(checked: boolean, set: WorkoutSet): void {
		if (finishing) return;
		// A blank set has nothing to log: completing it would record a 0-rep,
		// 0-load set and start a rest for no work. The row hint and the Set
		// done button say what to fill in first.
		if (checked && isBlankPlannedSet(set)) {
			setAnnouncement = 'Enter reps, load or duration before completing this set.';
			return;
		}
		const candidate = bumpSetVersion({ ...set, completed: checked }, new Date().toISOString());
		void persistSet(candidate, set).then((saved) => {
			if (!saved) return;
			if (!checked) {
				// Uncompleting a set cancels only the rest it started: a rest
				// another set (or a manual start) began, or one RestTimer has
				// since paused/restarted, no longer matches and stays running.
				if (
					restStartedBySet !== null &&
					restStartedBySet.setId === set.id &&
					restStartedBySet.endsAt === restEndsAt
				) {
					restEndsAt = null;
					restPausedRemainingSec = null;
					restNotifiedEndsAt = null;
					restStartedBySet = null;
				}
				return;
			}
			const duration = candidate.restSec ?? restDurationSec;
			if (duration > 0) {
				const now = Date.now();
				const clampedDurationSec = clampRestDurationSec(duration);
				const endsAt = now + clampedDurationSec * 1000;
				restDurationSec = clampedDurationSec;
				restStartedBySet = { setId: candidate.id, endsAt };
				restEndsAt = endsAt;
				restPausedRemainingSec = null;
				restNotifiedEndsAt = null;
			} else {
				const groupNow = groupSetsByExercise(allSets).find(
					(group) => group.exerciseId === candidate.exerciseId
				);
				if (groupNow && isExerciseComplete(groupNow.sets)) {
					scheduleAutoAdvanceAfterCompletion(candidate.exerciseId);
				}
			}
		});
	}

	/** Announce an inserted set politely and move focus to its heading, so
	 * keyboard and screen-reader users land on the row that just appeared
	 * instead of hunting for it (the delete flow already does both). */
	async function announceAndFocusNewSet(setId: string, announcement: string): Promise<void> {
		setAnnouncement = announcement;
		deleteAnnouncement = '';
		await tick();
		document.getElementById('set-' + setId + '-heading')?.focus();
	}

	async function addSetForExercise(exerciseId: string, groupSets: WorkoutSet[]): Promise<void> {
		if (readOnly || finishing || workout === null) return;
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
		seedEffortModes([checked.data]);
		try {
			await enqueueSetWrite(checked.data.id, () => setsRepo.put(checked.data));
			saveError = null;
			const exerciseName = catalogueById.get(exerciseId)?.name ?? exerciseId;
			await announceAndFocusNewSet(
				checked.data.id,
				'Set ' + (groupSets.length + 1) + ' added for ' + exerciseName + '.'
			);
		} catch (cause) {
			const message = 'New set could not be saved on this device. ' + describeSaveError(cause);
			await loadSession(workout.id);
			saveError = message;
		}
	}

	async function duplicatePreviousSet(current: WorkoutSet, groupSets: WorkoutSet[]): Promise<void> {
		if (readOnly || finishing) return;
		const source = duplicateSourceFor(groupSets, current.id);
		if (!source) return;
		const sourceIndex = groupSets.findIndex((set) => set.id === source.id);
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
		effortModes = { ...effortModes, [fresh.id]: effortModeFor(source) };
		const saved = await persistRows(
			prepared.filter((row) => row.id === fresh.id || byId.get(row.id)?.order !== row.order)
		);
		if (!saved) return;
		const exerciseName = catalogueById.get(current.exerciseId)?.name ?? current.exerciseId;
		const orderedGroup = prepared
			.filter((row) => row.exerciseId === current.exerciseId)
			.sort((a, b) => a.order - b.order);
		const newSetIndex = orderedGroup.findIndex((row) => row.id === fresh.id);
		await announceAndFocusNewSet(
			fresh.id,
			'Set ' +
				(newSetIndex >= 0 ? newSetIndex + 1 : '') +
				' added for ' +
				exerciseName +
				' (copied from set ' +
				(sourceIndex + 1) +
				').'
		);
	}

	function requestDeleteSet(set: WorkoutSet, index: number, exerciseId: string): void {
		if (readOnly || finishing) return;
		pendingDeleteSet = set;
		pendingDeleteExerciseId = exerciseId;
		deleteSetIndex = index;
		showDeleteConfirm = true;
	}

	async function cancelDeleteSet(): Promise<void> {
		const setId = pendingDeleteSet?.id;
		pendingDeleteSet = null;
		await tick();
		if (setId) {
			document.querySelector<HTMLElement>('[data-delete-set="' + setId + '"]')?.focus();
		}
	}

	async function confirmDeleteSet(): Promise<void> {
		const set = pendingDeleteSet;
		if (!set) return;
		showDeleteConfirm = false;
		pendingDeleteSet = null;
		await deleteSet(set, deleteSetIndex, pendingDeleteExerciseId);
	}

	async function deleteSet(set: WorkoutSet, index: number, exerciseId: string): Promise<void> {
		if (readOnly || finishing) return;
		const previous = allSets;
		const groupBefore = groupSetsByExercise(previous).find(
			(group) => group.exerciseId === exerciseId
		);
		const remainingInGroup = (groupBefore?.sets ?? []).filter((row) => row.id !== set.id);
		// Deleting a group's last set unmounts its heading too, so focus
		// must fall back to a heading that survives: the first remaining
		// group's, or the empty-state heading when none remain.
		const remainingGroups = groupSetsByExercise(previous.filter((row) => row.id !== set.id));
		const firstRemainingGroupId = remainingGroups[0]?.exerciseId;
		const focusTarget =
			remainingInGroup.length === 0
				? null
				: remainingInGroup[Math.min(index, remainingInGroup.length - 1)];
		deletedSetIds.add(set.id);
		allSets = allSets.filter((row) => row.id !== set.id);
		try {
			await enqueueSetWrite(set.id, () => setsRepo.delete(set.id));
			saveError = null;
			// Announcements about the deleted exercise's sets and rest are
			// stale now: clear them instead of leaving a live region that
			// describes rows no longer on the page.
			setAnnouncement = '';
			exerciseAnnouncement = '';
			deleteAnnouncement = 'Set ' + (index + 1) + ' deleted.';
			if (!focusTarget && firstRemainingGroupId) currentExerciseId = firstRemainingGroupId;
			await tick();
			const targetId = focusTarget
				? 'set-' + focusTarget.id + '-heading'
				: firstRemainingGroupId
					? 'exercise-' + firstRemainingGroupId + '-heading'
					: 'empty-workout-heading';
			document.getElementById(targetId)?.focus();
		} catch (cause) {
			deletedSetIds.delete(set.id);
			allSets = previous;
			saveError = 'Set could not be deleted on this device. ' + describeSaveError(cause);
			await tick();
			document.getElementById('set-' + set.id + '-heading')?.focus();
		}
	}

	/** Wait until every in-flight device write has settled (writes made while
	 * waiting join the flush). False when a save error is showing. */
	async function flushPendingWrites(): Promise<boolean> {
		while (pendingWrites.size > 0) {
			await Promise.allSettled([...pendingWrites]);
		}
		return saveError === null;
	}

	async function finishWorkout(): Promise<void> {
		if (workout === null || readOnly || finishing) return;
		if (corruptSets.length > 0) {
			saveError =
				'This workout has saved sets that could not be read, so it cannot be finished while they are hidden.';
			return;
		}
		finishing = true;
		showNoCompletedConfirm = false;
		const flushed = await flushPendingWrites();
		if (!flushed) {
			finishing = false;
			return;
		}
		if (workout === null || corruptSets.length > 0) {
			finishing = false;
			return;
		}
		saveError = null;
		const nowIso = new Date().toISOString();
		const candidate = bumpWorkoutVersion({ ...workout, finishedAt: nowIso }, nowIso);
		try {
			await workoutsRepo.put(candidate);
			// A set-write completion that landed during the put may have raised
			// a save error; do not leave the page over it. The workout put already
			// landed, so finishing again simply re-finishes it.
			if (saveError !== null) {
				finishing = false;
				return;
			}
			try {
				window.localStorage.removeItem(restStorageKey(workout.id));
			} catch {
				// Storage cleanup is optional.
			}
			// Show the completion summary on this page before leaving, with
			// the numbers frozen at finish time. Done leaves for History (the
			// previous behaviour); Keep training reopens the workout below.
			summarySnapshot = {
				durationSec: elapsedSecBetween(candidate.createdAt, candidate.finishedAt ?? nowIso),
				volumeKg: sessionVolumeKg(allSets),
				completed: completedSetCount(allSets),
				total: allSets.length,
				exercises: exerciseCount,
				records: sessionRecords(allSets, historySets)
			};
			workout = candidate;
			finishing = false;
			showSummary = true;
			await tick();
			document.getElementById('workout-summary-heading')?.focus();
		} catch (cause) {
			finishing = false;
			saveError =
				'Workout could not be finished on this device. Nothing was lost; try again. ' +
				describeSaveError(cause);
		}
	}

	async function leaveToHistory(): Promise<void> {
		await goto('/history');
	}

	/** Undo a just-finished workout from the summary: reopen it with its
	 * sets as they were. On failure the summary stays up and nothing about
	 * the finished workout changes silently. */
	async function keepTraining(): Promise<void> {
		if (workout === null || !showSummary || finishing) return;
		const current = workout;
		finishing = true;
		saveError = null;
		const nowIso = new Date().toISOString();
		const candidate = bumpWorkoutVersion({ ...current, finishedAt: null }, nowIso);
		try {
			await workoutsRepo.put(candidate);
			workout = candidate;
			summarySnapshot = null;
			showSummary = false;
			finishing = false;
			nowMs = Date.now();
			await tick();
			const headingId = currentExerciseId
				? 'exercise-' + currentExerciseId + '-heading'
				: null;
			if (headingId) document.getElementById(headingId)?.focus();
		} catch (cause) {
			finishing = false;
			saveError =
				'Workout could not be reopened on this device. It stays finished; try again. ' +
				describeSaveError(cause);
		}
	}

	function onFinishClick(): void {
		if (workout === null || readOnly || finishing) return;
		if (corruptSets.length > 0) {
			saveError =
				'This workout has saved sets that could not be read, so it cannot be finished while they are hidden.';
			return;
		}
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
				<div class="h-24 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
				<div class="h-24 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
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
		{#if showSummary && summarySnapshot}
			<h1
				id="workout-summary-heading"
				tabindex="-1"
				class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl"
			>
				Workout complete
			</h1>
			<p class="mt-3 max-w-prose text-base leading-relaxed text-muted-foreground">
				{workout.title || 'Workout'} is finished and saved on this device.
			</p>
			<dl class="mt-6 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4" aria-label="Workout summary">
				<div class="rounded-lg border border-border bg-card px-3 py-3">
					<dt class="text-sm font-medium text-muted-foreground">Duration</dt>
					<dd class="mt-1 font-heading text-2xl font-semibold tabular-nums leading-none">
						{formatDurationSec(summarySnapshot.durationSec)}
					</dd>
				</div>
				<div class="rounded-lg border border-border bg-card px-3 py-3">
					<dt class="text-sm font-medium text-muted-foreground">Volume</dt>
					<dd class="mt-1 font-heading text-2xl font-semibold tabular-nums leading-none">
						{formatDisplayWeight(summarySnapshot.volumeKg, unitsPreference)}
						<span class="text-base font-medium text-muted-foreground">{loadUnit}</span>
					</dd>
				</div>
				<div class="rounded-lg border border-border bg-card px-3 py-3">
					<dt class="text-sm font-medium text-muted-foreground">Sets done</dt>
					<dd class="mt-1 font-heading text-2xl font-semibold tabular-nums leading-none">
						{summarySnapshot.completed}
						<span class="text-base font-medium text-muted-foreground">/ {summarySnapshot.total}</span>
					</dd>
				</div>
				<div class="rounded-lg border border-border bg-card px-3 py-3">
					<dt class="text-sm font-medium text-muted-foreground">Exercises</dt>
					<dd class="mt-1 font-heading text-2xl font-semibold tabular-nums leading-none">
						{summarySnapshot.exercises}
					</dd>
				</div>
			</dl>
			<Card.Root class="mt-4 w-full">
				<Card.Header>
					<Card.Title class="font-heading text-2xl uppercase tracking-wide">Records</Card.Title>
				</Card.Header>
				<Card.Content>
					{#if summarySnapshot.records.length > 0}
						<ul class="list-none space-y-2 p-0">
							{#each summarySnapshot.records as record (record.exerciseId)}
								<li class="text-base">
									<Badge variant="secondary" class="mr-2">New record</Badge>
									{exerciseNameFor(record.exerciseId)} — {record.reps} reps @ {formatDisplayWeight(
										record.loadKg,
										unitsPreference
									)} {loadUnit}
								</li>
							{/each}
						</ul>
					{:else if historySets.length > 0}
						<p class="text-base text-muted-foreground">No new records this time.</p>
					{:else}
						<p class="text-base text-muted-foreground">
							No earlier workouts on this device to compare against yet.
						</p>
					{/if}
				</Card.Content>
			</Card.Root>
			{#if saveError}
				<p role="alert" class="mt-4 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
					{saveError}
				</p>
			{/if}
			<div class="mt-6 flex flex-col gap-3 sm:flex-row">
				<Button type="button" onclick={() => void leaveToHistory()} class="min-h-11 w-full px-5 text-base sm:w-auto">
					Done
				</Button>
				<Button
					type="button"
					variant="outline"
					disabled={finishing}
					onclick={() => void keepTraining()}
					class="min-h-11 w-full px-5 text-base sm:w-auto"
				>
					{finishing ? 'Reopening…' : 'Reopen workout'}
				</Button>
			</div>
			<p class="mt-2 text-sm text-muted-foreground">
				Reopening moves this workout back to in progress in History so you can add sets.
			</p>
		{:else}
		<div class="flex flex-wrap items-start justify-between gap-4">
			<div class="min-w-0 flex-1 basis-64">
				<h1
					title={workout.title}
					class="mt-2 line-clamp-2 font-heading text-4xl font-semibold uppercase leading-tight tracking-wide sm:text-5xl"
				>
					{workout.title || 'Workout'}
				</h1>
				<p class="mt-3 text-base text-muted-foreground">
					{formattedDate} · {exerciseCount}
					{exerciseCount === 1 ? 'exercise' : 'exercises'} ·
					<span class="tabular-nums">{formatDurationSec(elapsedSec)}</span>
					{readOnly ? 'total' : 'elapsed'}
				</p>
				{#if workout.notes}
					<p class="mt-2 max-w-prose text-base leading-relaxed text-muted-foreground">{workout.notes}</p>
				{/if}
				{#if routineProvenance}
					<p class="mt-2 text-base text-muted-foreground">
						From routine <span class="font-medium text-foreground">{routineName ?? 'a saved routine'}</span>
						{#if routineProvenance.dayName}
							· day <span class="font-medium text-foreground">{routineProvenance.dayName}</span>
						{/if}
						{#if routineProvenance.deload}
							· <span class="font-medium text-foreground">deload week</span>
						{/if}
					</p>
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
						disabled={finishing || isSaving || hasCorruptSets}
						onclick={onFinishClick}
						class="min-h-11 min-w-11 px-5 text-base"
					>
						<Flag aria-hidden="true" />
						{finishing ? 'Finishing…' : isSaving ? 'Saving…' : 'Finish workout'}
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
					{formatDisplayWeight(volumeKg, unitsPreference)}
					<span class="text-base font-medium text-muted-foreground">{loadUnit}</span>
				</dd>
			</div>
		</dl>

		{#if saveError}
			<p role="alert" class="mt-4 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
				{saveError}
			</p>
		{/if}

		<p class="sr-only" role="status" aria-live="polite">{deleteAnnouncement}</p>
		<p class="sr-only" role="status" aria-live="polite">{setAnnouncement}</p>
		<p class="sr-only" role="status" aria-live="polite">{exerciseAnnouncement}</p>

		{#if corruptSets.length > 0}
			<Card.Root class="mt-4 w-full" role="alert">
				<Card.Header>
					<Card.Title class="font-heading text-2xl uppercase tracking-wide">
						Some saved sets could not be read
					</Card.Title>
					<Card.Description class="text-base">
						{corruptSets.length}
						{corruptSets.length === 1 ? 'saved set' : 'saved sets'} on this device failed its
						check and {corruptSets.length === 1 ? 'is' : 'are'} not shown
						on this page. They have been left untouched on this device, nothing was deleted,
						but this workout cannot be finished while they are hidden, so its totals cannot
						silently skip them. Try reading again; if a set stays unreadable it remains
						saved untouched rather than being finished over.
					</Card.Description>
				</Card.Header>
				<Card.Content>
					<ul class="list-none space-y-1 p-0 text-sm leading-snug" aria-label="Unreadable saved sets">
						{#each corruptSets.slice(0, 3) as row, rowIndex (rowIndex)}
							<li>{row.issues.join('; ')}</li>
						{/each}
					</ul>
					{#if corruptSets.length > 3}
						<p class="mt-1 text-sm text-muted-foreground">
							and {corruptSets.length - 3} more unreadable saved set{corruptSets.length === 4 ? '' : 's'}.
						</p>
					{/if}
				</Card.Content>
				<Card.Footer>
					<Button
						type="button"
						disabled={isSaving}
						onclick={() => { const id = workout?.id; if (id) void loadSession(id); }}
						class="min-h-11 w-full px-4 text-base sm:w-auto"
					>
						Try reading again
					</Button>
				</Card.Footer>
			</Card.Root>
		{/if}

		{#if readOnly}
			<p class="mt-4 rounded-lg border border-border bg-muted px-4 py-3 text-base" role="note">
				This workout is finished, so its sets are read-only. To train the same muscles again,
				start a new workout in Train and pick your exercises there.
			</p>
		{:else}
			<p class="mt-4 rounded-lg border border-border bg-muted px-4 py-3 text-base" role="note">
				One exercise at a time, with the rest timer above. Blank rows are planned sets from your picks;
				a first set filled from your last performance says so under the exercise name. Fill in reps,
				load or duration, mark a set complete, and it saves right away on this device.
			</p>
			<div class="mt-4">
				<RestTimer
					bind:durationSec={restDurationSec}
					bind:endsAt={restEndsAt}
					bind:pausedRemainingSec={restPausedRemainingSec}
					bind:notifiedEndsAt={restNotifiedEndsAt}
					bind:soundEnabled={soundEnabled}
					bind:vibrationEnabled={vibrationEnabled}
					onFinish={onRestFinished}
					disabled={finishing}
				/>
			</div>
		{/if}

		{#if groups.length === 0}
			<Card.Root class="mt-6 w-full">
				<Card.Header>
					<Card.Title id="empty-workout-heading" tabindex={-1} class="font-heading text-2xl uppercase tracking-wide">
						{readOnly ? 'No sets in this workout' : 'No sets yet'}
					</Card.Title>
					<Card.Description class="text-base">
						{#if readOnly}
							This workout was saved without sets. Start a new workout from the body map to pick
							exercises.
						{:else}
							This workout is still in progress with no sets. Finish it to file it in history,
							or start a new workout in Train and pick exercises.
						{/if}
					</Card.Description>
				</Card.Header>
				<Card.Footer class="flex flex-col gap-3 sm:flex-row">
					{#if readOnly}
						<Button href="/train" class="min-h-11 w-full px-4 text-base sm:w-auto">Start from the body map</Button>
					{:else}
						<Button href="/train" class="min-h-11 w-full px-4 text-base sm:w-auto">Start a new workout in Train</Button>
						<Button type="button" variant="outline" onclick={onFinishClick} class="min-h-11 w-full px-4 text-base sm:w-auto">
							Finish workout
						</Button>
					{/if}
				</Card.Footer>
			</Card.Root>
		{:else}
			{#if currentGroup}
				{@const group = currentGroup}
				{@const exercise = currentExercise}
				{@const durationFirst = prefersDurationTracking(exercise?.name)}
				<div class="mt-6">
					<p class="text-sm font-medium text-muted-foreground">
						Exercise {currentIndex + 1} of {groups.length} · {currentProgress.done} of {currentProgress.total} sets done
					</p>
					<div role="group" aria-label="Choose exercise" class="mt-2 flex flex-wrap gap-2">
						{#each groups as switchGroup, switchIndex (switchGroup.exerciseId)}
							{@const switchName = exerciseNameFor(switchGroup.exerciseId)}
							{@const switchComplete = isExerciseComplete(switchGroup.sets)}
							<Button
								type="button"
								variant={switchIndex === currentIndex ? 'default' : 'outline'}
								disabled={finishing}
								aria-current={switchIndex === currentIndex ? 'true' : undefined}
								aria-label={'Exercise ' +
									(switchIndex + 1) +
									' of ' +
									groups.length +
									': ' +
									switchName +
									(switchComplete ? ', complete' : '')}
								title={switchName}
								onclick={() => void goToExercise(switchIndex)}
								class="min-h-11 min-w-11 px-3 text-base tabular-nums"
							>
								{switchIndex + 1}
								{#if switchComplete}
									<Check aria-hidden="true" class="size-4" />
								{/if}
							</Button>
						{/each}
					</div>
					<div class="mt-2 flex gap-1" aria-hidden="true">
						{#each groups as segmentGroup, segmentIndex (segmentGroup.exerciseId + ':segment')}
							<div
								class="flex-1 overflow-hidden rounded-full bg-muted {segmentIndex === currentIndex
									? 'h-3 self-center'
									: 'h-2 self-center'}"
							>
								<div
									class="h-full rounded-full bg-chart-1"
									style="width: {segmentGroup.sets.length > 0
										? Math.round(
												(exerciseProgress(segmentGroup.sets).done / segmentGroup.sets.length) * 100
											)
										: 0}%"
								></div>
							</div>
						{/each}
					</div>
					<p
						aria-hidden="true"
						class="mt-2 text-sm text-muted-foreground [@media(pointer:fine)]:hidden"
					>
						Swipe left or right on the exercise to change it.
					</p>
				</div>

				<section
					aria-labelledby={'exercise-' + group.exerciseId + '-heading'}
					aria-describedby="exercise-swipe-hint"
					class="mt-6"
					ontouchstart={onSwipeStart}
					ontouchend={onSwipeEnd}
				>
					<p id="exercise-swipe-hint" class="sr-only">
						Optional gesture: swipe left or right on the exercise to move to the next or
						previous one. The numbered exercise buttons above do the same and work with a
						keyboard.
					</p>
					<div class="flex flex-col items-center gap-4 text-center">
						{#if exercise}
							<div class="w-full max-w-sm">
								<ExerciseArt
									artId={exercise.artId}
									name={exercise.name}
									cycling={true}
									controls={true}
									boxClass="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-muted ring-1 ring-border"
									imgClass="size-full object-contain p-3"
								/>
							</div>
							<div class="min-w-0">
								<h2
									id={'exercise-' + group.exerciseId + '-heading'}
									title={exercise.name}
									tabindex="-1"
									class="line-clamp-2 font-heading text-3xl font-semibold uppercase leading-tight tracking-wide"
								>
									{exercise.name}
								</h2>
								<p class="mt-1 text-sm leading-snug text-muted-foreground">
									Primary: {exercise.primaryMuscles.map(regionLabel).join(', ')}
								</p>
								<div class="mt-2">
									<Badge variant="secondary">{equipmentLabel(exercise.equipment)}</Badge>
								</div>
								{#if lastPerformanceText(group.exerciseId)}
									<p class="mt-2 text-sm leading-snug text-muted-foreground">
										{lastPerformanceText(group.exerciseId)}
										{#if prefilledExerciseIds.includes(group.exerciseId)}
											First set filled in from last time.
										{/if}
									</p>
								{/if}
							</div>
							<div class="w-full max-w-sm text-left">
								{#key group.exerciseId}
									<WgerMediaSection exerciseName={exercise.name} />
								{/key}
							</div>
						{:else}
							<div class="min-w-0">
								<h2
									id={'exercise-' + group.exerciseId + '-heading'}
									title={group.exerciseId}
									tabindex="-1"
									class="line-clamp-2 font-heading text-3xl font-semibold uppercase leading-tight tracking-wide"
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
							{@const effortMode = effortModeFor(set)}
							{@const effortValue = effortMode === 'rpe' ? set.rpe : set.rir}
							{@const setContext = 'set ' + (setIndex + 1) + ' for ' + (exercise?.name ?? group.exerciseId)}
							{@const blankPlanned = isBlankPlannedSet(set)}
							<li class="rounded-lg border border-border bg-card p-3 sm:p-4">
								<div class="flex flex-wrap items-center gap-2">
									<h3 id={'set-' + set.id + '-heading'} tabindex="-1" class="text-base font-semibold">Set {setIndex + 1}</h3>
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
												aria-label={(setIndex === 0 ? 'Duplicate this set' : 'Duplicate previous set') +
													' (set ' +
													(setIndex + 1) +
													')'}
												disabled={finishing}
												onclick={() => void duplicatePreviousSet(set, group.sets)}
												class="min-h-11 min-w-11 shrink-0 px-3 text-base"
											>
												<Copy aria-hidden="true" />
												<span class="hidden sm:inline">{setIndex === 0 ? 'Duplicate set' : 'Duplicate previous'}</span>
											</Button>
											<Button
												type="button"
												variant="ghost"
												aria-label={'Delete set ' + (setIndex + 1)}
												disabled={finishing}
												data-delete-set={set.id} onclick={() => requestDeleteSet(set, setIndex, group.exerciseId)}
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
										disabled={controlsDisabled || blankPlanned}
										onCheckedChange={(checked) => onCompletedChange(checked === true, set)}
										class="size-6 shrink-0"
									/>
									<Label for={'set-' + set.id + '-completed'} class="flex min-h-11 cursor-pointer items-center text-base">
										Completed — starts the rest timer
									</Label>
								</div>
								{#if blankPlanned && !readOnly}
									<p class="mt-2 text-sm leading-snug text-muted-foreground">
										Enter at least one of reps, load or duration to complete this set.
									</p>
								{/if}

								<div class="mt-3 grid grid-cols-2 gap-3">
									<div class="col-span-2 sm:col-span-1">
										<label for={'set-' + set.id + '-type'} class="text-base font-medium">Set type</label>
										<NativeSelect.Root
											id={'set-' + set.id + '-type'}
											value={set.setType}
											disabled={controlsDisabled}
											onchange={(event: Event) => onSetTypeChange(event, set)}
											aria-invalid={rowError(set.id, 'setType') !== undefined}
											aria-describedby={rowError(set.id, 'setType') ? 'set-' + set.id + '-type-error' : undefined}
											class="mt-2 min-h-11 w-full [&_select]:h-11 [&_select]:min-h-11"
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

									{#if !durationFirst || set.reps !== null}
									<div>
										<label for={'set-' + set.id + '-reps'} class="text-base font-medium">Reps</label>
										<Input
											id={'set-' + set.id + '-reps'}
											aria-label={'Reps for ' + setContext}
											type="number"
											inputmode="numeric"
											min={0}
											step={1}
											disabled={controlsDisabled}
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
									{/if}

									<div>
										<label for={'set-' + set.id + '-load'} class="text-base font-medium">Load ({loadUnit})</label>
										<Input
											id={'set-' + set.id + '-load'}
											aria-label={'Load (' + loadUnit + ') for ' + setContext}
											type="number"
											inputmode="decimal"
											min={0}
											step={unitsPreference === 'imperial' ? 1 : 0.5}
											disabled={controlsDisabled}
											value={displayWeightInputValue(set.loadKg, unitsPreference)}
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

									{#if durationFirst || set.durationSec !== null}
									<div>
										<label for={'set-' + set.id + '-duration'} class="text-base font-medium">Duration (seconds)</label>
										<Input
											id={'set-' + set.id + '-duration'}
											aria-label={'Duration (seconds) for ' + setContext}
											type="number"
											inputmode="numeric"
											min={0}
											step={1}
											disabled={controlsDisabled}
											value={set.durationSec ?? ''}
											onchange={(event: Event) => onNumericField(event, set, 'durationSec')}
											aria-invalid={rowError(set.id, 'durationSec') !== undefined}
											aria-describedby={rowError(set.id, 'durationSec') ? 'set-' + set.id + '-duration-error' : undefined}
											placeholder="—"
											class="mt-2 min-h-11 text-base tabular-nums md:text-base"
											/>
										{#if rowError(set.id, 'durationSec')}
											<p id={'set-' + set.id + '-duration-error'} role="alert" class="mt-2 text-sm leading-snug text-destructive">
												{rowError(set.id, 'durationSec')}
											</p>
										{/if}
									</div>
									{/if}

									<div class="col-span-2 sm:col-span-1">
										<span id={'set-' + set.id + '-effort-label'} class="text-base font-medium">Effort</span>
										<div role="group" aria-labelledby={'set-' + set.id + '-effort-label'} class="mt-2 flex gap-2">
											<Button
												type="button"
												variant={effortMode === 'rpe' ? 'default' : 'outline'}
												disabled={controlsDisabled}
												aria-pressed={effortMode === 'rpe'}
												onclick={() => setEffortMode(set, 'rpe')}
												class="min-h-11 min-w-11 flex-1 px-4 text-base"
											>
												RPE
											</Button>
											<Button
												type="button"
												variant={effortMode === 'rir' ? 'default' : 'outline'}
												disabled={controlsDisabled}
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
											aria-label={(effortMode === 'rpe' ? 'RPE from 1 to 10' : 'RIR, reps in reserve') + ' for ' + setContext}
											type="number"
											inputmode="decimal"
											min={effortMode === 'rpe' ? 1 : 0}
											max={effortMode === 'rpe' ? 10 : undefined}
											step={0.5}
											disabled={controlsDisabled}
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
											aria-label={'Rest (seconds) for ' + setContext}
											type="number"
											inputmode="numeric"
											min={0}
											step={15}
											disabled={controlsDisabled}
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
							aria-label={'Add set for ' + (exercise?.name ?? group.exerciseId)}
							disabled={finishing}
						>
							<Plus aria-hidden="true" /> Add set
						</Button>
					{/if}
				</section>

				<div class="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 px-4 py-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] backdrop-blur sm:sticky sm:bottom-0 sm:z-20 sm:mt-6 sm:border-t sm:border-border sm:bg-background/95 sm:px-0 sm:py-3 sm:backdrop-blur">
					<div class="flex items-center gap-2">
						<Button
							type="button"
							variant="outline"
							aria-label="Previous exercise"
							disabled={currentIndex === 0 || finishing}
							onclick={goToPreviousExercise}
							class="min-h-11 min-w-11 shrink-0 px-3 text-base"
						>
							<ChevronLeft aria-hidden="true" class="size-5" />
						</Button>
						{#if !readOnly}
							{#if firstPendingInCurrent}
								{@const pendingSet = firstPendingInCurrent}
								<Button
									type="button"
									disabled={controlsDisabled || isSaving || pendingIsBlank}
									aria-describedby={pendingIsBlank ? 'pending-set-hint' : undefined}
									onclick={() => onCompletedChange(true, pendingSet)}
									class="min-h-11 flex-1 px-4 text-base"
								>
									Set done
								</Button>
							{:else if nextPendingIndex >= 0}
								<Button
									type="button"
									disabled={finishing}
									onclick={goToNextPendingExercise}
									class="min-h-11 flex-1 px-4 text-base"
								>
									Next exercise
								</Button>
							{:else}
								<Button
									type="button"
									disabled={finishing || isSaving || hasCorruptSets}
									onclick={onFinishClick}
									class="min-h-11 flex-1 px-4 text-base"
								>
									<Flag aria-hidden="true" />
									Finish workout
								</Button>
							{/if}
						{/if}
						<Button
							type="button"
							variant="outline"
							aria-label="Next exercise"
							disabled={currentIndex >= groups.length - 1 || finishing}
							onclick={goToNextExercise}
							class="min-h-11 min-w-11 shrink-0 px-3 text-base"
						>
							<ChevronRight aria-hidden="true" class="size-5" />
						</Button>
					</div>
					{#if pendingIsBlank}
						<p id="pending-set-hint" class="mt-1 text-center text-sm text-muted-foreground sm:text-left">
							Enter at least one of reps, load or duration to mark this set done.
						</p>
					{/if}
				</div>
			{/if}
		{/if}

		<div class="mt-8 flex flex-wrap gap-3">
			<Button href="/train" variant="outline" class="min-h-11 px-4 text-base">
				<ArrowLeft aria-hidden="true" /> Back to Train
			</Button>
			{#if !readOnly}
				<Button type="button" disabled={finishing || isSaving || hasCorruptSets} onclick={onFinishClick} class="min-h-11 px-5 text-base">
					<Flag aria-hidden="true" /> {finishing ? 'Finishing…' : isSaving ? 'Saving…' : 'Finish workout'}
				</Button>
			{/if}
		</div>
		{/if}
	{/if}
</div>

<AlertDialog.Root bind:open={showNoCompletedConfirm}>
	<AlertDialog.Content
		onOpenAutoFocus={(event) => {
			event.preventDefault();
			document.getElementById('keep-editing-button')?.focus();
		}}
	>
		<AlertDialog.Header>
			<AlertDialog.Title>Finish with no completed sets?</AlertDialog.Title>
			<AlertDialog.Description>
				No set is marked complete yet, so this workout will be saved to history with 0 sets done.
				You can finish now, or keep editing and complete a set first.
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel id="keep-editing-button" variant="outline" class="min-h-11 px-5 text-base">Keep editing</AlertDialog.Cancel>
			<AlertDialog.Action variant="destructive" class="min-h-11 px-5 text-base" onclick={() => void finishWorkout()}>
				Finish anyway
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root bind:open={showDeleteConfirm}>
	<AlertDialog.Content
		onOpenAutoFocus={(event) => {
			event.preventDefault();
			document.getElementById('keep-set-button')?.focus();
		}}
	>
		<AlertDialog.Header>
			<AlertDialog.Title>Delete this set?</AlertDialog.Title>
			<AlertDialog.Description>
				Set {deleteSetIndex + 1} will be removed from this workout. The other sets keep
				their order.
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel id="keep-set-button" variant="outline" class="min-h-11 px-5 text-base" onclick={cancelDeleteSet}>
				Keep set
			</AlertDialog.Cancel>
			<AlertDialog.Action variant="destructive" class="min-h-11 px-5 text-base" onclick={() => void confirmDeleteSet()}>
				Delete set
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
