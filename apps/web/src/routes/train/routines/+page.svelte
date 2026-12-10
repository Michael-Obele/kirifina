<script lang="ts">
	import { goto } from '$app/navigation';
	import { ArrowRight, CalendarDays, Plus, RotateCcw, Sparkles } from '@lucide/svelte';
	import type { Routine, RoutineDay, Workout } from '@kirifina/shared';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import {
		routineDays as routineDaysRepo,
		routines as routinesRepo,
		workouts as workoutsRepo,
		type CorruptRow
	} from '$lib/data/repository';
	import {
		anchorDateOf,
		isDeloadWeek,
		mostRecentRoutineDayName,
		nextRotationDayId,
		nextDeloadWeekIndex,
		orderedRoutineDays,
		weekIndexFromAnchor
	} from '$lib/routine/routine';

	type RoutinesStatus = 'loading' | 'ready' | 'error';

	interface RoutineRow {
		routine: Routine;
		templateCount: number;
		weekIndex: number;
		deload: boolean;
		lastDoneDate: string | null;
		nextDayName: string | null;
	}

	let status = $state<RoutinesStatus>('loading');
	let rows = $state<RoutineRow[]>([]);
	let corruptRows = $state<CorruptRow[]>([]);
	let errorMessage = $state<string | null>(null);
	let createError = $state<string | null>(null);
	let creating = $state(false);
	let reloadCount = $state(0);
	let loadGeneration = 0;

	function todayIsoDate(): string {
		const now = new Date();
		const month = String(now.getMonth() + 1).padStart(2, '0');
		const day = String(now.getDate()).padStart(2, '0');
		return now.getFullYear() + '-' + month + '-' + day;
	}

	function formattedDate(isoDate: string | null): string {
		if (isoDate === null) return 'Not done yet';
		const parsed = new Date(isoDate + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return isoDate;
		return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(parsed);
	}

	function buildRows(
		routineRecords: readonly Routine[],
		dayRecords: readonly RoutineDay[],
		workoutRecords: readonly Workout[]
	): RoutineRow[] {
		const today = todayIsoDate();
		return [...routineRecords]
			.sort((a, b) => a.name.localeCompare(b.name))
			.map((routine) => {
				const templates = orderedRoutineDays(routine, dayRecords);
				const weekIndex = weekIndexFromAnchor(anchorDateOf(routine), today);
				const routineWorkouts = workoutRecords.filter(
					(workout) => workout.routineId === routine.id
				);
				const finished = routineWorkouts
					.filter((workout) => workout.finishedAt !== null)
					.sort((a, b) => {
						if (a.date !== b.date) return a.date < b.date ? 1 : -1;
						return a.createdAt < b.createdAt ? 1 : -1;
					});
				let nextDayName: string | null = null;
				if (routine.isRotation && templates.length > 0) {
					const lastName = mostRecentRoutineDayName(routineWorkouts);
					const lastDay = templates.find((day) => day.name === lastName);
					const nextId = nextRotationDayId(
						templates.map((day) => day.id),
						lastDay?.id ?? null
					);
					nextDayName = templates.find((day) => day.id === nextId)?.name ?? null;
				}
				return {
					routine,
					templateCount: templates.length,
					weekIndex,
					deload: isDeloadWeek(weekIndex, routine.deloadEveryWeeks),
					lastDoneDate: finished[0]?.date ?? null,
					nextDayName
				};
			});
	}

	async function loadRoutines(): Promise<void> {
		const generation = ++loadGeneration;
		const isCurrent = () => generation === loadGeneration;
		status = 'loading';
		errorMessage = null;
		corruptRows = [];
		try {
			const [routineResult, dayResult, workoutResult] = await Promise.all([
				routinesRepo.list(),
				routineDaysRepo.list(),
				workoutsRepo.list()
			]);
			if (!isCurrent()) return;
			corruptRows = [
				...routineResult.corrupt,
				...dayResult.corrupt,
				...workoutResult.corrupt
			];
			rows = buildRows(routineResult.records, dayResult.records, workoutResult.records);
			status = 'ready';
		} catch (cause) {
			if (!isCurrent()) return;
			status = 'error';
			errorMessage = cause instanceof Error ? cause.message : String(cause);
		}
	}

	$effect(() => {
		void reloadCount;
		void loadRoutines();
	});

	/** Create a starter routine with one empty day, then open its builder so
	 * the name and first day can be set right away. A failed second write
	 * tombstones the routine again rather than leaving a day-less shell. */
	async function createRoutine(): Promise<void> {
		if (creating) return;
		creating = true;
		createError = null;
		const now = new Date().toISOString();
		const routineId = crypto.randomUUID();
		const dayId = crypto.randomUUID();
		const routine: Routine = {
			id: routineId,
			version: 1,
			createdAt: now,
			updatedAt: now,
			deletedAt: null,
			name: 'New routine',
			days: [dayId],
			isRotation: true,
			weeklyTarget: 3,
			deloadEveryWeeks: null
		};
		const day: RoutineDay = {
			id: dayId,
			version: 1,
			createdAt: now,
			updatedAt: now,
			deletedAt: null,
			routineId,
			name: 'Day 1',
			lightDay: false
		};
		try {
			await routinesRepo.put(routine);
			await routineDaysRepo.put(day);
		} catch (cause) {
			try {
				await routinesRepo.delete(routineId);
			} catch {
				// Best-effort: the error below is what the user acts on.
			}
			creating = false;
			createError =
				'The routine could not be saved on this device yet. ' +
				(cause instanceof Error ? cause.message : String(cause)) +
				' Try creating it again.';
			return;
		}
		creating = false;
		await goto('/train/routines/' + routineId);
	}

	function weekSummary(row: RoutineRow): string {
		const { routine, weekIndex, deload } = row;
		if (deload) return 'Deload week (week ' + weekIndex + ')';
		if (routine.deloadEveryWeeks === null) return 'No deload weeks';
		const next = nextDeloadWeekIndex(weekIndex, routine.deloadEveryWeeks);
		return 'Deload every ' + routine.deloadEveryWeeks + ' weeks (next: week ' + next + ')';
	}
</script>

<div class="w-full">
	<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">Train</p>
	<h1
		class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl"
	>
		Routines
	</h1>
	<p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">
		Weekly plans with ordered day templates. Rotation moves to the next day each time; deload
		weeks ease the load on a set cadence. Everything saves on this device as you edit.
	</p>

	<div class="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
		<Button
			type="button"
			size="lg"
			disabled={creating}
			onclick={createRoutine}
			class="min-h-11 w-full px-5 text-base sm:w-auto"
		>
			<Plus aria-hidden="true" />
			{creating ? 'Creating…' : 'Create routine'}
		</Button>
		<Button href="/train" variant="outline" class="min-h-11 w-full px-4 text-base sm:w-auto">
			Back to Train
		</Button>
	</div>

	{#if createError}
		<p
			role="alert"
			class="mt-4 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive"
		>
			{createError}
		</p>
	{/if}

	{#if corruptRows.length > 0}
		<Card.Root class="mt-6 w-full" role="alert">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">
					Some saved routines could not be read
				</Card.Title>
				<Card.Description class="text-base">
					{corruptRows.length}
					{corruptRows.length === 1 ? 'saved record' : 'saved records'} on this device failed
					its check and {corruptRows.length === 1 ? 'is' : 'are'} not shown here. Those records
					were left untouched, nothing was deleted. Try reading again.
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
		<div aria-busy="true" aria-label="Loading routines" class="mt-6">
			<div class="space-y-3" aria-hidden="true">
				<div class="h-24 animate-pulse rounded-lg bg-muted"></div>
				<div class="h-24 animate-pulse rounded-lg bg-muted"></div>
			</div>
			<p class="mt-4 text-base text-muted-foreground">Reading routines saved on this device.</p>
		</div>
	{:else if status === 'error'}
		<Card.Root class="mt-6 w-full" role="alert">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">
					Routines could not be read
				</Card.Title>
				<Card.Description class="text-base">
					Your saved routines could not be read from this device. {errorMessage ?? ''}
				</Card.Description>
			</Card.Header>
			<Card.Footer>
				<Button type="button" onclick={() => (reloadCount += 1)} class="min-h-11 px-4 text-base">
					<RotateCcw aria-hidden="true" /> Try reading again
				</Button>
			</Card.Footer>
		</Card.Root>
	{:else if rows.length === 0}
		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">
					No routines yet
				</Card.Title>
				<Card.Description class="text-base">
					A routine holds your week: ordered day templates you can rotate through, with
					progression and deload weeks built in. Create your first routine to start building
					it — you can rename everything straight away.
				</Card.Description>
			</Card.Header>
			<Card.Footer>
				<Button
					type="button"
					size="lg"
					disabled={creating}
					onclick={createRoutine}
					class="min-h-11 w-full px-5 text-base sm:w-auto"
				>
					<Plus aria-hidden="true" />
					{creating ? 'Creating…' : 'Create your first routine'}
				</Button>
			</Card.Footer>
		</Card.Root>
	{:else}
		<ul class="mt-6 list-none space-y-3 p-0" aria-label="Your routines">
			{#each rows as row (row.routine.id)}
				<li class="rounded-lg border border-border bg-card p-4">
					<div class="flex flex-wrap items-start justify-between gap-3">
						<div class="min-w-0 flex-1 basis-56">
							<h2
								title={row.routine.name}
								class="line-clamp-2 font-heading text-2xl font-semibold uppercase leading-tight tracking-wide"
							>
								{row.routine.name}
							</h2>
							<p class="mt-2 text-base leading-relaxed text-muted-foreground">
								{row.routine.weeklyTarget}
								{row.routine.weeklyTarget === 1 ? ' day' : ' days'} a week target ·
								{row.templateCount}
								{row.templateCount === 1 ? ' day template' : ' day templates'} ·
								<CalendarDays aria-hidden="true" class="inline size-4 align-[-2px]" />
								Last done {formattedDate(row.lastDoneDate)}
							</p>
							{#if row.nextDayName}
								<p class="mt-1 text-base text-muted-foreground">
									Next up in rotation: <span class="font-medium text-foreground"
										>{row.nextDayName}</span
									>
								</p>
							{/if}
							<div class="mt-3 flex flex-wrap gap-2">
								<Badge variant={row.routine.isRotation ? 'default' : 'outline'}>
									{row.routine.isRotation ? 'Rotation on' : 'Rotation off'}
								</Badge>
								<Badge variant={row.deload ? 'secondary' : 'outline'}>
									{weekSummary(row)}
								</Badge>
							</div>
						</div>
						<Button
							href={'/train/routines/' + row.routine.id}
							class="min-h-11 shrink-0 px-4 text-base"
							aria-label={'Open routine ' +
								row.routine.name +
								' (' +
								row.templateCount +
								' day templates)'}
						>
							Open routine <ArrowRight aria-hidden="true" />
						</Button>
					</div>
				</li>
			{/each}
		</ul>
	{/if}

	<Card.Root class="mt-8 w-full">
		<Card.Header>
			<Card.Title class="flex items-center gap-2 font-heading text-2xl uppercase tracking-wide">
				<Sparkles aria-hidden="true" class="size-6 shrink-0" /> Draft with AI
			</Card.Title>
			<Card.Description class="text-base">
				Describe your week and get an editable draft built from the exercise catalogue.
			</Card.Description>
		</Card.Header>
		<Card.Content>
			<Button
				type="button"
				disabled
				aria-describedby="ai-draft-reason"
				class="min-h-11 w-full px-4 text-base sm:w-auto"
			>
				<Sparkles aria-hidden="true" /> Draft routine with AI
			</Button>
			<p id="ai-draft-reason" class="mt-3 max-w-prose text-base text-muted-foreground">
				Not available yet: AI drafting arrives in a later release (M7), once consent and
				provider checks are in place. Build your routine by hand for now — everything works
				offline.
			</p>
		</Card.Content>
	</Card.Root>
</div>
