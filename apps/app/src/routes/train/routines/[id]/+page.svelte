<script lang="ts">
	import { goto } from '$app/navigation';
	import { tick } from 'svelte';
	import { page } from '$app/state';
	import {
		ArrowDown,
		ArrowLeft,
		ArrowUp,
		Play,
		Plus,
		RotateCcw,
		Search,
		Sparkles,
		Trash
	} from '@lucide/svelte';
	import * as v from 'valibot';
	import {
		Equipments,
		RoutineDaySchema,
		RoutineExerciseSchema,
		RoutineSchema,
		type BodyRegion,
		type Equipment,
		type ExerciseCatalogueEntry,
		type Routine,
		type RoutineDay,
		type RoutineExercise,
		type Workout,
		type WorkoutSet,
		type UnitsPreference
	} from '@kirifina/shared';
	import ExerciseArt from '$lib/components/exercise-art.svelte';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import * as NativeSelect from '$lib/components/ui/native-select/index.js';
	import { ScrollArea } from '$lib/components/ui/scroll-area/index.js';
	import { Switch } from '$lib/components/ui/switch/index.js';
	import { loadCatalogue } from '$lib/catalogue/data';
	import {
		equipmentLabel,
		filterExercises,
		regionLabel,
		REGION_LABELS
	} from '$lib/catalogue/filter';
	import { capPickerResults, recentlyTrainedExercises } from '$lib/catalogue/picker';
	import {
		routineDays as routineDaysRepo,
		routineExercises as routineExercisesRepo,
		routines as routinesRepo,
		sets as setsRepo,
		profiles as profilesRepo,
		workouts as workoutsRepo
	} from '$lib/data/repository';
	import { RoutinePickerUiStateSchema, routinePickerKey, uiState } from '$lib/data/ui-state';
	import { resolveUnits } from '$lib/body/body';
	import { formatLoadKg } from '$lib/body/units';
	import {
		DELOAD_RULE_TEXT,
		MAX_TARGET_DURATION_SEC,
		MAX_TARGET_REPS,
		MAX_TARGET_SETS,
		anchorDateOf,
		buildPlannedSets,
		exercisesForDay,
		isDeloadWeek,
		mostRecentRoutineDayId,
		nextDeloadWeekIndex,
		nextRotationDayId,
		orderedRoutineDays,
		performanceSetsFrom,
			planExercise,
		progressionRuleText,
		routineProvenanceNotes,
		weekIndexFromAnchor,
		type PerformanceSet,
		type PrefillPlan
	} from '$lib/routine/routine';

	const ALL_REGIONS = Object.keys(REGION_LABELS) as BodyRegion[];
	const WEEK_TARGET_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 7];

	type BuilderStatus = 'loading' | 'ready' | 'not-found' | 'error';
	type PendingDelete =
		| { kind: 'day'; day: RoutineDay }
		| { kind: 'exercise'; exercise: RoutineExercise; dayName: string }
		| { kind: 'routine' };

	interface PreviewLine {
		exerciseId: string;
		name: string;
		plan: PrefillPlan;
		/** Display-only guidance echoed in the preview; never planned from. */
		loadGuidance: string;
	}

	interface StartPreview {
		dayId: string;
		dayName: string;
		/** Display-only light-day label; planning ignores it. */
		lightDay: boolean;
		deload: boolean;
		weekIndex: number;
		today: string;
		exercises: RoutineExercise[];
		lines: PreviewLine[];
	}

	const routineId = $derived(page.params.id ?? '');
	// Refreshed at load and again at preview/start time, so an app left open
	// across midnight cannot backdate a session or misstate the week.
	let todayIso = $state(todayIsoDate());

	let status = $state<BuilderStatus>('loading');
	let unitsPreference = $state<UnitsPreference>('metric');
	let routine = $state<Routine | null>(null);
	let days = $state<RoutineDay[]>([]);
	let exercises = $state<RoutineExercise[]>([]);
	let catalogueEntries = $state.raw<ExerciseCatalogueEntry[]>([]);
	let catalogueById = $state.raw(new Map<string, ExerciseCatalogueEntry>());
	let catalogueError = $state<string | null>(null);
	let errorMessage = $state<string | null>(null);
	let saveError = $state<string | null>(null);
	let fieldErrors = $state<Record<string, string>>({});
	let corruptCount = $state(0);
	let lastStartedDayId = $state<string | null>(null);
	let performanceHistory = $state<PerformanceSet[]>([]);
	let announcement = $state('');
	let reloadCount = $state(0);
	let loadGeneration = 0;

	let pickerDayId = $state<string | null>(null);
	let pickerQuery = $state('');
	let pickerEquipment = $state<Equipment | ''>('');
	let pickerRegion = $state<BodyRegion | ''>('');
	let pickerViewport = $state<HTMLElement | null>(null);
	// Persisted picker filters + open day (ui-state.ts), hydrated in
	// loadBuilder once the routine's days are known (plain flag: the
	// persist effect below only reads picker state and routineId).
	let pickerUiHydrated = false;

	$effect(() => {
		const snapshot = {
			query: pickerQuery,
			equipment: pickerEquipment,
			region: pickerRegion,
			openDayId: pickerDayId
		};
		const id = routineId;
		if (!pickerUiHydrated || id.length === 0) return;
		void uiState
			.set(routinePickerKey(id), snapshot, RoutinePickerUiStateSchema)
			.catch(() => undefined);
	});

	// The ScrollArea viewport is the keyboard-scrollable region: make it
	// focusable and labelled so arrow keys and screen readers can reach
	// the results list (the wrapper does not forward viewport props).
	$effect(() => {
		if (pickerViewport) {
			pickerViewport.tabIndex = 0;
			pickerViewport.setAttribute('role', 'region');
			pickerViewport.setAttribute('aria-label', 'Catalogue exercises');
		}
	});

	let preview = $state<StartPreview | null>(null);
	let starting = $state(false);
	let startError = $state<string | null>(null);
	// One in-flight start attempt, kept across a failed save so a retry
	// reuses the same workout and set ids (same pattern as the M3 picker).
	let pendingStart: { signature: string; workout: Workout; planned: WorkoutSet[] } | null = null;

	let pendingDelete = $state<PendingDelete | null>(null);
	let showDeleteConfirm = $state(false);
	let routineDeleteError = $state<string | null>(null);
	let deletingRoutine = $state(false);

	let addingDay = $state(false);

	const weekIndex = $derived(
		routine === null ? 1 : weekIndexFromAnchor(anchorDateOf(routine), todayIso)
	);
	const deloadNow = $derived(
		routine === null ? false : isDeloadWeek(weekIndex, routine.deloadEveryWeeks)
	);
	const anchorDate = $derived(routine === null ? '' : anchorDateOf(routine));
	const nextUpDayId = $derived.by(() => {
		if (routine === null || !routine.isRotation || days.length === 0) return null;
		return nextRotationDayId(
			days.map((day) => day.id),
			lastStartedDayId
		);
	});
	const nextUpDayName = $derived(
		nextUpDayId === null ? null : (days.find((day) => day.id === nextUpDayId)?.name ?? null)
	);

	const pickerFiltered = $derived.by(() => {
		if (pickerDayId === null || catalogueError !== null) return [];
		return filterExercises(catalogueEntries, {
			regions: pickerRegion === '' ? ALL_REGIONS : [pickerRegion],
			query: pickerQuery,
			equipment: pickerEquipment === '' ? undefined : [pickerEquipment]
		});
	});
	const pickerCapped = $derived(capPickerResults(pickerFiltered));
	const pickerResults = $derived(pickerCapped.visible);
	const pickerHasFilters = $derived(
		pickerQuery.trim().length > 0 || pickerEquipment !== '' || pickerRegion !== ''
	);
	// Recently trained (finished workouts only, via performanceHistory)
	// heads the list when the user has not filtered anything yet.
	const pickerRecent = $derived.by(() =>
		pickerHasFilters || catalogueError !== null
			? []
			: recentlyTrainedExercises(performanceHistory, catalogueById)
	);

	function todayIsoDate(): string {
		const now = new Date();
		const month = String(now.getMonth() + 1).padStart(2, '0');
		const day = String(now.getDate()).padStart(2, '0');
		return now.getFullYear() + '-' + month + '-' + day;
	}

	function nowIso(): string {
		return new Date().toISOString();
	}

	function formattedDate(isoDate: string): string {
		if (isoDate.length === 0) return 'the creation day';
		const parsed = new Date(isoDate + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return isoDate;
		return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(parsed);
	}

	function catalogueName(exerciseId: string): string {
		return catalogueById.get(exerciseId)?.name ?? exerciseId;
	}

	function describeCause(cause: unknown): string {
		return cause instanceof Error ? cause.message : String(cause);
	}

	function setFieldError(key: string, message: string | null): void {
		const next = { ...fieldErrors };
		if (message === null) delete next[key];
		else next[key] = message;
		fieldErrors = next;
	}

	function fieldError(key: string): string | undefined {
		return fieldErrors[key];
	}

	function parsePositiveInt(raw: string, label: string, max?: number): number | null {
		const text = raw.trim();
		if (!/^\d+$/.test(text)) return null;
		const value = Number(text);
		if (!Number.isSafeInteger(value) || value < 1) return null;
		if (max !== undefined && value > max) return null;
		void label;
		return value;
	}

	async function loadBuilder(id: string): Promise<void> {
		todayIso = todayIsoDate();
		const generation = ++loadGeneration;
		const isCurrent = () => generation === loadGeneration;
		status = 'loading';
		errorMessage = null;
		saveError = null;
		fieldErrors = {};
		corruptCount = 0;
		preview = null;
		pickerUiHydrated = false;
		pickerDayId = null;
		try {
			try {
				// Local first: reading catalogueEntries back here would re-trigger
				// the loading $effect (read-after-write in its synchronous scope).
				const entries = loadCatalogue();
				catalogueEntries = entries;
				catalogueById = new Map(entries.map((entry) => [entry.id, entry]));
				catalogueError = null;
			} catch (cause) {
				catalogueEntries = [];
				catalogueById = new Map();
				catalogueError = describeCause(cause);
			}
			const record = await routinesRepo.get(id);
			if (!isCurrent()) return;
			if (record === null || record.deletedAt !== null) {
				status = 'not-found';
				routine = null;
				return;
			}
			const [dayResult, exerciseResult, workoutResult, setResult, profileResult] = await Promise.all([
				routineDaysRepo.list(),
				routineExercisesRepo.list(),
				workoutsRepo.list(),
				setsRepo.list(),
				profilesRepo.list()
			]);
			if (!isCurrent()) return;
			unitsPreference = resolveUnits(profileResult.records);
			corruptCount =
				dayResult.corrupt.length +
				exerciseResult.corrupt.length +
				workoutResult.corrupt.length +
				setResult.corrupt.length;
			const ownDays = dayResult.records.filter((day) => day.routineId === id);
			const ordered = orderedRoutineDays(record, ownDays);
			const ownDayIds = new Set(ordered.map((day) => day.id));
			routine = record;
			days = ordered;
			exercises = exerciseResult.records.filter((exercise) =>
				ownDayIds.has(exercise.routineDayId)
			);
			const ownWorkouts = workoutResult.records.filter(
				(workout) => workout.routineId === id
			);
			lastStartedDayId = mostRecentRoutineDayId(ownWorkouts, ordered);
			performanceHistory = performanceSetsFrom(workoutResult.records, setResult.records);
			try {
				const savedPicker = await uiState.get(routinePickerKey(id), RoutinePickerUiStateSchema);
				if (!isCurrent()) return;
				if (savedPicker !== null) {
					pickerQuery = savedPicker.query;
					pickerEquipment = savedPicker.equipment;
					pickerRegion = savedPicker.region;
					pickerDayId =
						savedPicker.openDayId !== null && ownDayIds.has(savedPicker.openDayId)
							? savedPicker.openDayId
							: null;
				}
			} catch {
				// Storage unavailable: picker starts closed and unfiltered.
			}
			pickerUiHydrated = isCurrent();
			status = 'ready';
		} catch (cause) {
			if (!isCurrent()) return;
			status = 'error';
			errorMessage = describeCause(cause);
		}
	}

	$effect(() => {
		void reloadCount;
		const id = routineId;
		if (id.length === 0) return;
		void loadBuilder(id);
	});

	// --- Immediate persistence helpers -------------------------------------
	// Every edit validates with the shared schema first, then writes through
	// the repository. A failed write keeps the last saved state on screen
	// and shows the error at the top; the field value is restored by caller.

	async function saveRoutine(patch: Partial<Routine>): Promise<boolean> {
		if (routine === null) return false;
		const previous = routine;
		const candidate = {
			...previous,
			...patch,
			version: previous.version + 1,
			updatedAt: nowIso()
		};
		const checked = v.safeParse(RoutineSchema, candidate);
		if (!checked.success) {
			saveError = 'That change could not be saved: ' + checked.issues.map((i) => i.message).join('; ');
			return false;
		}
		try {
			routine = await routinesRepo.put(checked.output);
			saveError = null;
			return true;
		} catch (cause) {
			routine = previous;
			saveError = 'That change could not be saved on this device. ' + describeCause(cause);
			return false;
		}
	}

	async function saveDay(candidateDay: RoutineDay): Promise<boolean> {
		const previous = days.find((day) => day.id === candidateDay.id) ?? null;
		const candidate = { ...candidateDay, version: candidateDay.version + 1, updatedAt: nowIso() };
		const checked = v.safeParse(RoutineDaySchema, candidate);
		if (!checked.success) {
			saveError = 'That day change could not be saved: ' + checked.issues.map((i) => i.message).join('; ');
			return false;
		}
		try {
			const saved = await routineDaysRepo.put(checked.output);
			days = days.map((day) => (day.id === saved.id ? saved : day));
			saveError = null;
			return true;
		} catch (cause) {
			if (previous !== null) {
				days = days.map((day) => (day.id === previous.id ? previous : day));
			}
			saveError = 'That day change could not be saved on this device. ' + describeCause(cause);
			return false;
		}
	}

	async function saveExercise(candidateExercise: RoutineExercise): Promise<boolean> {
		const previous = exercises.find((exercise) => exercise.id === candidateExercise.id) ?? null;
		const candidate = {
			...candidateExercise,
			version: candidateExercise.version + 1,
			updatedAt: nowIso()
		};
		const checked = v.safeParse(RoutineExerciseSchema, candidate);
		if (!checked.success) {
			saveError =
				'That exercise change could not be saved: ' + checked.issues.map((i) => i.message).join('; ');
			return false;
		}
		try {
			const saved = await routineExercisesRepo.put(checked.output);
			exercises = exercises.map((exercise) => (exercise.id === saved.id ? saved : exercise));
			saveError = null;
			return true;
		} catch (cause) {
			if (previous !== null) {
				exercises = exercises.map((exercise) =>
					exercise.id === previous.id ? previous : exercise
				);
			}
			saveError =
				'That exercise change could not be saved on this device. ' + describeCause(cause);
			return false;
		}
	}

	function currentInputValue(event: Event): HTMLInputElement {
		return event.currentTarget as HTMLInputElement;
	}

	async function onRoutineNameChange(event: Event): Promise<void> {
		const input = currentInputValue(event);
		const name = input.value.trim();
		if (name.length === 0) {
			setFieldError('routine-name', 'Routine name cannot be empty.');
			input.value = routine?.name ?? '';
			return;
		}
		setFieldError('routine-name', null);
		if (name === routine?.name) return;
		const saved = await saveRoutine({ name });
		if (!saved) input.value = routine?.name ?? '';
		else announcement = 'Routine renamed to ' + name + '. Saved.';
	}

	async function onWeeklyTargetChange(event: Event): Promise<void> {
		const target = event.currentTarget as HTMLSelectElement;
		const value = Number(target.value);
		if (!Number.isInteger(value) || value < 0 || value > 7) {
			target.value = String(routine?.weeklyTarget ?? 0);
			setFieldError('weekly-target', 'Choose a target between 0 and 7 days.');
			return;
		}
		setFieldError('weekly-target', null);
		if (value === routine?.weeklyTarget) return;
		const saved = await saveRoutine({ weeklyTarget: value });
		if (!saved) target.value = String(routine?.weeklyTarget ?? 0);
	}

	async function onRotationChange(checked: boolean): Promise<void> {
		if (routine === null || checked === routine.isRotation) return;
		await saveRoutine({ isRotation: checked });
	}

	async function onDeloadToggle(checked: boolean): Promise<void> {
		if (routine === null) return;
		const saved = await saveRoutine({ deloadEveryWeeks: checked ? 4 : null });
		if (saved && checked) {
			await tick();
			document.getElementById('deload-weeks')?.focus();
		}
	}

	async function onDeloadWeeksChange(event: Event): Promise<void> {
		const input = currentInputValue(event);
		const value = parsePositiveInt(input.value, 'Deload cadence', 52);
		if (value === null) {
			setFieldError('deload-weeks', 'Deload cadence must be a whole number of weeks, between 1 and 52.');
			input.value = routine?.deloadEveryWeeks === null || routine === null ? '' : String(routine.deloadEveryWeeks);
			return;
		}
		setFieldError('deload-weeks', null);
		if (value === routine?.deloadEveryWeeks) return;
		const saved = await saveRoutine({ deloadEveryWeeks: value });
		if (!saved) input.value = String(routine?.deloadEveryWeeks ?? '');
	}

	async function onDayNameChange(event: Event, day: RoutineDay): Promise<void> {
		const input = currentInputValue(event);
		const name = input.value.trim();
		const key = 'day-name-' + day.id;
		if (name.length === 0) {
			setFieldError(key, 'Day name cannot be empty.');
			input.value = day.name;
			return;
		}
		setFieldError(key, null);
		if (name === day.name) return;
		const saved = await saveDay({ ...day, name });
		if (!saved) input.value = day.name;
		else announcement = 'Day renamed to ' + name + '. Saved.';
	}

	async function onLightDayChange(checked: boolean, day: RoutineDay): Promise<void> {
		if (checked === day.lightDay) return;
		await saveDay({ ...day, lightDay: checked });
	}

	function exerciseMode(exercise: RoutineExercise): 'reps' | 'duration' {
		return exercise.targetDurationSec !== null && exercise.targetReps === null
			? 'duration'
			: 'reps';
	}

	async function onExerciseMode(exercise: RoutineExercise, mode: 'reps' | 'duration'): Promise<void> {
		if (exerciseMode(exercise) === mode) return;
		const patch: Partial<RoutineExercise> =
			mode === 'reps'
				? { targetReps: exercise.targetReps ?? 8, targetDurationSec: null }
				: { targetDurationSec: exercise.targetDurationSec ?? 60, targetReps: null };
		await saveExercise({ ...exercise, ...patch });
	}

	async function onTargetSetsChange(event: Event, exercise: RoutineExercise): Promise<void> {
		const input = currentInputValue(event);
		const key = 'ex-sets-' + exercise.id;
		const value = parsePositiveInt(input.value, 'Target sets', MAX_TARGET_SETS);
		if (value === null) {
			setFieldError(key, 'Target sets must be a whole number between 1 and ' + MAX_TARGET_SETS + '.');
			input.value = String(exercise.targetSets);
			return;
		}
		setFieldError(key, null);
		if (value === exercise.targetSets) return;
		const saved = await saveExercise({ ...exercise, targetSets: value });
		if (!saved) input.value = String(exercise.targetSets);
	}

	async function onTargetValueChange(event: Event, exercise: RoutineExercise): Promise<void> {
		const input = currentInputValue(event);
		const key = 'ex-target-' + exercise.id;
		const mode = exerciseMode(exercise);
		const current = mode === 'reps' ? exercise.targetReps : exercise.targetDurationSec;
		const maxValue = mode === 'reps' ? MAX_TARGET_REPS : MAX_TARGET_DURATION_SEC;
		const value = parsePositiveInt(input.value, mode === 'reps' ? 'Target reps' : 'Target duration', maxValue);
		if (value === null) {
			setFieldError(key, mode === 'reps' ? 'Target reps must be a whole number between 1 and ' + MAX_TARGET_REPS + '.' : 'Target duration must be whole seconds between 1 and ' + MAX_TARGET_DURATION_SEC + '.');
			input.value = current === null ? '' : String(current);
			return;
		}
		setFieldError(key, null);
		if (value === current) return;
		const patch: Partial<RoutineExercise> =
			mode === 'reps' ? { targetReps: value, targetDurationSec: null } : { targetDurationSec: value, targetReps: null };
		const saved = await saveExercise({ ...exercise, ...patch });
		if (!saved) input.value = String(current ?? '');
	}

	async function onLoadGuidanceChange(event: Event, exercise: RoutineExercise): Promise<void> {
		const value = currentInputValue(event).value;
		if (value === exercise.loadGuidance) return;
		await saveExercise({ ...exercise, loadGuidance: value });
	}

	async function onNotesChange(event: Event, exercise: RoutineExercise): Promise<void> {
		const value = currentInputValue(event).value;
		if (value === exercise.notes) return;
		await saveExercise({ ...exercise, notes: value });
	}

	// --- Reordering ---------------------------------------------------------

	async function moveDay(day: RoutineDay, direction: -1 | 1): Promise<void> {
		const index = days.findIndex((entry) => entry.id === day.id);
		const swapIndex = index + direction;
		if (index === -1 || swapIndex < 0 || swapIndex >= days.length || routine === null) return;
		const previousDays = days;
		const reordered = [...days];
		const moved = reordered[index];
		reordered[index] = reordered[swapIndex];
		reordered[swapIndex] = moved;
		days = reordered;
		const saved = await saveRoutine({ days: reordered.map((entry) => entry.id) });
		if (!saved) {
			days = previousDays;
			return;
		}
		announcement = 'Day ' + day.name + ' moved ' + (direction === -1 ? 'up' : 'down') + '.';
	}

	async function moveExercise(
		day: RoutineDay,
		exercise: RoutineExercise,
		direction: -1 | 1
	): Promise<void> {
		const list = exercisesForDay(day.id, exercises);
		const index = list.findIndex((entry) => entry.id === exercise.id);
		const swapIndex = index + direction;
		if (index === -1 || swapIndex < 0 || swapIndex >= list.length) return;
		const previousExercises = exercises;
		const reordered = [...list];
		const moved = reordered[index];
		reordered[index] = reordered[swapIndex];
		reordered[swapIndex] = moved;
		const renumbered = reordered.map((entry, position) => ({ ...entry, order: position }));
		exercises = [
			...exercises.filter((entry) => entry.routineDayId !== day.id),
			...renumbered
		];
		const changed = renumbered.filter(
			(entry) => entry.order !== list.find((original) => original.id === entry.id)?.order
		);
		const savedOriginals: RoutineExercise[] = [];
		// Roll back rows already saved with their new order and report every
		// restore that fails: restoring local order alone would lie when a
		// rollback write did not land, so callers reload from the repository
		// (as deleteDay does) and show what is actually saved.
		const rollbackSavedOriginals = async (): Promise<string[]> => {
			const failures: string[] = [];
			for (const original of savedOriginals) {
				const restored = await saveExercise(original);
				if (!restored) failures.push(saveError ?? 'A saved row could not be restored.');
			}
			return failures;
		};
		try {
			for (const entry of changed) {
				const saved = await saveExercise(entry);
				if (!saved) {
					const failureMessage =
						catalogueName(exercise.exerciseId) +
						' could not be moved in ' +
						day.name +
						'. ' +
						(saveError ?? 'That reorder could not be saved on this device.');
					// Roll back rows already saved with their new order, then
					// restore the on-screen order and announce the failure
					// instead of claiming the exercise moved. If a rollback
					// write fails, local order is not what is saved, so reload
					// from the repository and keep the failure visible.
					const rollbackFailures = await rollbackSavedOriginals();
					if (rollbackFailures.length > 0) {
						const reloadMessage =
							failureMessage +
							' Some rows could not be restored (' +
							rollbackFailures.join('; ') +
							'). Reloading to show what is actually saved on this device.';
						saveError = reloadMessage;
						announcement = reloadMessage;
						await loadBuilder(routineId);
						// loadBuilder clears saveError; the failure must stay visible.
						saveError = reloadMessage;
						announcement = reloadMessage;
						return;
					}
					exercises = previousExercises;
					saveError = failureMessage;
					announcement = failureMessage;
					return;
				}
				const original = list.find((candidate) => candidate.id === entry.id);
				if (original !== undefined) {
					const savedNow = exercises.find((candidate) => candidate.id === entry.id);
					savedOriginals.push(
						savedNow !== undefined ? { ...original, version: savedNow.version } : original
					);
				}
			}
			announcement =
				catalogueName(exercise.exerciseId) +
				' moved ' +
				(direction === -1 ? 'up' : 'down') +
				' in ' +
				day.name +
				'.';
		} catch (cause) {
			const failureMessage =
				catalogueName(exercise.exerciseId) +
				' could not be moved in ' +
				day.name +
				'. That reorder could not be saved on this device. ' +
				describeCause(cause);
			const rollbackFailures = await rollbackSavedOriginals();
			if (rollbackFailures.length > 0) {
				const reloadMessage =
					failureMessage +
					' Some rows could not be restored (' +
					rollbackFailures.join('; ') +
					'). Reloading to show what is actually saved on this device.';
				saveError = reloadMessage;
				announcement = reloadMessage;
				await loadBuilder(routineId);
				saveError = reloadMessage;
				announcement = reloadMessage;
				return;
			}
			exercises = previousExercises;
			saveError = failureMessage;
			announcement = failureMessage;
		}
	}

	// --- Add / delete -------------------------------------------------------

	async function addDay(): Promise<void> {
		if (routine === null || addingDay) return;
		addingDay = true;
		const now = nowIso();
		let suffix = days.length + 1;
		let name = 'Day ' + suffix;
		while (days.some((day) => day.name === name)) {
			suffix += 1;
			name = 'Day ' + suffix;
		}
		const day: RoutineDay = {
			id: crypto.randomUUID(),
			version: 1,
			createdAt: now,
			updatedAt: now,
			deletedAt: null,
			routineId: routine.id,
			name,
			lightDay: false
		};
		try {
			const savedDay = await routineDaysRepo.put(day);
			days = [...days, savedDay];
			const savedRoutine = await saveRoutine({ days: [...days.map((entry) => entry.id)] });
			if (!savedRoutine) throw new Error('the routine day list could not be saved');
			announcement = 'Day ' + name + ' added. Saved.';
			await tick();
			const nameInput = document.getElementById('day-name-' + savedDay.id) as HTMLInputElement | null;
			nameInput?.focus();
			nameInput?.select();
		} catch (cause) {
			try {
				await routineDaysRepo.delete(day.id);
			} catch {
				// Best-effort compensation; the error below is what matters.
			}
			days = days.filter((entry) => entry.id !== day.id);
			saveError = 'The new day could not be saved on this device. ' + describeCause(cause);
		} finally {
			addingDay = false;
		}
	}

	async function openPicker(dayId: string): Promise<void> {
		pickerDayId = pickerDayId === dayId ? null : dayId;
		pickerQuery = '';
		pickerEquipment = '';
		pickerRegion = '';
		if (pickerDayId === null) return;
		announcement = 'Exercise picker open. Search the catalogue, then add an exercise.';
		await tick();
		document.getElementById('picker-search')?.focus();
	}

	async function closePicker(): Promise<void> {
		const dayId = pickerDayId;
		pickerDayId = null;
		await tick();
		if (dayId !== null) document.getElementById('picker-trigger-' + dayId)?.focus();
	}

	// One window-level Escape handler for both transient panels: a keydown
	// on their non-interactive <section> wrappers would be an a11y warning,
	// and Escape should work from any field inside them. A dialog's own
	// Escape handling wins while one is open.
	function onGlobalKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape') return;
		if (document.querySelector('[role="alertdialog"]') !== null) return;
		if (pickerDayId !== null) {
			event.preventDefault();
			void closePicker();
			return;
		}
		if (preview !== null) {
			event.preventDefault();
			void cancelPreview();
		}
	}

	function clearPickerFilters(): void {
		pickerQuery = '';
		pickerEquipment = '';
		pickerRegion = '';
	}

	async function addExerciseToDay(day: RoutineDay, entry: ExerciseCatalogueEntry): Promise<void> {
		const now = nowIso();
		const record: RoutineExercise = {
			id: crypto.randomUUID(),
			version: 1,
			createdAt: now,
			updatedAt: now,
			deletedAt: null,
			routineDayId: day.id,
			exerciseId: entry.id,
			order: exercisesForDay(day.id, exercises).length,
			targetSets: 3,
			targetReps: 8,
			targetDurationSec: null,
			loadGuidance: '',
			notes: ''
		};
		const checked = v.safeParse(RoutineExerciseSchema, record);
		if (!checked.success) {
			saveError = 'That exercise could not be added: ' + checked.issues.map((i) => i.message).join('; ');
			return;
		}
		try {
			const saved = await routineExercisesRepo.put(checked.output);
			exercises = [...exercises, saved];
			saveError = null;
		} catch (cause) {
			saveError = 'That exercise could not be saved on this device. ' + describeCause(cause);
			return;
		}
		pickerDayId = null;
		announcement = 'Added ' + entry.name + ' to ' + day.name + '. Target sets and reps are saved.';
		await tick();
		document.getElementById('ex-sets-' + record.id)?.focus();
	}

	function requestDeleteDay(day: RoutineDay): void {
		pendingDelete = { kind: 'day', day };
		showDeleteConfirm = true;
	}

	function requestDeleteExercise(day: RoutineDay, exercise: RoutineExercise): void {
		pendingDelete = { kind: 'exercise', exercise, dayName: day.name };
		showDeleteConfirm = true;
	}

	function requestDeleteRoutine(): void {
		if (routine === null) return;
		pendingDelete = { kind: 'routine' };
		routineDeleteError = null;
		showDeleteConfirm = true;
	}

	async function cancelDelete(): Promise<void> {
		const pending = pendingDelete;
		pendingDelete = null;
		await tick();
		const triggerId =
			pending?.kind === 'day'
				? 'delete-day-' + pending.day.id
				: pending?.kind === 'exercise'
					? 'remove-ex-' + pending.exercise.id
					: pending?.kind === 'routine'
						? 'delete-routine-button'
						: null;
		if (triggerId !== null) document.getElementById(triggerId)?.focus();
	}

	async function confirmDelete(): Promise<void> {
		const pending = pendingDelete;
		if (pending === null) return;
		if (pending.kind === 'routine') {
			// The dialog stays open (with any error inside it) until the
			// whole routine is tombstoned and the list is shown.
			await deleteRoutine();
			return;
		}
		showDeleteConfirm = false;
		pendingDelete = null;
		if (pending.kind === 'exercise') {
			await deleteExercise(pending.exercise);
		} else {
			await deleteDay(pending.day);
		}
	}

	async function deleteExercise(exercise: RoutineExercise): Promise<void> {
		const previousExercises = exercises;
		const dayId = exercise.routineDayId;
		const day = days.find((entry) => entry.id === dayId);
		exercises = exercises.filter((entry) => entry.id !== exercise.id);
		try {
			await routineExercisesRepo.delete(exercise.id);
			// Renumber the rest of the day so stored order stays 0..n-1. A
			// renumber failure must not be cleared into a success announcement:
			// the delete has landed, so reload to show the saved order and
			// surface the renumber failure instead of claiming a clean remove.
			const remaining = exercisesForDay(dayId, exercises);
			const renumberFailures: string[] = [];
			for (const [position, entry] of remaining.entries()) {
				if (entry.order !== position) {
					const renumbered = await saveExercise({ ...entry, order: position });
					if (!renumbered) {
						renumberFailures.push(saveError ?? 'A remaining exercise could not be renumbered.');
					}
				}
			}
			if (renumberFailures.length > 0) {
				const failureMessage =
					catalogueName(exercise.exerciseId) +
					' was removed from ' +
					(day?.name ?? 'the day') +
					', but the remaining exercises could not be renumbered (' +
					renumberFailures.join('; ') +
					'). Reloading to show what is actually saved on this device.';
				saveError = failureMessage;
				announcement = failureMessage;
				await loadBuilder(routineId);
				// loadBuilder clears saveError; the failure must stay visible.
				saveError = failureMessage;
				announcement = failureMessage;
				return;
			}
			saveError = null;
			announcement =
				catalogueName(exercise.exerciseId) +
				' removed from ' +
				(day?.name ?? 'the day') +
				'.';
			await tick();
			document.getElementById('exercises-heading-' + dayId)?.focus();
		} catch (cause) {
			exercises = previousExercises;
			saveError = 'That exercise could not be removed on this device. ' + describeCause(cause);
		}
	}

	async function deleteDay(day: RoutineDay): Promise<void> {
		if (routine === null) return;
		const previousDays = days;
		const previousExercises = exercises;
		const previousRoutine = routine;
		const dayExercises = exercisesForDay(day.id, exercises);
		days = days.filter((entry) => entry.id !== day.id);
		exercises = exercises.filter((entry) => entry.routineDayId !== day.id);
		// The stores have no cross-store transaction, so a mid-delete failure
		// is compensated: every row tombstoned so far (and the routine day
		// list, if it was saved) is written back non-deleted in reverse order
		// before state is restored, instead of reloading into a half-deleted
		// routine whose day list still points at tombstoned rows.
		const tombstonedExercises: RoutineExercise[] = [];
		let tombstonedDay: RoutineDay | null = null;
		let routineSavedVersion: number | null = null;
		try {
			for (const exercise of dayExercises) {
				const tombstoned = await routineExercisesRepo.delete(exercise.id);
				if (tombstoned === null) throw new Error('an exercise row could not be found to delete');
				tombstonedExercises.push(tombstoned);
			}
			tombstonedDay = await routineDaysRepo.delete(day.id);
			if (tombstonedDay === null) throw new Error('the day row could not be found to delete');
			const savedRoutine = await saveRoutine({ days: days.map((entry) => entry.id) });
			if (!savedRoutine) throw new Error('the routine day list could not be saved');
			routineSavedVersion = routine?.version ?? null;
			saveError = null;
			announcement = 'Day ' + day.name + ' deleted, with its exercises.';
			await tick();
			document.getElementById('routines-builder-heading')?.focus();
		} catch (cause) {
			const restoredAt = nowIso();
			const restoreFailures: string[] = [];
			let restoredRoutine: Routine | null = null;
			let restoredDay: RoutineDay | null = null;
			const restoredExercises: RoutineExercise[] = [];
			if (routineSavedVersion !== null) {
				try {
					const candidate = {
						...previousRoutine,
						version: routineSavedVersion + 1,
						updatedAt: restoredAt
					};
					await routinesRepo.put(candidate);
					restoredRoutine = candidate;
				} catch (restoreCause) {
					restoreFailures.push(describeCause(restoreCause));
				}
			}
			if (tombstonedDay !== null) {
				try {
					const candidate: RoutineDay = {
						...day,
						version: tombstonedDay.version + 1,
						deletedAt: null,
						updatedAt: restoredAt
					};
					await routineDaysRepo.put(candidate);
					restoredDay = candidate;
				} catch (restoreCause) {
					restoreFailures.push(describeCause(restoreCause));
				}
			}
			for (const tombstoned of tombstonedExercises) {
				const original = dayExercises.find((entry) => entry.id === tombstoned.id);
				if (original === undefined) continue;
				try {
					const candidate: RoutineExercise = {
						...original,
						version: tombstoned.version + 1,
						deletedAt: null,
						updatedAt: restoredAt
					};
					await routineExercisesRepo.put(candidate);
					restoredExercises.push(candidate);
				} catch (restoreCause) {
					restoreFailures.push(describeCause(restoreCause));
				}
			}
			// Local state matches what compensation wrote (versions included);
			// rows that were never tombstoned keep their previous records.
			const restoredDayRecord = restoredDay;
			days =
				restoredDayRecord === null
					? previousDays
					: previousDays.map((entry) => (entry.id === restoredDayRecord.id ? restoredDayRecord : entry));
			exercises = previousExercises.map(
				(entry) => restoredExercises.find((candidate) => candidate.id === entry.id) ?? entry
			);
			routine = restoredRoutine ?? previousRoutine;
			const failureMessage =
				'That day could not be deleted on this device. ' +
				describeCause(cause) +
				(restoreFailures.length > 0
					? ' Some rows could not be restored (' + restoreFailures.join('; ') + '). Reloading to show what is actually saved on this device.'
					: ' The day and its exercises were restored, nothing was deleted.');
			saveError = failureMessage;
			announcement = failureMessage;
			if (restoreFailures.length > 0) {
				await loadBuilder(routineId);
				// loadBuilder clears saveError; the failure must stay visible.
				saveError = failureMessage;
			}
		}
	}

	async function deleteRoutine(): Promise<void> {
		if (routine === null || deletingRoutine) return;
		const previousRoutine = routine;
		const previousDays = days;
		const previousExercises = exercises;
		deletingRoutine = true;
		routineDeleteError = null;
		const tombstonedExercises: RoutineExercise[] = [];
		const tombstonedDays: RoutineDay[] = [];
		let tombstonedRoutine: Routine | null = null;
		let deleted = false;
		try {
			// Children first, routine last: a failure part-way leaves the
			// routine reachable so the restore below can put everything back.
			for (const exercise of previousExercises) {
				const tombstoned = await routineExercisesRepo.delete(exercise.id);
				if (tombstoned === null) throw new Error('an exercise row could not be found to delete');
				tombstonedExercises.push(tombstoned);
			}
			for (const day of previousDays) {
				const tombstoned = await routineDaysRepo.delete(day.id);
				if (tombstoned === null) throw new Error('a day row could not be found to delete');
				tombstonedDays.push(tombstoned);
			}
			tombstonedRoutine = await routinesRepo.delete(previousRoutine.id);
			if (tombstonedRoutine === null) throw new Error('the routine row could not be found to delete');
			deleted = true;
		} catch (cause) {
			const restoredAt = nowIso();
			const restoreFailures: string[] = [];
			if (tombstonedRoutine !== null) {
				try {
					await routinesRepo.put({
						...previousRoutine,
						version: tombstonedRoutine.version + 1,
						deletedAt: null,
						updatedAt: restoredAt
					});
				} catch (restoreCause) {
					restoreFailures.push(describeCause(restoreCause));
				}
			}
			for (const tombstoned of [...tombstonedDays].reverse()) {
				const original = previousDays.find((day) => day.id === tombstoned.id);
				if (original === undefined) continue;
				try {
					await routineDaysRepo.put({
						...original,
						version: tombstoned.version + 1,
						deletedAt: null,
						updatedAt: restoredAt
					});
				} catch (restoreCause) {
					restoreFailures.push(describeCause(restoreCause));
				}
			}
			for (const tombstoned of [...tombstonedExercises].reverse()) {
				const original = previousExercises.find((exercise) => exercise.id === tombstoned.id);
				if (original === undefined) continue;
				try {
					await routineExercisesRepo.put({
						...original,
						version: tombstoned.version + 1,
						deletedAt: null,
						updatedAt: restoredAt
					});
				} catch (restoreCause) {
					restoreFailures.push(describeCause(restoreCause));
				}
			}
			// Show what is actually saved rather than a guessed mixed state.
			await loadBuilder(routineId);
			routineDeleteError =
				'That routine could not be deleted on this device. ' +
				describeCause(cause) +
				(restoreFailures.length > 0
					? ' Some rows could not be restored (' +
						restoreFailures.join('; ') +
						'). Reloaded to show what is actually saved.'
					: ' Nothing was deleted.');
			return;
		} finally {
			deletingRoutine = false;
		}
		if (!deleted) return;
		pendingDelete = null;
		showDeleteConfirm = false;
		announcement =
			previousRoutine.name + ' deleted, with its days and exercises. Past sessions stay in your history.';
		await goto('/train/routines');
		await tick();
		document.getElementById('routines-heading')?.focus();
	}

	// --- Start from routine ---------------------------------------------------

	async function openPreview(day: RoutineDay): Promise<void> {
		startError = null;
		preview = null;
		const dayExercises = exercisesForDay(day.id, exercises);
		if (dayExercises.length === 0) {
			saveError = 'Add at least one exercise to ' + day.name + ' before starting it.';
			return;
		}
		try {
			const [workoutResult, setResult] = await Promise.all([
				workoutsRepo.list(),
				setsRepo.list()
			]);
			performanceHistory = performanceSetsFrom(workoutResult.records, setResult.records);
			lastStartedDayId = mostRecentRoutineDayId(
				workoutResult.records.filter((workout) => workout.routineId === routine?.id),
				days
			);
		} catch (cause) {
			saveError =
				'Recent workouts could not be read, so progression cannot be planned yet. ' +
				describeCause(cause);
			return;
		}
		const previewToday = todayIsoDate();
		todayIso = previewToday;
		const previewWeekIndex =
			routine === null ? 1 : weekIndexFromAnchor(anchorDateOf(routine), previewToday);
		const previewDeload =
			routine === null ? false : isDeloadWeek(previewWeekIndex, routine.deloadEveryWeeks);
		preview = {
			dayId: day.id,
			dayName: day.name,
			lightDay: day.lightDay,
			deload: previewDeload,
			weekIndex: previewWeekIndex,
			today: previewToday,
			exercises: dayExercises,
			lines: dayExercises.map((exercise) => ({
				exerciseId: exercise.exerciseId,
				name: catalogueName(exercise.exerciseId),
				plan: planExercise(exercise, performanceHistory, previewDeload, unitsPreference),
				loadGuidance: exercise.loadGuidance ?? ''
			}))
		};
		await tick();
		document.getElementById('start-preview-heading')?.focus();
	}

	async function cancelPreview(): Promise<void> {
		const dayId = preview?.dayId ?? null;
		preview = null;
		startError = null;
		await tick();
		if (dayId !== null) document.getElementById('start-preview-trigger-' + dayId)?.focus();
	}

	async function confirmStart(): Promise<void> {
		if (preview === null || routine === null || starting) return;
		const freshToday = todayIsoDate();
		todayIso = freshToday;
		if (freshToday !== preview.today) {
			startError =
				'The date has changed since this preview was opened, so the week and deload plan may be stale. Close this preview and open it again to start with today\'s date.';
			return;
		}
		starting = true;
		startError = null;
		const currentPreview = preview;
		const signature =
			currentPreview.dayId +
			'|' +
			currentPreview.today +
			'|' +
			currentPreview.weekIndex +
			'|' +
			(currentPreview.deload ? 'deload' : 'normal') +
			'|' +
			currentPreview.exercises.map((exercise) => exercise.id + ':' + exercise.version).join(',');
		if (pendingStart !== null && pendingStart.signature !== signature) {
			pendingStart = null;
		}
		if (pendingStart === null) {
			const now = nowIso();
			const workoutId = crypto.randomUUID();
			let planned: WorkoutSet[];
			try {
				planned = buildPlannedSets({
					workoutId,
					exercises: currentPreview.exercises,
					history: performanceHistory,
					deload: currentPreview.deload,
					nowIso: now,
					makeId: () => crypto.randomUUID()
				});
			} catch (cause) {
				starting = false;
				startError = 'The planned session could not be built. ' + describeCause(cause);
				return;
			}
			const workout: Workout = {
				id: workoutId,
				version: 1,
				createdAt: now,
				updatedAt: now,
				deletedAt: null,
				date: currentPreview.today,
				title: routine.name + ' — ' + currentPreview.dayName,
				routineId: routine.id,
				routineDayId: currentPreview.dayId,
				placeId: null,
				notes: routineProvenanceNotes(
					currentPreview.dayName,
					currentPreview.deload,
					currentPreview.weekIndex
				),
				finishedAt: null
			};
			pendingStart = { signature, workout, planned };
		}
		const attempt = pendingStart;
		const writtenSetIds: string[] = [];
		try {
			await workoutsRepo.put(attempt.workout);
			for (const plannedSet of attempt.planned) {
				await setsRepo.put(plannedSet);
				writtenSetIds.push(plannedSet.id);
			}
			pendingStart = null;
			starting = false;
			await goto('/train/session/' + attempt.workout.id);
		} catch (cause) {
			for (const setId of writtenSetIds) {
				try {
					await setsRepo.delete(setId);
				} catch {
					// Best-effort: retry reuses the same ids.
				}
			}
			try {
				await workoutsRepo.delete(attempt.workout.id);
			} catch {
				// Best-effort, as above.
			}
			starting = false;
			startError =
				'The session could not be saved on this device yet. ' +
				describeCause(cause) +
				' Nothing is lost and no half-saved session was left behind: starting again reuses the same planned session.';
		}
	}

	function planSummary(line: PreviewLine): string {
		const { plan } = line;
		const target =
			plan.reps !== null
				? plan.reps + ' reps'
				: plan.durationSec !== null
					? plan.durationSec + ' sec'
					: 'no target';
		const load = plan.loadKg !== null ? ' @ ' + formatLoadKg(plan.loadKg, unitsPreference) : '';
		return plan.sets + ' × ' + target + load;
	}

</script>

<svelte:window onkeydown={onGlobalKeydown} />

<div class="w-full">
	<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">Routines</p>

	{#if status === 'loading'}
		<h1
			class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl"
		>
			Loading routine…
		</h1>
		<div aria-busy="true" aria-label="Loading routine" class="mt-6">
			<div class="space-y-3" aria-hidden="true">
				<div class="h-24 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
				<div class="h-24 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
			</div>
			<p class="mt-4 text-base text-muted-foreground">Reading the routine saved on this device.</p>
		</div>
	{:else if status === 'error'}
		<h1
			class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl"
		>
			Routine could not be opened
		</h1>
		<Card.Root class="mt-6 w-full" role="alert">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">
					Something went wrong
				</Card.Title>
				<Card.Description class="text-base">
					This routine could not be read from this device. {errorMessage ?? ''}
				</Card.Description>
			</Card.Header>
			<Card.Footer>
				<Button href="/train/routines" variant="outline" class="min-h-11 w-full px-4 text-base sm:w-auto">
					<ArrowLeft aria-hidden="true" /> Back to routines
				</Button>
			</Card.Footer>
		</Card.Root>
	{:else if status === 'not-found' || routine === null}
		<h1
			class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl"
		>
			Routine not found
		</h1>
		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">
					Not on this device
				</Card.Title>
				<Card.Description class="text-base">
					This routine is not saved on this device, so there is nothing to edit. It may have
					been created on another device and not synced yet.
				</Card.Description>
			</Card.Header>
			<Card.Footer class="flex flex-col gap-3 sm:flex-row">
				<Button href="/train/routines" class="min-h-11 w-full px-4 text-base sm:w-auto">
					Back to routines
				</Button>
				<Button href="/train" variant="outline" class="min-h-11 w-full px-4 text-base sm:w-auto">
					Go to Train
				</Button>
			</Card.Footer>
		</Card.Root>
	{:else}
		<div class="flex flex-wrap items-start justify-between gap-4">
			<div class="min-w-0 flex-1 basis-64">
				<h1
					id="routines-builder-heading"
					tabindex="-1"
					title={routine.name}
					class="mt-2 line-clamp-2 font-heading text-4xl font-semibold uppercase leading-tight tracking-wide sm:text-5xl"
				>
					{routine.name}
				</h1>
				<p class="mt-3 text-base leading-relaxed text-muted-foreground">
					Week {weekIndex} · {days.length}
					{days.length === 1 ? 'day template' : 'day templates'} ·
					{routine.weeklyTarget === 0
						? 'no weekly target'
						: routine.weeklyTarget + (routine.weeklyTarget === 1 ? ' day' : ' days') + ' a week target'} ·
					weeks count from {formattedDate(anchorDate)}
				</p>
				{#if deloadNow}
					<p class="mt-2 max-w-prose text-base font-medium text-foreground">
						Deload week: starting any day this week plans 1 set at 60% of the planned load.
					</p>
				{:else if routine.deloadEveryWeeks !== null}
					<p class="mt-2 text-base text-muted-foreground">
						Deload every {routine.deloadEveryWeeks} weeks (next deload: week {nextDeloadWeekIndex(
							weekIndex,
							routine.deloadEveryWeeks
						)}).
					</p>
				{:else}
					<p class="mt-2 text-base text-muted-foreground">No deload weeks set.</p>
				{/if}
				{#if routine.isRotation && nextUpDayName !== null}
					<p class="mt-1 text-base text-muted-foreground">
						Next up in rotation: <span class="font-medium text-foreground">{nextUpDayName}</span>
					</p>
				{/if}
			</div>
			<Button
				href="/train/routines"
				variant="outline"
				class="min-h-11 shrink-0 px-4 text-base"
			>
				<ArrowLeft aria-hidden="true" /> All routines
			</Button>
		</div>

		{#if saveError}
			<p
				role="alert"
				class="mt-4 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive"
			>
				{saveError}
			</p>
		{/if}
		<p class="sr-only" role="status" aria-live="polite">{announcement}</p>

		{#if corruptCount > 0}
			<Card.Root class="mt-4 w-full" role="alert">
				<Card.Header>
					<Card.Title class="font-heading text-2xl uppercase tracking-wide">
						Some saved records could not be read
					</Card.Title>
					<Card.Description class="text-base">
						{corruptCount}
						{corruptCount === 1 ? 'saved record' : 'saved records'} on this device failed its
						check and {corruptCount === 1 ? 'is' : 'are'} not shown here. Those records were
						left untouched, nothing was deleted.
					</Card.Description>
				</Card.Header>
				<Card.Footer>
					<Button type="button" onclick={() => (reloadCount += 1)} class="min-h-11 px-4 text-base">
						<RotateCcw aria-hidden="true" /> Try reading again
					</Button>
				</Card.Footer>
			</Card.Root>
		{/if}

		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">
					Routine settings
				</Card.Title>
				<Card.Description class="text-base">
					Every change saves on this device straight away. No save button needed.
				</Card.Description>
			</Card.Header>
			<Card.Content class="space-y-5">
				<div class="max-w-md">
					<Label for="routine-name" class="text-base font-medium">Routine name</Label>
					<Input
						id="routine-name"
						type="text"
						value={routine.name}
						autocomplete="off"
						aria-invalid={fieldError('routine-name') !== undefined}
						aria-describedby={fieldError('routine-name') ? 'routine-name-error' : undefined}
						onchange={onRoutineNameChange}
						class="mt-2 min-h-11 text-base md:text-base"
					/>
					{#if fieldError('routine-name')}
						<p id="routine-name-error" role="alert" class="mt-2 text-sm leading-snug text-destructive">
							{fieldError('routine-name')}
						</p>
					{/if}
				</div>

				<div class="grid gap-5 sm:grid-cols-2">
					<div>
						<Label for="weekly-target" class="text-base font-medium">
							Weekly target (days per week)
						</Label>
						<NativeSelect.Root
							id="weekly-target"
							value={String(routine.weeklyTarget)}
							onchange={onWeeklyTargetChange}
							aria-invalid={fieldError('weekly-target') !== undefined}
							aria-describedby={fieldError('weekly-target')
								? 'weekly-target-error'
								: routine.weeklyTarget > days.length
									? 'weekly-target-help weekly-target-warning'
									: 'weekly-target-help'}
							class="mt-2 min-h-11 w-full [&_select]:h-11 [&_select]:min-h-11"
						>
							{#each WEEK_TARGET_OPTIONS as option (option)}
								<NativeSelect.Option value={String(option)}>
									{option === 0
										? '0 days (no weekly target)'
										: option + (option === 1 ? ' day' : ' days')}
								</NativeSelect.Option>
							{/each}
						</NativeSelect.Root>
						<p id="weekly-target-help" class="mt-2 text-sm leading-snug text-muted-foreground">
							How many days a week you aim to train with this routine. 0 means no weekly
							target. This is informational for the routine: Progress measures its weekly
							goal from your profile goal in More (or the default of 3 when none is set),
							so changing this does not change the Progress goal.
						</p>
						{#if routine.weeklyTarget > days.length}
							<p
								id="weekly-target-warning"
								role="status"
								class="mt-2 rounded-lg border border-border bg-muted px-3 py-2 text-sm leading-snug"
							>
								Your target is {routine.weeklyTarget} days but this routine has {days.length}
								{days.length === 1 ? 'day template' : 'day templates'}. Add another day
								template or lower the target.
							</p>
						{/if}
						{#if fieldError('weekly-target')}
							<p id="weekly-target-error" role="alert" class="mt-2 text-sm leading-snug text-destructive">
								{fieldError('weekly-target')}
							</p>
						{/if}
					</div>

					<div>
						<Label for="deload-weeks" class="text-base font-medium">Deload every N weeks</Label>
						<Input
							id="deload-weeks"
							type="number"
							inputmode="numeric"
							min="1"
							max="52"
							step="1"
							value={routine.deloadEveryWeeks === null ? '' : String(routine.deloadEveryWeeks)}
							disabled={routine.deloadEveryWeeks === null}
							placeholder="Off"
							aria-invalid={fieldError('deload-weeks') !== undefined}
							aria-describedby={fieldError('deload-weeks')
								? 'deload-weeks-error'
								: 'deload-weeks-help'}
							onchange={onDeloadWeeksChange}
							class="mt-2 min-h-11 text-base md:text-base"
						/>
						<p id="deload-weeks-help" class="mt-2 text-sm leading-snug text-muted-foreground">
							Turn deload weeks off with the switch below, or set how often they come.
						</p>
						{#if fieldError('deload-weeks')}
							<p id="deload-weeks-error" role="alert" class="mt-2 text-sm leading-snug text-destructive">
								{fieldError('deload-weeks')}
							</p>
						{/if}
					</div>
				</div>

				<div class="flex min-h-11 flex-wrap items-center justify-between gap-3">
					<div class="min-w-0">
						<Label for="rotation-switch" class="text-base font-medium">Rotate through days</Label>
						<p class="mt-1 text-sm leading-snug text-muted-foreground">
							When on, the next day in order is suggested after each session. When off, you
							pick a day each time.
						</p>
					</div>
					<Switch
						id="rotation-switch"
						checked={routine.isRotation}
						onCheckedChange={onRotationChange}
						aria-label="Rotate through days in order"
						class="shrink-0"
					/>
				</div>

				<div class="flex min-h-11 flex-wrap items-center justify-between gap-3">
					<div class="min-w-0">
						<Label for="deload-switch" class="text-base font-medium">Deload weeks</Label>
						<p class="mt-1 text-sm leading-snug text-muted-foreground">{DELOAD_RULE_TEXT}</p>
					</div>
					<Switch
						id="deload-switch"
						checked={routine.deloadEveryWeeks !== null}
						onCheckedChange={onDeloadToggle}
						aria-label="Turn deload weeks on or off"
						class="shrink-0"
					/>
				</div>

				<p class="max-w-prose text-sm leading-snug text-muted-foreground">
					{progressionRuleText(unitsPreference)}
				</p>
			</Card.Content>
		</Card.Root>

		<section aria-labelledby="day-templates-heading" class="mt-10">
			<div class="flex flex-wrap items-center justify-between gap-3">
				<h2
					id="day-templates-heading"
					class="font-heading text-3xl font-semibold uppercase tracking-wide"
				>
					Day templates
				</h2>
				<Button
					type="button"
					variant="outline"
					disabled={addingDay}
					onclick={addDay}
					class="min-h-11 px-4 text-base"
				>
					<Plus aria-hidden="true" /> Add day
				</Button>
			</div>

			{#if days.length === 0}
				<Card.Root class="mt-4 w-full">
					<Card.Header>
						<Card.Title class="font-heading text-2xl uppercase tracking-wide">
							No days yet
						</Card.Title>
						<Card.Description class="text-base">
							Add your first day template, then add exercises to it from the catalogue. Each
							change saves straight away.
						</Card.Description>
					</Card.Header>
					<Card.Footer>
						<Button
							type="button"
							disabled={addingDay}
							onclick={addDay}
							class="min-h-11 w-full px-4 text-base sm:w-auto"
						>
							<Plus aria-hidden="true" /> Add your first day
						</Button>
					</Card.Footer>
				</Card.Root>
			{:else}
				<div class="mt-4 space-y-5">
					{#each days as day, dayIndex (day.id)}
						{@const dayExercises = exercisesForDay(day.id, exercises)}
						<Card.Root class="w-full">
							<Card.Header class="space-y-3">
								<div class="flex flex-wrap items-start justify-between gap-3">
									<div class="min-w-0 flex-1 basis-56">
										<h3
											title={day.name}
											class="line-clamp-2 font-heading text-2xl font-semibold uppercase leading-tight tracking-wide"
										>
											{day.name}
										</h3>
										<div class="mt-2 flex flex-wrap gap-2">
											{#if day.id === nextUpDayId}
												<Badge variant="default">Next in rotation</Badge>
											{/if}
											{#if day.lightDay}
												<Badge variant="secondary">Light day</Badge>
											{/if}
											{#if deloadNow}
												<Badge variant="outline">Deload week</Badge>
											{/if}
										</div>
									</div>
									<div class="flex shrink-0 flex-wrap gap-2">
										<Button
											type="button"
											variant="outline"
											aria-label={'Move day ' + day.name + ' up'}
											disabled={dayIndex === 0}
											onclick={() => void moveDay(day, -1)}
											class="min-h-11 min-w-11"
										>
											<ArrowUp aria-hidden="true" class="size-5" />
										</Button>
										<Button
											type="button"
											variant="outline"
											aria-label={'Move day ' + day.name + ' down'}
											disabled={dayIndex === days.length - 1}
											onclick={() => void moveDay(day, 1)}
											class="min-h-11 min-w-11"
										>
											<ArrowDown aria-hidden="true" class="size-5" />
										</Button>
										<Button
											type="button"
											id={'delete-day-' + day.id}
											variant="outline"
											aria-label={'Delete day ' + day.name}
											onclick={() => requestDeleteDay(day)}
											class="min-h-11 min-w-11 text-destructive"
										>
											<Trash aria-hidden="true" class="size-5" />
										</Button>
									</div>
								</div>
							</Card.Header>
							<Card.Content class="space-y-5">
								<div class="grid gap-5 sm:grid-cols-2">
									<div>
										<Label for={'day-name-' + day.id} class="text-base font-medium">
											Day name
										</Label>
										<Input
											id={'day-name-' + day.id}
											type="text"
											value={day.name}
											autocomplete="off"
											aria-invalid={fieldError('day-name-' + day.id) !== undefined}
											aria-describedby={fieldError('day-name-' + day.id)
												? 'day-name-' + day.id + '-error'
												: undefined}
											onchange={(event: Event) => void onDayNameChange(event, day)}
											class="mt-2 min-h-11 text-base md:text-base"
										/>
										{#if fieldError('day-name-' + day.id)}
											<p
												id={'day-name-' + day.id + '-error'}
												role="alert"
												class="mt-2 text-sm leading-snug text-destructive"
											>
												{fieldError('day-name-' + day.id)}
											</p>
										{/if}
									</div>
									<div class="flex min-h-11 items-center justify-between gap-3 self-start pt-0 sm:pt-8">
										<Label for={'day-light-' + day.id} class="text-base font-medium">
											Light day (display only)
										</Label>
										<Switch
											id={'day-light-' + day.id}
											checked={day.lightDay}
											onCheckedChange={(checked: boolean) => void onLightDayChange(checked, day)}
											aria-label={'Mark ' + day.name + ' as a light day'}
											class="shrink-0"
										/>
									</div>
								</div>

								<div>
									<h4
										id={'exercises-heading-' + day.id}
										tabindex="-1"
										class="text-base font-semibold"
									>
										Exercises in {day.name}
									</h4>
									{#if dayExercises.length === 0}
										<p class="mt-2 text-base text-muted-foreground">
											No exercises in this day yet. Add one from the catalogue below.
										</p>
									{:else}
										<ol class="mt-3 list-none space-y-3 p-0" aria-label={'Exercises in ' + day.name}>
											{#each dayExercises as exercise, exerciseIndex (exercise.id)}
												{@const mode = exerciseMode(exercise)}
												{@const entry = catalogueById.get(exercise.exerciseId)}
												<li class="rounded-lg border border-border bg-background p-3">
													<div class="flex flex-wrap items-start gap-3">
														<div
															class="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground"
															aria-hidden="true"
														>
															{#if entry}
																<ExerciseArt artId={entry.artId} name={entry.name} />
															{:else}
																<span class="px-1 text-center text-sm leading-snug">
																	Not in catalogue
																</span>
															{/if}
														</div>
														<div class="min-w-0 flex-1 basis-48">
															<h4
																title={catalogueName(exercise.exerciseId)}
																class="line-clamp-2 text-base font-semibold leading-snug"
															>
																{exerciseIndex + 1}. {catalogueName(exercise.exerciseId)}
															</h4>
															{#if entry}
																<p class="mt-1 text-sm leading-snug text-muted-foreground">
																	{entry.primaryMuscles.map(regionLabel).join(', ')} · {equipmentLabel(
																		entry.equipment
																	)}
																</p>
															{/if}
														</div>
														<div class="flex shrink-0 gap-2">
															<Button
																type="button"
																variant="outline"
																aria-label={'Move ' +
																	catalogueName(exercise.exerciseId) +
																	' up in ' +
																	day.name}
																disabled={exerciseIndex === 0}
																onclick={() => void moveExercise(day, exercise, -1)}
																class="min-h-11 min-w-11"
															>
																<ArrowUp aria-hidden="true" class="size-5" />
															</Button>
															<Button
																type="button"
																variant="outline"
																aria-label={'Move ' +
																	catalogueName(exercise.exerciseId) +
																	' down in ' +
																	day.name}
																disabled={exerciseIndex === dayExercises.length - 1}
																onclick={() => void moveExercise(day, exercise, 1)}
																class="min-h-11 min-w-11"
															>
																<ArrowDown aria-hidden="true" class="size-5" />
															</Button>
															<Button
																type="button"
																id={'remove-ex-' + exercise.id}
																variant="outline"
																aria-label={'Remove ' +
																	catalogueName(exercise.exerciseId) +
																	' from ' +
																	day.name}
																onclick={() => requestDeleteExercise(day, exercise)}
																class="min-h-11 min-w-11 text-destructive"
															>
																<Trash aria-hidden="true" class="size-5" />
															</Button>
														</div>
													</div>

													<div class="mt-3 grid gap-4 sm:grid-cols-2">
														<div>
															<Label for={'ex-sets-' + exercise.id} class="text-base font-medium">
																Target sets
															</Label>
															<Input
																id={'ex-sets-' + exercise.id}
																type="number"
																inputmode="numeric"
																min="1"
																max={MAX_TARGET_SETS}
																value={String(exercise.targetSets)}
																aria-invalid={fieldError('ex-sets-' + exercise.id) !== undefined}
																aria-describedby={fieldError('ex-sets-' + exercise.id)
																	? 'ex-sets-' + exercise.id + '-error'
																	: undefined}
																onchange={(event: Event) => void onTargetSetsChange(event, exercise)}
																class="mt-2 min-h-11 text-base tabular-nums md:text-base"
															/>
															{#if fieldError('ex-sets-' + exercise.id)}
																<p
																	id={'ex-sets-' + exercise.id + '-error'}
																	role="alert"
																	class="mt-2 text-sm leading-snug text-destructive"
																>
																	{fieldError('ex-sets-' + exercise.id)}
																</p>
															{/if}
														</div>
														<div>
															<span id={'ex-mode-label-' + exercise.id} class="text-base font-medium">
																Target by
															</span>
															<div
																class="mt-2 flex gap-2"
																role="group"
																aria-labelledby={'ex-mode-label-' + exercise.id}
															>
																<Button
																	type="button"
																	variant={mode === 'reps' ? 'default' : 'outline'}
																	aria-pressed={mode === 'reps'}
																	onclick={() => void onExerciseMode(exercise, 'reps')}
																	class="min-h-11 flex-1 px-3 text-base"
																>
																	Reps
																</Button>
																<Button
																	type="button"
																	variant={mode === 'duration' ? 'default' : 'outline'}
																	aria-pressed={mode === 'duration'}
																	onclick={() => void onExerciseMode(exercise, 'duration')}
																	class="min-h-11 flex-1 px-3 text-base"
																>
																	Duration
																</Button>
															</div>
															<Label
																for={'ex-target-' + exercise.id}
																class="mt-3 block text-base font-medium"
															>
																{mode === 'reps' ? 'Target reps' : 'Target duration (seconds)'}
															</Label>
															<Input
																id={'ex-target-' + exercise.id}
																type="number"
																inputmode="numeric"
                                                                min="1"
																max={mode === 'reps' ? MAX_TARGET_REPS : MAX_TARGET_DURATION_SEC}
																value={String(
																	mode === 'reps'
																		? (exercise.targetReps ?? '')
																		: (exercise.targetDurationSec ?? '')
																)}
																aria-invalid={fieldError('ex-target-' + exercise.id) !== undefined}
																aria-describedby={fieldError('ex-target-' + exercise.id)
																	? 'ex-target-' + exercise.id + '-error'
																	: undefined}
																onchange={(event: Event) => void onTargetValueChange(event, exercise)}
																class="mt-2 min-h-11 text-base tabular-nums md:text-base"
															/>
															{#if fieldError('ex-target-' + exercise.id)}
																<p
																	id={'ex-target-' + exercise.id + '-error'}
																	role="alert"
																	class="mt-2 text-sm leading-snug text-destructive"
																>
																	{fieldError('ex-target-' + exercise.id)}
																</p>
															{/if}
														</div>
														<div>
															<Label for={'ex-load-' + exercise.id} class="text-base font-medium">
																Load guidance (optional, display only)
															</Label>
															<Input
																id={'ex-load-' + exercise.id}
																type="text"
																value={exercise.loadGuidance ?? ''}
																placeholder={unitsPreference === 'imperial' ? 'For example: start near 132 lb' : 'For example: start near 60 kg'}
																autocomplete="off"
																aria-describedby={'ex-load-' + exercise.id + '-help'}
																onchange={(event: Event) => void onLoadGuidanceChange(event, exercise)}
																class="mt-2 min-h-11 text-base md:text-base"
															/>
															<p id={'ex-load-' + exercise.id + '-help'} class="mt-2 text-sm leading-snug text-muted-foreground">
																Shown in the start preview only; it does not change the planned load.
															</p>
														</div>
														<div>
															<Label for={'ex-notes-' + exercise.id} class="text-base font-medium">
																Notes (optional)
															</Label>
															<Input
																id={'ex-notes-' + exercise.id}
																type="text"
																value={exercise.notes}
																placeholder="Cues for this exercise"
																autocomplete="off"
																onchange={(event: Event) => void onNotesChange(event, exercise)}
																class="mt-2 min-h-11 text-base md:text-base"
															/>
														</div>
													</div>
												</li>
											{/each}
										</ol>
									{/if}
								</div>

								<div class="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center">
									<Button
										type="button"
										id={'start-preview-trigger-' + day.id}
										onclick={() => void openPreview(day)}
										class="min-h-11 w-full px-4 text-base sm:w-auto"
										aria-label={'Start a session from day ' + day.name}
									>
										<Play aria-hidden="true" /> Start from {day.name}
									</Button>
									<Button
										type="button"
										variant="outline"
										id={'picker-trigger-' + day.id}
										aria-expanded={pickerDayId === day.id}
										aria-controls={'picker-' + day.id}
										onclick={() => void openPicker(day.id)}
										class="min-h-11 w-full px-4 text-base sm:w-auto"
									>
										<Plus aria-hidden="true" />
										{pickerDayId === day.id ? 'Close exercise picker' : 'Add exercise'}
									</Button>
									{#if dayExercises.length === 0}
										<p class="text-base text-muted-foreground">
											Add at least one exercise before starting this day.
										</p>
									{/if}
								</div>

								{#if preview !== null && preview.dayId === day.id}
									<section
										aria-labelledby="start-preview-heading"
										class="rounded-lg border border-border bg-muted/40 p-4"
									>
										<h3
											id="start-preview-heading"
											tabindex="-1"
											class="font-heading text-xl font-semibold uppercase tracking-wide"
										>
											Start {preview.dayName}?
										</h3>
										<p class="mt-2 text-base leading-relaxed text-muted-foreground">
											From routine {routine.name} · week {preview.weekIndex}
											{preview.deload ? ' · deload week' : ''}
											{preview.lightDay ? ' · light day (display only)' : ''}
										</p>
										{#if preview.deload}
											<p class="mt-2 text-base font-medium text-foreground">
												Deload week: each exercise is planned as 1 set at 60% of its planned
												load.
											</p>
										{/if}
										<ul class="mt-3 list-none space-y-2 p-0" aria-label="Planned sets">
											{#each preview.lines as line (line.exerciseId)}
												<li class="rounded-lg border border-border bg-card px-3 py-2">
													<p class="text-base font-medium">
														<span title={line.name} class="line-clamp-1">{line.name}</span>
														<span class="tabular-nums text-muted-foreground">
															— {planSummary(line)}
														</span>
													</p>
													<p class="mt-1 text-sm leading-snug text-muted-foreground">
														{line.plan.note}
													</p>
													{#if line.loadGuidance}
														<p class="mt-1 text-sm leading-snug text-muted-foreground">
															Guidance (display only): {line.loadGuidance}
														</p>
													{/if}
												</li>
											{/each}
										</ul>
										{#if startError}
											<p
												role="alert"
												class="mt-3 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive"
											>
												{startError}
											</p>
										{/if}
										<div class="mt-4 flex flex-col gap-3 sm:flex-row">
											<Button
												type="button"
												disabled={starting}
												onclick={() => void confirmStart()}
												class="min-h-11 w-full px-5 text-base sm:w-auto"
											>
												<Play aria-hidden="true" />
												{starting ? 'Starting…' : 'Start session'}
											</Button>
											<Button
												type="button"
												variant="outline"
												disabled={starting}
												onclick={() => void cancelPreview()}
												class="min-h-11 w-full px-4 text-base sm:w-auto"
											>
												Not yet
											</Button>
										</div>
									</section>
								{/if}

								{#if pickerDayId === day.id}
									<section
										id={'picker-' + day.id}
										aria-labelledby={'picker-heading-' + day.id}
									>
										<h3
											id={'picker-heading-' + day.id}
											class="font-heading text-xl font-semibold uppercase tracking-wide"
										>
											Add exercise to {day.name}
										</h3>
										{#if catalogueError !== null}
											<Card.Root class="mt-3 w-full" role="alert">
												<Card.Header>
													<Card.Title class="font-heading text-xl uppercase tracking-wide">
														Exercises could not be loaded
													</Card.Title>
													<Card.Description class="text-base">
														The exercise catalogue on this device did not pass its check. {catalogueError}
													</Card.Description>
												</Card.Header>
												<Card.Footer>
													<Button
														type="button"
														onclick={() => (reloadCount += 1)}
														class="min-h-11 px-4 text-base"
													>
														<RotateCcw aria-hidden="true" /> Try loading again
													</Button>
												</Card.Footer>
											</Card.Root>
										{:else}
											<div class="mt-3 rounded-lg border border-border bg-background">
												<div class="border-b border-border bg-card px-3 py-3">
													<div class="mt-3 grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
														<div class="min-w-0">
															<Label for="picker-search" class="text-base font-medium">
																Search exercises
															</Label>
															<div class="relative mt-2">
																<Search
																	aria-hidden="true"
																	class="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground"
																/>
																<Input
																	id="picker-search"
																	type="search"
																	bind:value={pickerQuery}
																	placeholder="Try bench, press-up or air squat"
																	autocomplete="off"
																	class="min-h-11 pl-11 pr-3 text-base md:text-base"
																/>
															</div>
														</div>
														<div>
															<Label for="picker-equipment" class="text-base font-medium">
																Equipment
															</Label>
															<NativeSelect.Root
																id="picker-equipment"
																value={pickerEquipment}
																onchange={(event: Event) => {
																	pickerEquipment = (event.currentTarget as HTMLSelectElement)
																		.value as Equipment | '';
																}}
																class="mt-2 min-h-11 w-full sm:w-52 [&_select]:h-11 [&_select]:min-h-11"
															>
																<NativeSelect.Option value="">All equipment</NativeSelect.Option>
																{#each Equipments as equipment (equipment)}
																	<NativeSelect.Option value={equipment}>
																		{equipmentLabel(equipment)}
																	</NativeSelect.Option>
																{/each}
															</NativeSelect.Root>
														</div>
													</div>
													<div class="mt-3" role="group" aria-label="Filter by muscle">
														<div class="flex gap-2 overflow-x-auto pb-1">
															<Button
																type="button"
																variant={pickerRegion === '' ? 'default' : 'outline'}
																aria-pressed={pickerRegion === ''}
																onclick={() => (pickerRegion = '')}
																class="min-h-11 shrink-0 px-4 text-base"
															>
																All muscles
															</Button>
															{#each ALL_REGIONS as region (region)}
																<Button
																	type="button"
																	variant={pickerRegion === region ? 'default' : 'outline'}
																	aria-pressed={pickerRegion === region}
																	onclick={() => (pickerRegion = pickerRegion === region ? '' : region)}
																	class="min-h-11 shrink-0 px-4 text-base"
																>
																	{regionLabel(region)}
																</Button>
															{/each}
														</div>
													</div>
													<div class="mt-3 flex flex-wrap items-center gap-3">
														<p class="text-base font-medium" role="status" aria-live="polite">
															{#if pickerCapped.capped}
																Showing {pickerCapped.visible.length} of {pickerCapped.total} exercises
															{:else}
																{pickerFiltered.length}
																{pickerFiltered.length === 1 ? ' exercise found' : ' exercises found'}
															{/if}
														</p>
														{#if pickerHasFilters}
															<Button
																type="button"
																variant="outline"
																onclick={clearPickerFilters}
																class="min-h-11 px-4 text-base"
															>
																Clear filters
															</Button>
														{/if}
													</div>
													{#if pickerCapped.capped && !pickerHasFilters}
														<p class="mt-2 text-base text-muted-foreground">
															Pick a muscle above or search by name to see the rest.
														</p>
													{/if}
												</div>
												<ScrollArea
													bind:viewportRef={pickerViewport}
													class="h-[60svh] w-full rounded-b-lg sm:h-[65svh]"
												>
												<div class="px-3 py-3">
													{#snippet pickerRow(entry: ExerciseCatalogueEntry)}
														{@const alreadyInDay = dayExercises.some(
															(exercise) => exercise.exerciseId === entry.id
														)}
														<li class="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-background p-3">
															<div
																class="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground"
																aria-hidden="true"
															>
																<ExerciseArt artId={entry.artId} name={entry.name} />
															</div>
															<div class="min-w-0 flex-1 basis-44">
																<p title={entry.name} class="line-clamp-2 text-base font-semibold leading-snug">
																	{entry.name}
																</p>
																<p class="mt-1 text-sm leading-snug text-muted-foreground">
																	{entry.primaryMuscles.map(regionLabel).join(', ')}
																</p>
																<div class="mt-2">
																	<Badge variant="secondary">{equipmentLabel(entry.equipment)}</Badge>
																</div>
															</div>
															{#if alreadyInDay}
																<Button
																	type="button"
																	disabled
																	aria-label={entry.name + ' is already in ' + day.name}
																	class="min-h-11 shrink-0 px-4 text-base"
																>
																	In this day
																</Button>
															{:else}
																<Button
																	type="button"
																	variant="outline"
																	aria-label={'Add ' + entry.name + ' to ' + day.name}
																	onclick={() => void addExerciseToDay(day, entry)}
																	class="min-h-11 shrink-0 px-4 text-base"
																>
																	<Plus aria-hidden="true" /> Add
																</Button>
															{/if}
														</li>
													{/snippet}
													{#if pickerResults.length === 0}
														<p class="text-base text-muted-foreground">
															No exercises match that search. Try a different name, or clear the search,
															equipment or muscle filter:
														</p>
														<div class="mt-3 flex flex-col gap-3 sm:flex-row">
															<Button
																type="button"
																variant="outline"
																onclick={clearPickerFilters}
																class="min-h-11 px-4 text-base"
															>
																Clear filters
															</Button>
														</div>
													{:else}
														{#if pickerRecent.length > 0}
															<h4 class="font-heading text-base font-semibold uppercase tracking-wide">
																Recently trained
															</h4>
															<ul class="mt-3 list-none space-y-2 p-0" aria-label="Recently trained exercises">
																{#each pickerRecent as entry (entry.id)}
																	{@render pickerRow(entry)}
																{/each}
															</ul>
															<h4 class="mt-5 font-heading text-base font-semibold uppercase tracking-wide">
																All exercises
															</h4>
														{/if}
														<ul class="mt-3 list-none space-y-2 p-0" aria-label={'Catalogue exercises for ' + day.name}>
															{#each pickerResults as entry (entry.id)}
																{@render pickerRow(entry)}
															{/each}
														</ul>
														{#if pickerCapped.capped}
															<p class="mt-3 text-base text-muted-foreground">
																Showing {pickerCapped.visible.length} of {pickerCapped.total} exercises. Pick a
																muscle above or search by name to see the rest.
															</p>
														{/if}
													{/if}
												</div>
												</ScrollArea>
											</div>
											{/if}
									</section>
								{/if}
							</Card.Content>
						</Card.Root>
					{/each}
				</div>

				<div class="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
					<Button
						type="button"
						disabled={addingDay}
						onclick={addDay}
						class="min-h-11 w-full px-5 text-base sm:w-auto"
					>
						<Plus aria-hidden="true" /> Add another day
					</Button>
					<p class="text-base text-muted-foreground">
						<span class="tabular-nums">{days.length}</span>
						{days.length === 1 ? 'day template' : 'day templates'} · {routine.isRotation
							? 'rotation on: days run in this order, wrapping around'
							: 'rotation off: pick a day each time you start'}
					</p>
				</div>
			{/if}
		</section>

		<Card.Root class="mt-10 w-full">
			<Card.Header>
				<Card.Title class="flex items-center gap-2 font-heading text-2xl uppercase tracking-wide">
					<Sparkles aria-hidden="true" class="size-6 shrink-0" /> Draft with AI
				</Card.Title>
				<Card.Description class="text-base">
					Describe your week and get an editable draft built from the exercise catalogue —
					never saved over this routine without your say-so.
				</Card.Description>
			</Card.Header>
			<Card.Content>
				<Button
					href="/train/routines"
					class="min-h-11 w-full px-4 text-base sm:w-auto"
				>
					<Sparkles aria-hidden="true" /> Build my week from the Routines list
				</Button>
				<p class="mt-3 max-w-prose text-base text-muted-foreground">
					AI drafts start on the Routines list screen, behind a consent screen that lists
					exactly what would be sent. A draft arrives there editable and saves only as a new
					routine, never over this one. Keep building by hand here, nothing here needs a
					connection.
				</p>
			</Card.Content>
		</Card.Root>

		<Card.Root class="mt-10 w-full border-destructive/40">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">
					Delete this routine
				</Card.Title>
				<Card.Description class="text-base">
					Removes {routine.name}, its day templates and their exercises from this device.
					Sessions you already started stay in your history. This cannot be undone.
				</Card.Description>
			</Card.Header>
			<Card.Footer>
				<Button
					id="delete-routine-button"
					type="button"
					variant="destructive"
					onclick={requestDeleteRoutine}
					class="min-h-11 w-full px-4 text-base sm:w-auto"
				>
					<Trash aria-hidden="true" /> Delete routine
				</Button>
			</Card.Footer>
		</Card.Root>
	{/if}
</div>

<AlertDialog.Root bind:open={showDeleteConfirm}>
	<AlertDialog.Content
		onOpenAutoFocus={(event) => {
			event.preventDefault();
			document.getElementById('keep-routine-delete')?.focus();
		}}
		onCloseAutoFocus={(event) => {
			const pending = pendingDelete;
			if (pending === null) return;
			event.preventDefault();
			pendingDelete = null;
			const triggerId =
				pending.kind === 'day'
					? 'delete-day-' + pending.day.id
					: pending.kind === 'exercise'
						? 'remove-ex-' + pending.exercise.id
						: 'delete-routine-button';
			document.getElementById(triggerId)?.focus();
		}}
	>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{pendingDelete?.kind === 'day'
					? 'Delete day ' + pendingDelete.day.name + '?'
					: pendingDelete?.kind === 'exercise'
						? 'Remove ' + catalogueName(pendingDelete.exercise.exerciseId) + '?'
						: routine !== null
							? 'Delete routine ' + routine.name + '?'
							: 'Are you sure?'}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{pendingDelete?.kind === 'day'
					? 'Day ' +
						pendingDelete.day.name +
						' and every exercise in it will be removed from this routine. Sessions you already started from it stay in your history unchanged.'
					: pendingDelete?.kind === 'exercise'
						? catalogueName(pendingDelete.exercise.exerciseId) +
							' will be removed from ' +
							pendingDelete.dayName +
							'. The other exercises keep their order.'
						: 'Every day template and exercise in this routine will be removed from this device. Sessions you already started stay in your history unchanged. This cannot be undone.'}
			</AlertDialog.Description>
		</AlertDialog.Header>
		{#if routineDeleteError}
			<p role="alert" class="rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
				{routineDeleteError}
			</p>
		{/if}
		<AlertDialog.Footer>
			<AlertDialog.Cancel
				id="keep-routine-delete"
				variant="outline"
				disabled={deletingRoutine}
				class="min-h-11 px-5 text-base"
				onclick={() => void cancelDelete()}
			>
				Keep it
			</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				disabled={deletingRoutine}
				class="min-h-11 px-5 text-base"
				onclick={() => void confirmDelete()}
			>
				{pendingDelete?.kind === 'day'
					? 'Delete day'
					: pendingDelete?.kind === 'exercise'
						? 'Remove exercise'
						: deletingRoutine
							? 'Deleting…'
							: 'Delete routine'}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
