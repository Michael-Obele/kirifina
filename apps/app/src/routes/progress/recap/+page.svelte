<script lang="ts">
	import { onMount } from 'svelte';
	import { ArrowLeft, CalendarDays, Copy, Dumbbell, Flame, RotateCcw, Share, Trophy } from '@lucide/svelte';
	import type { ExerciseCatalogueEntry, Profile, Workout, WorkoutSet } from '@kirifina/shared';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import * as NativeSelect from '$lib/components/ui/native-select/index.js';
	import { Textarea } from '$lib/components/ui/textarea/index.js';
	import { loadCatalogue } from '$lib/catalogue/data';
	import { exerciseIdentityIndex } from '$lib/catalogue/resolve';
	import {
		customExercises as customExercisesRepo,
		profiles as profilesRepo,
		sets as setsRepo,
		workouts as workoutsRepo
	} from '#lib/data/repository.ts';
	import { RECAP_MONTH_KEY, RecapMonthSchema, uiState } from '$lib/data/ui-state';
	import MonthlyRecapChart from '$lib/components/monthly-recap-chart.svelte';
	import { localDateString } from '$lib/progress/progress';
	import {
		availableRecapMonths,
		formatMonthlyRecap,
		monthLabel,
		monthlySeries,
		summarizeMonth
	} from '$lib/recap/recap';
	import { renderRecapCardPng } from '$lib/recap/share-card';

	type RecapStatus = 'loading' | 'ready' | 'error';

	// Refreshed at load time below and by the today-refresh effect further
	// down, so a new month is picked up after midnight while mounted.
	let today = $state(localDateString());

	let status = $state<RecapStatus>('loading');
	let workouts = $state.raw<Workout[]>([]);
	let sets = $state.raw<WorkoutSet[]>([]);
	let profile = $state.raw<Profile | null>(null);
	let nameById = $state.raw(new Map<string, string>());
	let catalogueError = $state<string | null>(null);
	let errorMessage = $state<string | null>(null);
	let corruptRowCount = $state(0);
	let reloadCount = $state(0);
	let chosenMonth = $state('');
	// Persisted month pick (ui-state.ts), hydrated once below; the
	// effectiveMonth derived still falls back when the saved month has
	// no workouts.
	let monthUiHydrated = $state(false);
	let sharing = $state(false);
	let shareAnnouncement = $state('');
	let shareError = $state<string | null>(null);
	let copyAnnouncement = $state('');
	let loadGeneration = 0;

	const units = $derived(profile?.unitsPreference ?? 'metric');
	const months = $derived(availableRecapMonths(workouts, sets, today));
	const effectiveMonth = $derived(
		months.includes(chosenMonth) ? chosenMonth : (months[0] ?? today.slice(0, 7))
	);
	const recap = $derived(summarizeMonth(workouts, sets, effectiveMonth));
	const formatted = $derived(
		formatMonthlyRecap(recap, { exerciseName, units })
	);
	const isEmptyMonth = $derived(status === 'ready' && recap.workoutCount === 0);
	// The month picker only lists months this device has data for, so the
	// "pick another month" hint must not appear when this is the only one.
	const hasOtherMonths = $derived(months.some((month) => month !== effectiveMonth));
	const monthlyPoints = $derived(monthlySeries(workouts, sets, effectiveMonth, 12));
	const hasMonthlyData = $derived(monthlyPoints.some((point) => point.workoutCount > 0));

	function exerciseName(exerciseId: string): string {
		return nameById.get(exerciseId) ?? exerciseId;
	}

	onMount(() => {
		void (async () => {
			try {
				const saved = await uiState.get(RECAP_MONTH_KEY, RecapMonthSchema);
				if (saved !== null) chosenMonth = saved;
			} catch {
				// Storage unavailable: fall back to the latest month.
			} finally {
				monthUiHydrated = true;
			}
		})();
	});

	$effect(() => {
		const month = chosenMonth;
		if (!monthUiHydrated || month.length === 0) return;
		void uiState.set(RECAP_MONTH_KEY, month, RecapMonthSchema).catch(() => undefined);
	});

	function onMonthChange(event: Event): void {
		chosenMonth = (event.currentTarget as HTMLSelectElement).value;
		shareAnnouncement = '';
		shareError = null;
		copyAnnouncement = '';
	}

	async function loadRecap(): Promise<void> {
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
			const [workoutResult, setResult, profileResult, customResult] = await Promise.all([
				workoutsRepo.list(),
				setsRepo.list(),
				profilesRepo.list(),
				customExercisesRepo.list()
			]);
			if (!isCurrent()) return;
			corruptRowCount =
				workoutResult.corrupt.length +
				setResult.corrupt.length +
				profileResult.corrupt.length +
				customResult.corrupt.length;
			workouts = workoutResult.records;
			sets = setResult.records;
			nameById = exerciseIdentityIndex(entries, customResult.records).nameById;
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
		void loadRecap();
	});

	// Keep today current while mounted: refresh on return (focus or
	// visibility) and again at local midnight, so an app left open
	// across midnight does not keep stating yesterday (or last month).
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

	async function shareImage(): Promise<void> {
		if (sharing || isEmptyMonth) return;
		sharing = true;
		shareAnnouncement = '';
		shareError = null;
		try {
			const blob = await renderRecapCardPng(formatted);
			if (blob === null) {
				throw new Error('The image could not be created on this device.');
			}
			const file = new File([blob], 'kirifina-recap-' + effectiveMonth + '.png', {
				type: 'image/png'
			});
			const nav = navigator as Navigator & {
				canShare?: (data: { files?: File[] }) => boolean;
				share?: (data: { files?: File[]; title?: string; text?: string }) => Promise<void>;
			};
			if (typeof nav.canShare === 'function' && nav.canShare({ files: [file] }) && nav.share) {
				await nav.share({ files: [file], title: 'Kirifina monthly recap — ' + formatted.monthLabel });
				shareAnnouncement =
					'Image shared. Every number on the image is also written out on this screen.';
			} else {
				const url = URL.createObjectURL(blob);
				try {
					const link = document.createElement('a');
					link.href = url;
					link.download = file.name;
					document.body.appendChild(link);
					link.click();
					link.remove();
				} finally {
					URL.revokeObjectURL(url);
				}
				shareAnnouncement =
					'Your browser was asked to download the recap image (kirifina-recap-' +
					effectiveMonth +
					'.png). Every number on the image is also written out on this screen.';
			}
		} catch (cause) {
			if (cause instanceof DOMException && cause.name === 'AbortError') {
				shareAnnouncement = 'Sharing cancelled. Nothing was sent.';
			} else {
				shareError =
					'The recap image could not be shared. ' +
					(cause instanceof Error ? cause.message : String(cause)) +
					' The written summary below still has every number.';
			}
		} finally {
			sharing = false;
		}
	}

	async function copySummary(): Promise<void> {
		copyAnnouncement = '';
		try {
			await navigator.clipboard.writeText(formatted.summaryText);
			copyAnnouncement = 'Summary copied. Paste it anywhere as plain text.';
		} catch {
			const area = document.getElementById('recap-summary-text') as HTMLTextAreaElement | null;
			if (area !== null) {
				area.focus();
				area.select();
			}
			copyAnnouncement =
				'Automatic copying is not available here. The summary text is selected above — press Ctrl+C, or long-press to copy it.';
		}
	}

	function count(n: number): string {
		return new Intl.NumberFormat().format(n);
	}
</script>

<div class="w-full">
	<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">Progress</p>
	<h1
		class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl"
	>
		Monthly recap
	</h1>
	<p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">
		One month of training, worked out from your logged sets. Only finished workouts count, and
		only the sets you completed inside them — the same rule as Progress.
	</p>
	<div class="mt-4">
		<Button href="/progress" variant="outline" class="min-h-11 px-4 text-base">
			<ArrowLeft aria-hidden="true" /> Back to Progress
		</Button>
	</div>

	<p class="sr-only" role="status" aria-live="polite">{shareAnnouncement}</p>
	<p class="sr-only" role="status" aria-live="polite">{copyAnnouncement}</p>

	{#if status === 'loading'}
		<div aria-busy="true" aria-label="Loading monthly recap" class="mt-8">
			<div class="h-36 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" aria-hidden="true"></div>
			<div class="mt-4 h-64 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" aria-hidden="true"></div>
			<p class="mt-4 text-base text-muted-foreground">Reading workouts saved on this device.</p>
		</div>
	{:else if status === 'error'}
		<Card.Root class="mt-8 w-full" role="alert">
			<Card.Header>
				<h2 class="font-heading text-2xl font-semibold uppercase tracking-wide">
					Monthly recap could not be read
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
	{:else}
		{#if corruptRowCount > 0}
			<Card.Root class="mt-8 w-full" role="alert">
				<Card.Header>
					<h2 class="font-heading text-2xl font-semibold uppercase tracking-wide">
						Some saved workouts could not be read
					</h2>
					<Card.Description class="text-base">
						{count(corruptRowCount)}
						{corruptRowCount === 1 ? 'saved record' : 'saved records'} on this device failed its check
						and is not counted here, so this recap may be incomplete. Those records were left
						untouched on this device, nothing was deleted. Try reading again.
					</Card.Description>
				</Card.Header>
				<Card.Footer>
					<Button type="button" onclick={() => (reloadCount += 1)} class="min-h-11 px-4 text-base">
						<RotateCcw aria-hidden="true" /> Try reading again
					</Button>
				</Card.Footer>
			</Card.Root>
		{/if}

		{#if catalogueError !== null}
			<p role="alert" class="mt-6 text-base leading-relaxed text-destructive">
				Exercise names could not be loaded, so this recap shows exercise IDs instead. Your
				numbers are unaffected.
			</p>
		{/if}

		<div class="mt-8 max-w-md">
			<Label for="recap-month" class="text-base font-medium">Month</Label>
			<NativeSelect.Root
				id="recap-month"
				value={effectiveMonth}
				onchange={onMonthChange}
				class="mt-2 min-h-11 w-full [&_select]:h-11 [&_select]:min-h-11 [&_select]:text-base"
			>
				{#each months as month (month)}
					<NativeSelect.Option value={month}>{monthLabel(month)}</NativeSelect.Option>
				{/each}
			</NativeSelect.Root>
		</div>

		{#if isEmptyMonth}
			<Card.Root class="mt-8 w-full">
				<Card.Header>
					<h2 class="font-heading text-2xl font-semibold uppercase tracking-wide">
						No training in {formatted.monthLabel}
					</h2>
					<Card.Description class="text-base">
						No finished workout with a completed set falls in this month on this device, so
						there is nothing to recap yet. Finish a workout this month and it will fill in
						here.{hasOtherMonths ? ' Or pick a month with training above.' : ''}
					</Card.Description>
				</Card.Header>
				<Card.Footer>
					<Button href="/train" class="min-h-11 w-full px-4 text-base sm:w-auto">
						<Dumbbell aria-hidden="true" /> Plan a workout in Train
					</Button>
				</Card.Footer>
			</Card.Root>
		{:else}
			<div class="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Monthly recap numbers">
				<Card.Root>
					<Card.Header>
						<p class="flex min-h-11 items-center gap-2 text-sm font-semibold uppercase tracking-widest text-muted-foreground">
							<CalendarDays aria-hidden="true" class="size-5 shrink-0" /> Workouts
						</p>
						<p class="font-heading text-5xl font-semibold leading-none tabular-nums">
							{formatted.workoutCountText}
						</p>
						<Card.Description class="text-base">
							{formatted.monthLabel} · {formatted.trainingDayCountText} training
							{formatted.trainingDayCountText === '1' ? 'day' : 'days'}
						</Card.Description>
					</Card.Header>
				</Card.Root>

				<Card.Root>
					<Card.Header>
						<p class="flex min-h-11 items-center gap-2 text-sm font-semibold uppercase tracking-widest text-muted-foreground">
							<Dumbbell aria-hidden="true" class="size-5 shrink-0" /> Completed sets
						</p>
						<p class="font-heading text-5xl font-semibold leading-none tabular-nums">
							{formatted.completedSetCountText}
						</p>
						<Card.Description class="text-base">
							Volume {formatted.volumeText} in your display units.
						</Card.Description>
					</Card.Header>
				</Card.Root>

				<Card.Root>
					<Card.Header>
						<p class="flex min-h-11 items-center gap-2 text-sm font-semibold uppercase tracking-widest text-muted-foreground">
							<Flame aria-hidden="true" class="size-5 shrink-0" /> Longest streak
						</p>
						<p class="font-heading text-5xl font-semibold leading-none tabular-nums">
							{formatted.streakText}
						</p>
						<Card.Description class="text-base">Longest run of training days in {formatted.monthLabel}.</Card.Description>
					</Card.Header>
				</Card.Root>
			</div>

			{#if hasMonthlyData}
				<Card.Root class="mt-4 w-full">
					<Card.Header>
						<h2 class="font-heading text-2xl font-semibold uppercase tracking-wide">
							Months at a glance
						</h2>
						<Card.Description class="text-base">
							Volume or workouts per month for the 12 months ending {formatted.monthLabel}.
							Switch the metric above the chart; the table under it carries every month.
						</Card.Description>
					</Card.Header>
					<Card.Content>
						<MonthlyRecapChart points={monthlyPoints} {units} />
					</Card.Content>
				</Card.Root>
			{/if}

			<Card.Root class="mt-4 w-full">
				<Card.Header>
					<p class="flex min-h-11 items-center gap-2 text-sm font-semibold uppercase tracking-widest text-muted-foreground">
						<Trophy aria-hidden="true" class="size-5 shrink-0" /> Best exercise and records
					</p>
					{#if formatted.bestExerciseName !== null}
						<h2 class="font-heading text-2xl font-semibold uppercase tracking-wide">
							{formatted.bestExerciseName}
						</h2>
						<Card.Description class="text-base">
							Best exercise by volume: {formatted.bestExerciseVolumeText} across
							{formatted.bestExerciseSetCountText}.
							{#if formatted.topSetText !== null}
								Top set {formatted.topSetText}.
							{/if}
						</Card.Description>
					{/if}
				</Card.Header>
				<Card.Content>
					<p class="text-base leading-relaxed">
						Records broken: <span class="font-semibold tabular-nums">{formatted.recordBreakCountText}</span>
					</p>
					{#if formatted.recordLines.length > 0}
						<ul class="mt-3 list-disc space-y-2 pl-6 text-base leading-relaxed" aria-label="Records broken this month">
							{#each formatted.recordLines as line (line)}
								<li>{line}</li>
							{/each}
						</ul>
					{:else}
						<p class="mt-3 text-base leading-relaxed text-muted-foreground">
							No record beaten this month. A heavier load or a better estimated 1RM than any
							set before this month will show up here.
						</p>
					{/if}
					{#if formatted.firstRecordedLines.length > 0}
						<p class="mt-4 text-base leading-relaxed">
							First recorded (new bests with no earlier value, not broken records):
							<span class="font-semibold tabular-nums">{formatted.firstRecordedCountText}</span>
						</p>
						<ul class="mt-2 list-disc space-y-2 pl-6 text-base leading-relaxed" aria-label="First recorded this month">
							{#each formatted.firstRecordedLines as line (line)}
								<li>{line}</li>
							{/each}
						</ul>
					{/if}
				</Card.Content>
			</Card.Root>

			<Card.Root class="mt-4 w-full">
				<Card.Header>
					<h2 class="font-heading text-2xl font-semibold uppercase tracking-wide">Summary text</h2>
					<Card.Description class="text-base">
						Every number above, as plain text you can copy. The share image carries these same
						numbers, and they stay written out here for anyone who cannot read the image.
					</Card.Description>
				</Card.Header>
				<Card.Content>
					<Label for="recap-summary-text" class="text-base font-medium">Copyable summary</Label>
					<Textarea
						id="recap-summary-text"
						value={formatted.summaryText}
						readonly
						rows={10}
						class="mt-2 min-h-11 w-full text-base leading-relaxed md:text-base"
					/>
					{#if shareError !== null}
						<p role="alert" class="mt-3 text-base leading-relaxed text-destructive">{shareError}</p>
					{/if}
					{#if shareAnnouncement}
						<p class="mt-3 text-base leading-relaxed text-muted-foreground">{shareAnnouncement}</p>
					{/if}
					{#if copyAnnouncement}
						<p class="mt-3 text-base leading-relaxed text-muted-foreground">{copyAnnouncement}</p>
					{/if}
				</Card.Content>
				<Card.Footer class="flex flex-col gap-3 sm:flex-row">
					<Button
						type="button"
						disabled={sharing}
						onclick={() => void shareImage()}
						class="min-h-11 w-full px-4 text-base sm:w-auto"
					>
						<Share aria-hidden="true" /> {sharing ? 'Preparing image…' : 'Share recap image'}
					</Button>
					<Button
						type="button"
						variant="outline"
						onclick={() => void copySummary()}
						class="min-h-11 w-full px-4 text-base sm:w-auto"
					>
						<Copy aria-hidden="true" /> Copy summary text
					</Button>
				</Card.Footer>
			</Card.Root>
		{/if}
	{/if}
</div>
