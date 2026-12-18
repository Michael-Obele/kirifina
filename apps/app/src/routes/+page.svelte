<script lang="ts">
	import {
		ArrowRight,
		CalendarDays,
		ChartColumn,
		Check,
		Dumbbell,
		Flame,
		ListChecks,
		Moon,
		Play,
		RotateCcw,
		Sparkles,
		Target,
		Trophy
	} from '@lucide/svelte';
	import type {
		BodyRegion,
		CustomExercise,
		ExerciseCatalogueEntry,
		Profile,
		Routine,
		RoutineDay,
		RoutineExercise,
		Workout,
		WorkoutSet
	} from '@kirifina/shared';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Progress } from '$lib/components/ui/progress/index.js';
	import { loadCatalogue } from '$lib/catalogue/data';
	import { exerciseIdentityIndex } from '$lib/catalogue/resolve';
	import {
		customExercises as customExercisesRepo,
		profiles as profilesRepo,
		routineDays as routineDaysRepo,
		routineExercises as routineExercisesRepo,
		routines as routinesRepo,
		sets as setsRepo,
		workouts as workoutsRepo
	} from '#lib/data/repository.ts';
	import { localDateString } from '$lib/progress/progress';
	import { buildTodayDashboard, type WeekdayEntry } from '$lib/today/today';
	import { displayUnitLabel, formatDisplayWeight } from '$lib/body/units';

	type TodayStatus = 'loading' | 'ready' | 'error';

	// Refreshed at load time below and by the today-refresh effect further
	// down, so an app open across midnight does not keep stating yesterday.
	let today = $state(localDateString());

	let status = $state<TodayStatus>('loading');
	let workouts = $state.raw<Workout[]>([]);
	let sets = $state.raw<WorkoutSet[]>([]);
	let profile = $state.raw<Profile | null>(null);
	let routines = $state.raw<Routine[]>([]);
	let routineDays = $state.raw<RoutineDay[]>([]);
	let routineExercises = $state.raw<RoutineExercise[]>([]);
	let customExercisesList = $state.raw<CustomExercise[]>([]);
	let catalogueEntries = $state.raw<ExerciseCatalogueEntry[]>([]);
	let nameById = $state.raw(new Map<string, string>());
	let musclesById = $state.raw(new Map<string, readonly BodyRegion[]>());
	let catalogueError = $state<string | null>(null);
	let errorMessage = $state<string | null>(null);
	let corruptRowCount = $state(0);
	let reloadCount = $state(0);
	let loadGeneration = 0;

	const units = $derived(profile?.unitsPreference ?? 'metric');
	const unit = $derived(displayUnitLabel(units));
	const hasRoutines = $derived(routines.length > 0);
	const dayNameById = $derived(new Map(routineDays.map((day) => [day.id, day.name])));
	const dashboard = $derived.by(() => {
		if (status !== 'ready') return null;
		return buildTodayDashboard({
			workouts,
			sets,
			routines,
			routineDays,
			routineExercises,
			profile:
				profile === null
					? null
					: { weeklyGoal: profile.weeklyGoal, displayName: profile.displayName },
			today,
			musclesByExerciseId: musclesById,
			exerciseCountForRegions: (regions) => {
				const wanted = new Set<string>(regions);
				const matches = (muscles: readonly BodyRegion[]) =>
					muscles.some((region) => wanted.has(region));
				return (
					catalogueEntries.filter((entry) => matches(entry.primaryMuscles)).length +
					customExercisesList.filter((exercise) => matches(exercise.primaryMuscles)).length
				);
			}
		});
	});
	const greeting = $derived.by(() => {
		void today;
		const hour = new Date().getHours();
		const timeWord = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
		const firstName = profile?.displayName.trim().split(/\s+/)[0];
		return firstName ? timeWord + ', ' + firstName : timeWord;
	});
	const longToday = $derived.by(() => {
		void today;
		const parsed = new Date(today + 'T00:00:00');
		return Number.isNaN(parsed.getTime())
			? today
			: new Intl.DateTimeFormat(undefined, { dateStyle: 'full' }).format(parsed);
	});

	async function loadToday(): Promise<void> {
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
			const [
				workoutResult,
				setResult,
				profileResult,
				routineResult,
				routineDayResult,
				routineExerciseResult,
				customResult
			] = await Promise.all([
				workoutsRepo.list(),
				setsRepo.list(),
				profilesRepo.list(),
				routinesRepo.list(),
				routineDaysRepo.list(),
				routineExercisesRepo.list(),
				customExercisesRepo.list()
			]);
			if (!isCurrent()) return;
			corruptRowCount =
				workoutResult.corrupt.length +
				setResult.corrupt.length +
				profileResult.corrupt.length +
				routineResult.corrupt.length +
				routineDayResult.corrupt.length +
				routineExerciseResult.corrupt.length +
				customResult.corrupt.length;
			workouts = workoutResult.records;
			sets = setResult.records;
			routines = routineResult.records;
			routineDays = routineDayResult.records;
			routineExercises = routineExerciseResult.records;
			customExercisesList = customResult.records;
			catalogueEntries = entries;
			// Index by every identity a logged set may reference: catalogue ids,
			// custom ids, and the custom slugs imported sets use. Keying by id
			// alone showed raw slugs in the records card and lost their muscles.
			const identity = exerciseIdentityIndex(entries, customResult.records);
			nameById = identity.nameById;
			musclesById = identity.musclesById;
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
		void loadToday();
	});

	// Keep today current while mounted: refresh on return (focus or
	// visibility) and again at local midnight, so an app left open
	// across midnight does not keep stating yesterday.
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

	function count(n: number): string {
		return new Intl.NumberFormat().format(n);
	}

	function word(n: number, singular: string, plural?: string): string {
		return singular + (n === 1 ? '' : (plural ?? 's'));
	}

	function weight(kg: number): string {
		return formatDisplayWeight(kg, units) + ' ' + unit;
	}

	function formatDate(isoDate: string, style: 'medium' | 'full'): string {
		const parsed = new Date(isoDate + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return isoDate;
		return new Intl.DateTimeFormat(undefined, { dateStyle: style }).format(parsed);
	}

	function formatWeekdayShort(isoDate: string): string {
		const parsed = new Date(isoDate + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return isoDate;
		return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(parsed);
	}

	function formatDayNumber(isoDate: string): string {
		const parsed = new Date(isoDate + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return isoDate;
		return new Intl.DateTimeFormat(undefined, { day: 'numeric' }).format(parsed);
	}

	function formatDuration(durationSec: number): string {
		if (!Number.isFinite(durationSec) || durationSec < 60) return '<1 min';
		return count(Math.round(durationSec / 60)) + ' min';
	}

	function stripHref(entry: WeekdayEntry): string {
		if (entry.trained) return '/history';
		if (entry.isToday) return dashboard?.nextRoutineDay?.routineHref ?? '/train';
		if (entry.isFuture) return hasRoutines ? '/train/routines' : '/train';
		return '/history';
	}

	function stripLabel(entry: WeekdayEntry): string {
		const parts = [formatDate(entry.date, 'full')];
		if (entry.isToday) parts.push('today');
		if (entry.trained) {
			parts.push(
				'trained, ' +
					count(entry.completedSetCount) +
					' completed ' +
					word(entry.completedSetCount, 'set') +
					' in ' +
					count(entry.workoutCount) +
					' ' +
					word(entry.workoutCount, 'workout') +
					'. Open history'
			);
		} else if (entry.isFuture) {
			parts.push(hasRoutines ? 'coming up. Open routines' : 'coming up. Open Train');
		} else if (entry.isToday) {
			parts.push('not trained yet. Open it in Train');
		} else {
			parts.push('no workout logged. Open history');
		}
		return parts.join(', ');
	}

	function lastWorkoutTitle(): string {
		const last = dashboard?.lastWorkout;
		if (!last) return 'Workout';
		const title = last.workout.title.trim();
		if (title.length > 0) return title;
		const dayName =
			last.workout.routineDayId === null ? undefined : dayNameById.get(last.workout.routineDayId);
		return dayName ?? 'Workout';
	}
</script>

<div class="w-full">
	{#if status === 'loading'}
		<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">Today</p>
		<h1
			class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl"
		>
			Today
		</h1>
		<div aria-busy="true" aria-label="Loading today" class="mt-8">
			<div class="h-44 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
			<div class="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-hidden="true">
				<div class="h-36 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
				<div class="h-36 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
				<div class="h-36 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
			</div>
			<p class="mt-4 text-base text-muted-foreground">Reading workouts saved on this device.</p>
		</div>
	{:else if status === 'error'}
		<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">Today</p>
		<h1
			class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl"
		>
			Today
		</h1>
		<Card.Root class="mt-8 w-full" role="alert">
			<Card.Header>
				<h2 class="font-heading text-2xl font-semibold uppercase tracking-wide">
					Today could not be read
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
	{:else if dashboard !== null}
		{@const dash = dashboard}
		{@const hero = dash.hero}
		<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">Today</p>
		<div class="mt-2 flex flex-wrap items-start justify-between gap-3">
			<h1
				class="font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl"
			>
				{greeting}
			</h1>
			<Button
				href="/progress"
				variant="outline"
				aria-label={'Streak: ' +
					count(dash.streak.current) +
					(dash.streak.current === 1 ? ' day' : ' days') +
					', best ' +
					count(dash.streak.longest) +
					'. Open Progress.'}
				class="min-h-11 shrink-0 px-4 text-base"
			>
				<Flame aria-hidden="true" />
				<span class="tabular-nums">
					{dash.streak.current === 0
						? dash.countableWorkoutCount > 0
							? '0-day streak'
							: 'No streak yet'
						: count(dash.streak.current) + '-day streak'}
				</span>
				<span class="text-muted-foreground tabular-nums">best {count(dash.streak.longest)}</span>
			</Button>
		</div>
		<p class="mt-3 text-base leading-relaxed text-muted-foreground">{longToday}</p>

		{#if corruptRowCount > 0 || catalogueError !== null}
			<Card.Root class="mt-6 w-full" role="alert">
				<Card.Header>
					<h2 class="font-heading text-2xl font-semibold uppercase tracking-wide">
						Some saved data could not be read
					</h2>
					<Card.Description class="text-base">
						{#if corruptRowCount > 0}
							{count(corruptRowCount)}
							{corruptRowCount === 1 ? 'saved record' : 'saved records'} on this device failed
							its check and {corruptRowCount === 1 ? 'is' : 'are'} not counted here, so the numbers
							below may be incomplete. Those records were left untouched on this device, nothing
							was deleted.
						{/if}
						{#if catalogueError !== null}
							The exercise list on this device did not pass its check ({catalogueError}), so
							exercise names below may show instead of their usual names. Logged numbers are
							unaffected.
						{/if}
						Try reading again.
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
			{#if hero.kind === 'resume'}
				{@const title = hero.workout.title.trim() || 'Unfinished workout'}
				<Card.Header>
					<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">
						<Play aria-hidden="true" class="inline size-4 align-[-2px]" /> Resume
					</p>
					<h2
						title={title}
						class="mt-2 line-clamp-2 font-heading text-2xl font-semibold uppercase leading-tight tracking-wide"
					>
						{title}
					</h2>
					<Card.Description class="text-base leading-relaxed">
						{formatDate(hero.date, 'medium')} · {count(hero.completedSetCount)} completed
						{word(hero.completedSetCount, 'set')} · {count(hero.exerciseCount)}
						{word(hero.exerciseCount, 'exercise')}. Saved on this device — pick up where you
						left off.
					</Card.Description>
				</Card.Header>
				<Card.Footer class="flex flex-col gap-3 sm:flex-row">
					<Button
						href={'/train/session/' + hero.workout.id}
						size="lg"
						class="min-h-11 w-full px-5 text-base sm:w-auto"
					>
						<Play aria-hidden="true" /> Resume workout
					</Button>
					<Button href="/history" variant="outline" class="min-h-11 w-full px-4 text-base sm:w-auto">
						Open history
					</Button>
				</Card.Footer>
			{:else if hero.kind === 'first-run'}
				<Card.Header>
					<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">Welcome</p>
					<h2 class="mt-2 font-heading text-2xl font-semibold uppercase leading-tight tracking-wide">
						Let's log your first workout
					</h2>
					<Card.Description class="text-base leading-relaxed">
						Finish one workout in Train and Today fills itself in: your week goal, streak and
						volume, all worked out from your logged sets, nothing invented. Records appear once
						there is an earlier mark to beat.
					</Card.Description>
				</Card.Header>
				<Card.Footer>
					<Button href="/train" size="lg" class="min-h-11 w-full px-5 text-base sm:w-auto">
						<Dumbbell aria-hidden="true" /> Go to Train
					</Button>
				</Card.Footer>
			{:else if hero.kind === 'done-today'}
				<Card.Header>
					<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">
						<Check aria-hidden="true" class="inline size-4 align-[-2px]" /> Done today
					</p>
					<h2 class="mt-2 font-heading text-2xl font-semibold uppercase leading-tight tracking-wide">
						Workout done today
					</h2>
					<Card.Description class="text-base leading-relaxed">
						You've already trained today ({count(dash.workoutsToday)}
						{dash.workoutsToday === 1 ? 'workout' : 'workouts'}).{#if hero.nextRoutineDay}
							Next up: {hero.nextRoutineDay.dayName} · {hero.nextRoutineDay.routineName}.{/if}
					</Card.Description>
				</Card.Header>
				<Card.Footer class="flex flex-col gap-3 sm:flex-row">
					<Button href="/train" size="lg" class="min-h-11 w-full px-5 text-base sm:w-auto">
						<Dumbbell aria-hidden="true" /> Train again
					</Button>
					<Button href="/history" variant="outline" class="min-h-11 w-full px-4 text-base sm:w-auto">
						Open history
					</Button>
				</Card.Footer>
			{:else if hero.kind === 'routine'}
				{@const next = hero.nextRoutineDay}
				<Card.Header>
					<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">Next up</p>
					<h2
						title={'Start ' + next.dayName}
						class="mt-2 line-clamp-2 font-heading text-2xl font-semibold uppercase leading-tight tracking-wide"
					>
						Start {next.dayName}
					</h2>
					<Card.Description class="text-base leading-relaxed">
						{next.routineName} · {count(next.exerciseCount)}
						{word(next.exerciseCount, 'exercise')}{next.isRotation
							? ' · day ' +
								count(next.position) +
								' of ' +
								count(next.dayCount) +
								' in rotation'
							: ''}.
					</Card.Description>
				</Card.Header>
				<Card.Content>
					<div class="flex flex-wrap gap-2">
						{#if next.deload}
							<Badge class="h-auto min-h-6 px-2.5 py-1 text-sm">Deload week</Badge>
						{/if}
						{#if next.lightDay}
							<Badge variant="outline" class="h-auto min-h-6 px-2.5 py-1 text-sm">Light day</Badge>
						{/if}
						{#if next.isRotation}
							<Badge variant="secondary" class="h-auto min-h-6 px-2.5 py-1 text-sm">Rotation</Badge>
						{/if}
					</div>
				</Card.Content>
				<Card.Footer class="flex flex-col gap-3 sm:flex-row">
					<Button href={next.routineHref} size="lg" class="min-h-11 w-full px-5 text-base sm:w-auto">
						<Play aria-hidden="true" /> Open routine to start
					</Button>
					<Button
						href="/train/routines"
						variant="outline"
						class="min-h-11 w-full px-4 text-base sm:w-auto"
					>
						All routines
					</Button>
				</Card.Footer>
			{:else if hero.kind === 'rest-day'}
				<Card.Header>
					<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">
						<Moon aria-hidden="true" class="inline size-4 align-[-2px]" /> Rest day
					</p>
					<h2 class="mt-2 font-heading text-2xl font-semibold uppercase leading-tight tracking-wide">
						Nothing planned today
					</h2>
					<Card.Description class="text-base leading-relaxed">
						Your week goal is met ({count(dash.weekGoal.done)} of {count(dash.weekGoal.goal)}
						workouts) and no routine day is queued. Rest — or take a light day on the body map if
						you feel like moving.
					</Card.Description>
				</Card.Header>
				<Card.Footer class="flex flex-col gap-3 sm:flex-row">
					<Button href="/train" size="lg" class="min-h-11 w-full px-5 text-base sm:w-auto">
						<Dumbbell aria-hidden="true" /> Pick a light day
					</Button>
					<Button
						href="/train/routines"
						variant="outline"
						class="min-h-11 w-full px-4 text-base sm:w-auto"
					>
						See routines
					</Button>
				</Card.Footer>
			{:else}
				{@const focus = hero.focus}
				<Card.Header>
					<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">
						<Sparkles aria-hidden="true" class="inline size-4 align-[-2px]" /> Suggested focus
					</p>
					<h2 class="mt-2 font-heading text-2xl font-semibold uppercase leading-tight tracking-wide">
						{focus.label} day
					</h2>
					<Card.Description class="text-base leading-relaxed">
						{focus.rationale.length > 0
							? focus.rationale
							: 'No workouts logged yet — start with a balanced first session and Today starts filling in.'}{focus.matchingExerciseCount === null
							? ''
							: ' ' +
								count(focus.matchingExerciseCount) +
								' ' +
								word(focus.matchingExerciseCount, 'exercise') +
								(focus.matchingExerciseCount === 1 ? ' matches' : ' match') +
								' on this device.'}
					</Card.Description>
				</Card.Header>
				<Card.Footer class="flex flex-col gap-3 sm:flex-row">
					<Button
						href={'/train?regions=' + focus.regions.join(',')}
						size="lg"
						class="min-h-11 w-full px-5 text-base sm:w-auto"
					>
						<Dumbbell aria-hidden="true" /> Pick {focus.label.toLowerCase()} muscles in Train
					</Button>
					<Button href="/train" variant="outline" class="min-h-11 w-full px-4 text-base sm:w-auto">
						Open Train
					</Button>
				</Card.Footer>
			{/if}
		</Card.Root>

		<section aria-labelledby="today-week-heading" class="mt-8">
			<h2 id="today-week-heading" class="font-heading text-2xl font-semibold uppercase tracking-wide">
				Your week
			</h2>
			<p class="mt-1 text-sm text-muted-foreground">
				{formatDate(dash.weekStart, 'medium')} to {formatDate(dash.weekEnd, 'medium')}
			</p>
			<ul class="mt-3 grid list-none grid-cols-7 gap-2 p-0" aria-label="This week, Monday to Sunday">
				{#each dash.weekdayStrip as entry (entry.date)}
					<li>
						<a
							href={stripHref(entry)}
							aria-label={stripLabel(entry)}
							aria-current={entry.isToday ? 'date' : undefined}
							class={'flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-lg border px-1 py-2 text-center ' +
								(entry.trained
									? 'border-transparent bg-accent text-accent-foreground'
									: 'border-border bg-card text-foreground') +
								(entry.isToday ? ' border-2 border-ring' : '') +
								(entry.isFuture && !entry.isToday ? ' text-muted-foreground' : '')}
						>
							<span class="text-sm font-semibold leading-snug">
								{formatWeekdayShort(entry.date)}
							</span>
							<span class="text-sm leading-snug tabular-nums">{formatDayNumber(entry.date)}</span>
							{#if entry.trained}
								<Check aria-hidden="true" class="size-4" />
							{:else if entry.isToday}
								<span class="text-sm font-semibold leading-snug text-primary-text">Today</span>
							{:else if entry.isFuture}
								<CalendarDays aria-hidden="true" class="size-4 text-muted-foreground" />
							{:else}
								<span class="sr-only">No workout logged</span>
								<span aria-hidden="true" class="text-sm leading-snug text-muted-foreground">—</span>
							{/if}
						</a>
					</li>
				{/each}
			</ul>
		</section>

		{#if !dash.isFirstRun}
			<div class="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
				<Card.Root class="w-full">
					<Card.Header>
						<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">
							<Target aria-hidden="true" class="inline size-4 align-[-2px]" /> This week
						</p>
						<h2 class="mt-2 font-heading text-2xl font-semibold uppercase leading-tight tracking-wide">
							Week goal
						</h2>
					</Card.Header>
					<Card.Content>
						<p class="text-3xl font-semibold leading-tight tabular-nums">
							{count(dash.weekGoal.done)} of {count(dash.weekGoal.goal)}
							<span class="text-base font-medium text-muted-foreground">workouts</span>
						</p>
						<Progress
							value={dash.weekGoal.percent}
							max={100}
							class="mt-4 h-3"
							aria-label={'Week goal progress: ' +
								count(dash.weekGoal.done) +
								' of ' +
								count(dash.weekGoal.goal) +
								' workouts'}
						/>
						<p class="mt-3 text-sm leading-relaxed text-muted-foreground">
							{#if dash.weekGoal.complete}
								Goal met — <span class="tabular-nums">{count(dash.weekGoal.percent)}%</span> of
								your week done.
							{:else}
								<span class="tabular-nums">{count(dash.weekGoal.remaining)}</span>
								more to go this week ·
								<span class="tabular-nums">{count(dash.weekGoal.percent)}%</span> there.
							{/if}
							{#if dash.weekGoal.isDefaultGoal}
								{' '}Default goal — change it in
								<a
									href="/more"
									class="font-medium text-primary-text underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
								>
									More
								</a>.
							{:else}
								{' '}Your profile goal.
							{/if}
						</p>
					</Card.Content>
				</Card.Root>

				<Card.Root class="w-full">
					<Card.Header>
						<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">
							<Flame aria-hidden="true" class="inline size-4 align-[-2px]" /> Streak
						</p>
						<h2 class="mt-2 font-heading text-2xl font-semibold uppercase leading-tight tracking-wide">
							Current streak
						</h2>
					</Card.Header>
					<Card.Content>
						<p class="text-3xl font-semibold leading-tight tabular-nums">
							{count(dash.streak.current)}
							<span class="text-base font-medium text-muted-foreground">
								{word(dash.streak.current, 'day')}
							</span>
						</p>
						<p class="mt-3 text-sm leading-relaxed text-muted-foreground">
							Longest streak: <span class="tabular-nums">{count(dash.streak.longest)}</span>
							{word(dash.streak.longest, 'day')}.{#if dash.trainedToday}{' '}Trained today counts.{/if}
						</p>
					</Card.Content>
					<Card.Footer>
						<Button href="/progress" variant="ghost" class="min-h-11 px-3 text-base">
							See progress <ArrowRight aria-hidden="true" />
						</Button>
					</Card.Footer>
				</Card.Root>

				<Card.Root class="w-full">
					<Card.Header>
						<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">
							<Dumbbell aria-hidden="true" class="inline size-4 align-[-2px]" /> Volume
						</p>
						<h2 class="mt-2 font-heading text-2xl font-semibold uppercase leading-tight tracking-wide">
							This week
						</h2>
					</Card.Header>
					<Card.Content>
						<p class="text-3xl font-semibold leading-tight tabular-nums">{weight(dash.thisWeek.volumeKg)}</p>
						<p class="mt-3 text-sm leading-relaxed text-muted-foreground">
							<span class="tabular-nums">{count(dash.thisWeek.sessionCount)}</span>
							{word(dash.thisWeek.sessionCount, 'session')} ·
							<span class="tabular-nums">{count(dash.thisWeek.completedSetCount)}</span> completed
							{word(dash.thisWeek.completedSetCount, 'set')} ·
							{formatDate(dash.weekStart, 'medium')} to {formatDate(dash.weekEnd, 'medium')}.
						</p>
					</Card.Content>
				</Card.Root>

				<Card.Root class="w-full">
					<Card.Header>
						<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">
							<CalendarDays aria-hidden="true" class="inline size-4 align-[-2px]" /> Last workout
						</p>
					</Card.Header>
					<Card.Content>
						{#if dash.lastWorkout !== null}
							{@const last = dash.lastWorkout}
							{@const lastTitle = lastWorkoutTitle()}
							<h2
								title={lastTitle}
								class="line-clamp-2 font-heading text-2xl font-semibold uppercase leading-tight tracking-wide"
							>
								{lastTitle}
							</h2>
							<p class="mt-2 text-base leading-relaxed text-muted-foreground">
								{formatDate(last.date, 'medium')}
							</p>
							<p class="mt-1 text-sm leading-relaxed text-muted-foreground">
								<span class="tabular-nums">{count(last.completedSetCount)}</span> completed
								{word(last.completedSetCount, 'set')} ·
								<span class="tabular-nums">{count(last.exerciseCount)}</span>
								{word(last.exerciseCount, 'exercise')} ·
								<span class="tabular-nums">{weight(last.volumeKg)}</span>{last.durationSec === null
									? ''
									: ' · ' + formatDuration(last.durationSec)}.
							</p>
						{:else}
							<h2 class="font-heading text-2xl font-semibold uppercase leading-tight tracking-wide">
								No finished workout yet
							</h2>
							<p class="mt-2 text-base leading-relaxed text-muted-foreground">
								Finish one in Train and it lands here.
							</p>
						{/if}
					</Card.Content>
					<Card.Footer>
						{#if dash.lastWorkout !== null}
							<Button href="/history" variant="outline" class="min-h-11 px-4 text-base">
								Open history
							</Button>
						{:else}
							<Button href="/train" variant="outline" class="min-h-11 px-4 text-base">
								Go to Train
							</Button>
						{/if}
					</Card.Footer>
				</Card.Root>

				<Card.Root class="w-full">
					<Card.Header>
						<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">
							<ListChecks aria-hidden="true" class="inline size-4 align-[-2px]" /> Routines
						</p>
					</Card.Header>
					<Card.Content>
						{#if dash.nextRoutineDay !== null}
							{@const next = dash.nextRoutineDay}
							<h2
								title={next.dayName}
								class="line-clamp-2 font-heading text-2xl font-semibold uppercase leading-tight tracking-wide"
							>
								{next.dayName}
							</h2>
							<p class="mt-2 text-base leading-relaxed text-muted-foreground">
								{next.routineName} · <span class="tabular-nums">{count(next.exerciseCount)}</span>
								{word(next.exerciseCount, 'exercise')}
							</p>
							<div class="mt-3 flex flex-wrap gap-2">
								{#if next.deload}
									<Badge class="h-auto min-h-6 px-2.5 py-1 text-sm">Deload week</Badge>
								{/if}
								{#if next.lightDay}
									<Badge variant="outline" class="h-auto min-h-6 px-2.5 py-1 text-sm">
										Light day
									</Badge>
								{/if}
								{#if next.isRotation}
									<Badge variant="secondary" class="h-auto min-h-6 px-2.5 py-1 text-sm">
										Rotation
									</Badge>
								{/if}
							</div>
							<p class="mt-3 text-sm leading-relaxed text-muted-foreground">
								{next.lastDoneDate === null
									? 'Not done yet.'
									: 'Last done ' + formatDate(next.lastDoneDate, 'medium') + '.'}
							</p>
						{:else}
							<h2 class="font-heading text-2xl font-semibold uppercase leading-tight tracking-wide">
								No routine day queued
							</h2>
							<p class="mt-2 text-base leading-relaxed text-muted-foreground">
								Build a routine and its next day shows here.
							</p>
						{/if}
					</Card.Content>
					<Card.Footer>
						{#if dash.nextRoutineDay !== null}
							<Button href={dash.nextRoutineDay.routineHref} variant="outline" class="min-h-11 px-4 text-base">
								Open routine
							</Button>
						{:else}
							<Button href="/train/routines" variant="outline" class="min-h-11 px-4 text-base">
								Open routines
							</Button>
						{/if}
					</Card.Footer>
				</Card.Root>

				<Card.Root class="w-full">
					<Card.Header>
						<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">
							<Trophy aria-hidden="true" class="inline size-4 align-[-2px]" /> Records broken
						</p>
						<h2 class="mt-2 font-heading text-2xl font-semibold uppercase leading-tight tracking-wide">
							Last 7 days
						</h2>
					</Card.Header>
					<Card.Content>
						{#if dash.recordsBroken7d.length === 0}
							<p class="text-base leading-relaxed text-muted-foreground">
								No new records in the last 7 days.
							</p>
							<p class="mt-2 text-sm leading-relaxed text-muted-foreground">
								A record counts when a day beats every earlier day for that exercise.
							</p>
						{:else}
							<ul class="list-none space-y-3 p-0">
								{#each dash.recordsBroken7d.slice(0, 5) as record (record.date + record.exerciseId + record.kind)}
									<li class="flex items-start justify-between gap-3">
										<div class="min-w-0">
											<p
												title={exerciseName(record.exerciseId)}
												class="line-clamp-2 text-base font-medium leading-snug"
											>
												{exerciseName(record.exerciseId)}
											</p>
											<p class="mt-0.5 text-sm leading-relaxed text-muted-foreground">
												{formatDate(record.date, 'medium')} · was
												<span class="tabular-nums">{weight(record.previousBestKg)}</span>
											</p>
										</div>
										<p class="shrink-0 text-right text-base leading-snug">
											<span class="block text-sm text-muted-foreground">
												{record.kind === 'max-load' ? 'Heaviest load' : 'Best est. 1RM'}
											</span>
											<span class="font-semibold tabular-nums">{weight(record.valueKg)}</span>
										</p>
									</li>
								{/each}
							</ul>
							{#if dash.recordsBroken7d.length > 5}
								<p class="mt-3 text-sm text-muted-foreground">
									<span class="tabular-nums">+{count(dash.recordsBroken7d.length - 5)}</span> more in
									Progress.
								</p>
							{/if}
						{/if}
					</Card.Content>
					<Card.Footer>
						<Button href="/progress" variant="ghost" class="min-h-11 px-3 text-base">
							All progress <ArrowRight aria-hidden="true" />
						</Button>
					</Card.Footer>
				</Card.Root>
			</div>
		{/if}

		<nav aria-label="Today shortcuts" class="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
			<Button href="/train" variant="outline" class="min-h-11 w-full px-4 text-base">
				<Dumbbell aria-hidden="true" /> Train
			</Button>
			<Button href="/history" variant="outline" class="min-h-11 w-full px-4 text-base">
				<CalendarDays aria-hidden="true" /> History
			</Button>
			<Button href="/progress" variant="outline" class="min-h-11 w-full px-4 text-base">
				<ChartColumn aria-hidden="true" /> Progress
			</Button>
			<Button href="/train/routines" variant="outline" class="min-h-11 w-full px-4 text-base">
				<ListChecks aria-hidden="true" /> Routines
			</Button>
		</nav>
	{/if}
</div>
