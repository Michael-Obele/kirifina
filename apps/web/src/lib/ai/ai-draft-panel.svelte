<script lang="ts">
	import {
		CloudOff,
		Plus,
		RotateCcw,
		Save,
		Server,
		ShieldCheck,
		Sparkles,
		Trash,
		X
	} from '@lucide/svelte';
	import {
		Equipments,
		Levels,
		type Equipment,
		type Level
	} from '@kirifina/shared';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Checkbox } from '$lib/components/ui/checkbox/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import * as NativeSelect from '$lib/components/ui/native-select/index.js';
	import { Textarea } from '$lib/components/ui/textarea/index.js';
	import { loadCatalogue } from '$lib/catalogue/data';
	import { equipmentLabel } from '$lib/catalogue/filter';
	import {
		aiPlanDrafts as aiPlanDraftsRepo,
		places as placesRepo,
		profiles as profilesRepo,
		routineDays as routineDaysRepo,
		routineExercises as routineExercisesRepo,
		routines as routinesRepo,
		sets as setsRepo,
		workouts as workoutsRepo
	} from '$lib/data/repository';
	import { loadSyncSettings } from '$lib/sync/store';
	import { ServerClient } from '$lib/sync/server-client';
	import {
		AI_DRAFT_CLIENT_TIMEOUT_MS,
		buildAIDraftPlanRequest,
		buildRecentTrainingSummary,
		describeAIDraftError,
		draftFromEditable,
		editableDraftFromDraft,
		invalidAIDraftOutput,
		mapAIDraftToRecords,
		parsePlacesInput,
		validateAIDraft,
		type AIDraftErrorDescription,
		type EditableDraft
	} from './draft.ts';

	let {
		onBuildManually,
		onSaved
	}: { onBuildManually: () => void; onSaved?: () => void } = $props();

	type PanelPhase = 'loading' | 'blocked' | 'consent' | 'form' | 'preview' | 'saved';
	type BlockedKind = 'no-server' | 'signed-out' | 'offline' | 'unreachable' | 'ai-unavailable' | 'catalogue';

	const DAY_OPTIONS = [1, 2, 3, 4, 5, 6, 7];
	const LEVEL_LABELS: Record<Level, string> = {
		beginner: 'Beginner',
		intermediate: 'Intermediate',
		advanced: 'Advanced'
	};

	let phase = $state<PanelPhase>('loading');
	let blockedKind = $state<BlockedKind>('no-server');
	let blockedReason = $state('');
	let reloadCount = $state(0);
	let loadGeneration = 0;
	let aiClient: ServerClient | null = null;

	let catalogueNames = $state.raw(new Map<string, string>());
	let catalogueIdList = $state.raw<string[]>([]);
	let catalogueCount = $derived(catalogueIdList.length);

	let consentBusy = $state(false);
	let consentError = $state<AIDraftErrorDescription | null>(null);

	let goal = $state('');
	let goalError = $state<string | null>(null);
	let daysPerWeekText = $state('3');
	let experience = $state<Level>('beginner');
	let selectedEquipment = $state<Equipment[]>([]);
	let placesText = $state('');
	let placesError = $state<string | null>(null);
	let constraintsText = $state('');
	let recentSummary = $state('');

	let requesting = $state(false);
	let draftError = $state<AIDraftErrorDescription | null>(null);
	let announcement = $state('');

	let editableDraft = $state<EditableDraft>({ name: '', days: [], constraintsClaimed: [] });
	let addExerciseIds = $state<string[]>([]);
	let saveErrors = $state<string[]>([]);
	let saving = $state(false);
	let savedRoutineId = $state<string | null>(null);
	let savedRoutineName = $state('');

	function todayIsoDate(): string {
		const now = new Date();
		const month = String(now.getMonth() + 1).padStart(2, '0');
		const day = String(now.getDate()).padStart(2, '0');
		return now.getFullYear() + '-' + month + '-' + day;
	}

	function describeCause(cause: unknown): string {
		return cause instanceof Error ? cause.message : String(cause);
	}

	function blockPanel(kind: BlockedKind, reason: string): void {
		blockedKind = kind;
		blockedReason = reason;
		phase = 'blocked';
	}

	async function loadPanel(): Promise<void> {
		const generation = ++loadGeneration;
		const isCurrent = () => generation === loadGeneration;
		phase = 'loading';
		consentError = null;
		draftError = null;
		aiClient = null;
		try {
			let entries;
			try {
				entries = loadCatalogue();
			} catch (cause) {
				blockPanel(
					'catalogue',
					'The exercise catalogue could not be read on this device (' +
						describeCause(cause) +
						'). AI drafts need the catalogue; the manual builder does not.'
				);
				return;
			}
			catalogueNames = new Map(entries.map((entry) => [entry.id, entry.name]));
			catalogueIdList = entries.map((entry) => entry.id);

			const syncSettings = await loadSyncSettings();
			if (!isCurrent()) return;
			if (syncSettings.serverUrl === null) {
				blockPanel(
					'no-server',
					'AI drafts run through your Kirifina server, and no server address is saved on this device yet. Connect one under More > Server connection, sign in there, then come back. Nothing has been sent.'
				);
				return;
			}
			if (typeof navigator !== 'undefined' && navigator.onLine === false) {
				blockPanel(
					'offline',
					'This device is offline. AI drafts need your server and your consent first, so nothing was sent. The manual builder works fully offline.'
				);
				return;
			}
			const client = new ServerClient({
				baseUrl: syncSettings.serverUrl,
				timeoutMs: AI_DRAFT_CLIENT_TIMEOUT_MS
			});
			aiClient = client;
			let signedIn = false;
			try {
				signedIn = (await client.me()) !== null;
			} catch (cause) {
				if (!isCurrent()) return;
				const described = describeAIDraftError(cause);
				blockPanel(
					'unreachable',
					described.kind === 'offline'
						? 'Your server could not be reached, so consent and availability could not be checked. Nothing was sent. Try again when the server answers.'
						: described.message
				);
				return;
			}
			if (!isCurrent()) return;
			if (!signedIn) {
				blockPanel(
					'signed-out',
					'You are not signed in to your server on this device. Sign in under More > Server connection first; consent is stored on your server account. Nothing has been sent.'
				);
				return;
			}
			let consent;
			try {
				consent = await client.getAIConsent();
			} catch (cause) {
				if (!isCurrent()) return;
				const described = describeAIDraftError(cause);
				blockPanel(
					described.kind === 'unauthorized' ? 'signed-out' : 'unreachable',
					described.message
				);
				return;
			}
			if (!isCurrent()) return;

			// Local prefills and the inspectable summary come from this
			// device only; they never leave it until a draft is sent.
			const [profileResult, placeResult, workoutResult, setResult] = await Promise.all([
				profilesRepo.list(),
				placesRepo.list(),
				workoutsRepo.list(),
				setsRepo.list()
			]);
			if (!isCurrent()) return;
			const profile = [...profileResult.records].sort((a, b) =>
				a.updatedAt < b.updatedAt ? 1 : -1
			)[0];
			if (profile !== undefined) {
				constraintsText = profile.constraintsText;
				if (profile.weeklyGoal >= 1 && profile.weeklyGoal <= 7) {
					daysPerWeekText = String(profile.weeklyGoal);
				}
			}
			const places = placeResult.records;
			placesText = places.map((place) => place.name).join(', ');
			selectedEquipment = Equipments.filter((equipment) =>
				places.some((place) => place.equipment.includes(equipment))
			);
			recentSummary = buildRecentTrainingSummary({
				workouts: workoutResult.records,
				sets: setResult.records,
				exerciseName: (exerciseId) => catalogueNames.get(exerciseId) ?? exerciseId,
				today: todayIsoDate()
			});
			phase = consent.consented ? 'form' : 'consent';
		} catch (cause) {
			if (!isCurrent()) return;
			blockPanel('unreachable', 'The AI draft panel could not be prepared. ' + describeCause(cause));
		}
	}

	$effect(() => {
		void reloadCount;
		void loadPanel();
	});

	async function grantConsent(): Promise<void> {
		if (consentBusy || aiClient === null) return;
		consentBusy = true;
		consentError = null;
		try {
			await aiClient.setAIConsent(true);
			phase = 'form';
			announcement = 'AI consent saved on your server. You can now build your week; review the summary before sending.';
		} catch (cause) {
			const described = describeAIDraftError(cause);
			consentError = described;
			if (described.kind === 'unauthorized') {
				blockPanel('signed-out', described.message);
			}
		} finally {
			consentBusy = false;
		}
	}

	function toggleEquipment(equipment: Equipment): void {
		selectedEquipment = selectedEquipment.includes(equipment)
			? selectedEquipment.filter((item) => item !== equipment)
			: [...selectedEquipment, equipment];
	}

	async function submitDraft(): Promise<void> {
		if (requesting || aiClient === null) return;
		goalError = null;
		placesError = null;
		draftError = null;
		const trimmedGoal = goal.trim();
		if (trimmedGoal.length === 0) {
			goalError = 'Say what this week is for, in a sentence or two.';
			return;
		}
		if (trimmedGoal.length > 500) {
			goalError = 'Keep the goal under 500 characters.';
			return;
		}
		const places = parsePlacesInput(placesText);
		if (places.length > 20) {
			placesError = 'List at most 20 places.';
			return;
		}
		if (places.some((place) => place.length > 100)) {
			placesError = 'Each place name must be at most 100 characters.';
			return;
		}
		if (typeof navigator !== 'undefined' && navigator.onLine === false) {
			draftError = {
				kind: 'offline',
				title: 'You are offline',
				message:
					'This device is offline, so no draft was requested and nothing was sent. The manual routine builder works fully offline.'
			};
			return;
		}
		const daysPerWeek = Number(daysPerWeekText);
		requesting = true;
		try {
			let request;
			try {
				request = buildAIDraftPlanRequest({
					goal: trimmedGoal,
					daysPerWeek,
					equipment: selectedEquipment,
					places,
					experience,
					constraintsText,
					catalogueIds: catalogueIdList,
					recentTrainingSummary: recentSummary
				});
			} catch (cause) {
				const issues =
					cause !== null && typeof cause === 'object' && 'issues' in cause
						? (cause as { issues: Array<{ message: string }> }).issues
								.map((issue) => issue.message)
								.join('; ')
						: describeCause(cause);
				draftError = {
					kind: 'validation',
					title: 'Check the form, then try again',
					message: 'The draft request was not valid: ' + issues + ' Nothing was sent.'
				};
				return;
			}
			const rawDraft = await aiClient.draftPlan(request);
			const validated = validateAIDraft(rawDraft, {
				catalogueIds: catalogueIdList,
				expectedDaysPerWeek: daysPerWeek
			});
			if (!validated.ok) {
				draftError = invalidAIDraftOutput(validated.message);
				announcement =
					'The AI draft could not be used and was rejected whole. Nothing was saved. You can retry or build the routine manually.';
				return;
			}
			editableDraft = editableDraftFromDraft(validated.draft);
			addExerciseIds = validated.draft.days.map(() => '');
			saveErrors = [];
			phase = 'preview';
			announcement =
				'Draft ready. Review and edit every day and exercise, then save it as a new routine. Nothing is saved until you choose Save draft as routine.';
		} catch (cause) {
			const described = describeAIDraftError(cause);
			draftError = described;
			if (described.kind === 'consent_required') {
				phase = 'consent';
			} else if (described.kind === 'not_configured' || described.kind === 'ai_disabled') {
				blockPanel('ai-unavailable', described.message);
			} else if (described.kind === 'unauthorized') {
				blockPanel('signed-out', described.message);
			} else {
				announcement = described.title + '. ' + described.message;
			}
		} finally {
			requesting = false;
		}
	}

	function removeEditableExercise(dayIndex: number, exerciseIndex: number): void {
		editableDraft.days[dayIndex].exercises.splice(exerciseIndex, 1);
	}

	function removeEditableDay(dayIndex: number): void {
		editableDraft.days.splice(dayIndex, 1);
		addExerciseIds = addExerciseIds.filter((_, index) => index !== dayIndex);
	}

	function addEditableExercise(dayIndex: number): void {
		const exerciseId = addExerciseIds[dayIndex] ?? '';
		if (exerciseId.length === 0) return;
		editableDraft.days[dayIndex].exercises.push({
			exerciseId,
			targetSets: '3',
			targetReps: '8',
			targetDurationSec: '',
			loadGuidance: ''
		});
		addExerciseIds = addExerciseIds.map((item, index) =>
			index === dayIndex ? '' : item
		);
	}

	function discardDraft(): void {
		editableDraft = { name: '', days: [], constraintsClaimed: [] };
		addExerciseIds = [];
		saveErrors = [];
		draftError = null;
		phase = 'form';
		announcement = 'Draft discarded. Nothing was saved.';
	}

	async function saveDraft(): Promise<void> {
		if (saving) return;
		saveErrors = [];
		draftError = null;
		const converted = draftFromEditable($state.snapshot(editableDraft));
		if (!converted.ok) {
			saveErrors = converted.errors;
			return;
		}
		let records;
		try {
			records = mapAIDraftToRecords(converted.draft, {
				catalogueIds: catalogueIdList,
				expectedDaysPerWeek: Number(daysPerWeekText),
				nowIso: new Date().toISOString(),
				makeId: () => crypto.randomUUID(),
				promptSummary:
					'Goal: ' +
					goal.trim().slice(0, 160) +
					' · ' +
					daysPerWeekText +
					' days/week · AI draft ' +
					todayIsoDate()
			});
		} catch (cause) {
			saveErrors = [describeCause(cause)];
			return;
		}
		saving = true;
		let routineSaved = false;
		const savedDayIds: string[] = [];
		const savedExerciseIds: string[] = [];
		try {
			await routinesRepo.put(records.routine);
			routineSaved = true;
			for (const day of records.days) {
				await routineDaysRepo.put(day);
				savedDayIds.push(day.id);
			}
			for (const exercise of records.exercises) {
				await routineExercisesRepo.put(exercise);
				savedExerciseIds.push(exercise.id);
			}
			await aiPlanDraftsRepo.put(records.provenance);
		} catch (cause) {
			// Roll back what this attempt wrote (tombstones) so a failed
			// save never leaves half a draft routine behind.
			for (const exerciseId of [...savedExerciseIds].reverse()) {
				try {
					await routineExercisesRepo.delete(exerciseId);
				} catch {
					// Best-effort rollback; the error below is what the user acts on.
				}
			}
			for (const dayId of [...savedDayIds].reverse()) {
				try {
					await routineDaysRepo.delete(dayId);
				} catch {
					// Best-effort rollback.
				}
			}
			if (routineSaved) {
				try {
					await routinesRepo.delete(records.routine.id);
				} catch {
					// Best-effort rollback.
				}
			}
			saving = false;
			saveErrors = [
				'The draft routine could not be saved on this device. ' +
					describeCause(cause) +
					' Your draft is still shown here; try saving again.'
			];
			return;
		}
		saving = false;
		savedRoutineId = records.routine.id;
		savedRoutineName = records.routine.name;
		phase = 'saved';
		announcement =
			'Saved as a new routine: ' + records.routine.name + '. It is a normal routine you can edit, start and delete like any other.';
		onSaved?.();
	}
</script>

<Card.Root class="mt-8 w-full">
	<Card.Header>
		<Card.Title class="flex items-center gap-2 font-heading text-2xl uppercase tracking-wide">
			<Sparkles aria-hidden="true" class="size-6 shrink-0" /> Build my week with AI
		</Card.Title>
		<Card.Description class="text-base">
			One optional action: describe your week, check exactly what would be sent, and get an
			editable draft built from the exercise catalogue. The draft is never saved until you
			review it, and it never overwrites an existing routine.
		</Card.Description>
	</Card.Header>
	<Card.Content>
		<p class="sr-only" role="status" aria-live="polite">{announcement}</p>

		{#if phase === 'loading'}
			<div aria-busy="true" aria-label="Checking AI drafting availability" class="w-full">
				<div class="h-28 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" aria-hidden="true"></div>
				<p class="mt-3 text-base text-muted-foreground">Checking your server connection and AI consent…</p>
			</div>
		{:else if phase === 'blocked'}
			<Button
				type="button"
				disabled
				aria-describedby="ai-draft-blocked-reason"
				class="min-h-11 w-full px-4 text-base sm:w-auto"
			>
				<Sparkles aria-hidden="true" /> Build my week
			</Button>
			<p id="ai-draft-blocked-reason" class="mt-3 max-w-prose text-base leading-relaxed text-muted-foreground">
				{blockedReason}
			</p>
			<div class="mt-4 flex flex-col gap-3 sm:flex-row">
				<Button type="button" variant="outline" onclick={onBuildManually} class="min-h-11 w-full px-4 text-base sm:w-auto">
					Build it manually instead
				</Button>
				{#if blockedKind === 'no-server' || blockedKind === 'signed-out'}
					<Button href="/more/server" variant="outline" class="min-h-11 w-full px-4 text-base sm:w-auto">
						<Server aria-hidden="true" /> Server connection and consent
					</Button>
				{/if}
				{#if blockedKind === 'offline' || blockedKind === 'unreachable'}
					<Button type="button" variant="outline" onclick={() => (reloadCount += 1)} class="min-h-11 w-full px-4 text-base sm:w-auto">
						<RotateCcw aria-hidden="true" /> Check again
					</Button>
				{/if}
			</div>
		{:else if phase === 'consent'}
			<div class="rounded-lg border border-border bg-background px-4 py-4">
				<h3 class="flex items-center gap-2 text-base font-semibold">
					<ShieldCheck aria-hidden="true" class="size-5 shrink-0" /> First, your consent
				</h3>
				<p class="mt-2 max-w-prose text-base leading-relaxed text-muted-foreground">
					No consent, no call. Before anything is sent, check exactly what leaves this device
					when you build a week:
				</p>
				<ul class="mt-3 list-disc space-y-1 pl-5 text-base leading-relaxed text-muted-foreground">
					<li>Your goal text, days per week, experience level, equipment picks and place names.</li>
					<li>Your constraints text, exactly as you type it.</li>
					<li>
						The allowed catalogue exercise ids ({catalogueCount} ids, ids only — no free-text
						exercise names).
					</li>
					<li>
						Your recent-training summary, exactly as shown in the form for you to inspect before
						sending. The server sends the provider that exact text, nothing more.
					</li>
					<li>
						Nothing else: no workout notes, photos, body measurements or full history leave
						this device.
					</li>
				</ul>
				<p class="mt-3 max-w-prose text-base leading-relaxed text-muted-foreground">
					Where it goes: to your Kirifina server first, then on to an AI provider configured on
					your server. That is a provider category, not a specific model — this app never names
					or stores a model. Your consent choice is saved on your server account, your server
					checks it before any provider call, and you can revoke it any time under More &gt;
					Server connection. The manual builder works fully without consent.
				</p>
				{#if consentError}
					<p role="alert" class="mt-3 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
						{consentError.title}: {consentError.message}
					</p>
				{/if}
				<div class="mt-4 flex flex-col gap-3 sm:flex-row">
					<Button type="button" disabled={consentBusy} onclick={() => void grantConsent()} class="min-h-11 w-full px-5 text-base sm:w-auto">
						<ShieldCheck aria-hidden="true" />
						{consentBusy ? 'Saving consent…' : 'I agree — allow AI drafts'}
					</Button>
					<Button type="button" variant="outline" disabled={consentBusy} onclick={onBuildManually} class="min-h-11 w-full px-5 text-base sm:w-auto">
						Not now — build manually
					</Button>
				</div>
			</div>
		{:else if phase === 'form'}
			<form
				onsubmit={(event) => {
					event.preventDefault();
					void submitDraft();
				}}
			>
				<div class="flex flex-col gap-5">
					<div>
						<Label for="ai-goal" class="text-base font-medium">Your goal</Label>
						<Input
							id="ai-goal"
							type="text"
							bind:value={goal}
							disabled={requesting}
							aria-invalid={goalError !== null}
							aria-describedby={goalError !== null ? 'ai-goal-error' : 'ai-goal-hint'}
							class="mt-2 min-h-11 text-base"
							placeholder="For example: stronger squat and bench in three days a week"
						/>
						<p id="ai-goal-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
							This exact text is sent when you build your week.
						</p>
						{#if goalError}
							<p id="ai-goal-error" role="alert" class="mt-2 text-base text-destructive">{goalError}</p>
						{/if}
					</div>

					<div class="grid grid-cols-1 gap-5 sm:grid-cols-2">
						<div>
							<Label for="ai-days" class="text-base font-medium">Days per week</Label>
							<NativeSelect.Root
								id="ai-days"
								bind:value={daysPerWeekText}
								disabled={requesting}
								class="mt-2 min-h-11 w-full [&_select]:h-11 [&_select]:min-h-11 [&_select]:text-base"
							>
								{#each DAY_OPTIONS as option (option)}
									<NativeSelect.Option value={String(option)}>
										{option}{option === 1 ? ' day' : ' days'}
									</NativeSelect.Option>
								{/each}
							</NativeSelect.Root>
							<p class="mt-2 text-sm leading-snug text-muted-foreground">
								The draft will have exactly this many days.
							</p>
						</div>
						<div>
							<Label for="ai-experience" class="text-base font-medium">Experience level</Label>
							<NativeSelect.Root
								id="ai-experience"
								bind:value={experience}
								disabled={requesting}
								class="mt-2 min-h-11 w-full [&_select]:h-11 [&_select]:min-h-11 [&_select]:text-base"
							>
								{#each Levels as level (level)}
									<NativeSelect.Option value={level}>{LEVEL_LABELS[level]}</NativeSelect.Option>
								{/each}
							</NativeSelect.Root>
						</div>
					</div>

					<fieldset>
						<legend class="text-base font-medium">Equipment you have</legend>
						<p class="mt-1 text-sm leading-snug text-muted-foreground">
							Leave everything off if you do not want to limit the draft.
						</p>
						<ul class="mt-3 grid list-none grid-cols-2 gap-2 p-0 sm:grid-cols-3 lg:grid-cols-5">
							{#each Equipments as equipment (equipment)}
								<li>
									<label
										class="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-background px-3 py-2 text-base"
									>
										<Checkbox
											id={'ai-equipment-' + equipment}
											aria-label={equipmentLabel(equipment)}
											checked={selectedEquipment.includes(equipment)}
											disabled={requesting}
											onCheckedChange={() => toggleEquipment(equipment)}
											class="size-5 shrink-0"
										/>
										<span>{equipmentLabel(equipment)}</span>
									</label>
								</li>
							{/each}
						</ul>
					</fieldset>

					<div>
						<Label for="ai-places" class="text-base font-medium">Places (comma-separated)</Label>
						<Input
							id="ai-places"
							type="text"
							bind:value={placesText}
							disabled={requesting}
							aria-invalid={placesError !== null}
							aria-describedby={placesError !== null ? 'ai-places-error' : 'ai-places-hint'}
							class="mt-2 min-h-11 text-base"
							placeholder="For example: Home gym, Park"
						/>
						<p id="ai-places-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
							Place names only, up to 20. Prefilled from the places saved on this device.
						</p>
						{#if placesError}
							<p id="ai-places-error" role="alert" class="mt-2 text-base text-destructive">{placesError}</p>
						{/if}
					</div>

					<div>
						<Label for="ai-constraints" class="text-base font-medium">Constraints</Label>
						<Textarea
							id="ai-constraints"
							bind:value={constraintsText}
							disabled={requesting}
							rows={3}
							class="mt-2 text-base"
							placeholder="For example: bad left knee, no overhead work, 45 minutes max"
						/>
						<p class="mt-2 text-sm leading-snug text-muted-foreground">
							This exact text is sent. Leave it empty if nothing applies.
						</p>
					</div>

					<div>
						<Label for="ai-summary" class="text-base font-medium">Recent training summary (sent exactly as shown)</Label>
						<Textarea
							id="ai-summary"
							value={recentSummary}
							readonly
							rows={6}
							class="mt-2 text-base"
							aria-describedby="ai-summary-hint"
						/>
						<p id="ai-summary-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
							Built on this device from your finished workouts in the last 28 days. Read it
							before sending; editing it is not possible here, so build or log first if it
							looks wrong.
						</p>
					</div>

					{#if draftError}
						<div role="alert" class="rounded-lg border border-destructive bg-destructive/10 px-4 py-3">
							<p class="text-base font-semibold text-destructive">{draftError.title}</p>
							<p class="mt-1 text-base leading-relaxed text-destructive">{draftError.message}</p>
							<Button type="button" variant="outline" onclick={onBuildManually} class="mt-3 min-h-11 px-4 text-base">
								Build it manually instead
							</Button>
						</div>
					{/if}

					{#if requesting}
						<div aria-busy="true" role="status" class="rounded-lg bg-muted px-4 py-3">
							<div class="h-6 animate-pulse rounded bg-muted-foreground/20 motion-reduce:animate-none" aria-hidden="true"></div>
							<p class="mt-2 text-base leading-relaxed text-muted-foreground">
								Building your week… this can take up to a minute. Nothing is saved until you
								review the draft.
							</p>
						</div>
					{/if}

					<div class="flex flex-col gap-3 sm:flex-row">
						<Button type="submit" disabled={requesting} class="min-h-11 w-full px-5 text-base sm:w-auto">
							<Sparkles aria-hidden="true" />
							{requesting ? 'Building your week…' : 'Build my week'}
						</Button>
						<Button type="button" variant="outline" disabled={requesting} onclick={onBuildManually} class="min-h-11 w-full px-5 text-base sm:w-auto">
							Build manually instead
						</Button>
					</div>
				</div>
			</form>
		{:else if phase === 'preview'}
			<div>
				<p class="max-w-prose text-base leading-relaxed text-muted-foreground">
					This draft is only a preview. Edit anything, then save it as a brand-new routine —
					saving never overwrites an existing routine.
				</p>
				{#if editableDraft.constraintsClaimed.length > 0}
					<p class="mt-3 max-w-prose text-base leading-relaxed text-muted-foreground">
						The draft says it followed: {editableDraft.constraintsClaimed.join('; ')}.
					</p>
				{/if}
				<div class="mt-4">
					<Label for="ai-draft-name" class="text-base font-medium">Routine name</Label>
					<Input
						id="ai-draft-name"
						type="text"
						bind:value={editableDraft.name}
						disabled={saving}
						class="mt-2 min-h-11 text-base"
					/>
				</div>

				{#each editableDraft.days as day, dayIndex (dayIndex)}
					<section class="mt-5 rounded-lg border border-border px-4 py-4" aria-label={'Draft day ' + (dayIndex + 1)}>
						<div class="flex flex-wrap items-start justify-between gap-3">
							<div class="min-w-0 flex-1 basis-56">
								<Label for={'ai-draft-day-name-' + dayIndex} class="text-base font-medium">Day name</Label>
								<Input
									id={'ai-draft-day-name-' + dayIndex}
									type="text"
									bind:value={day.name}
									disabled={saving}
									class="mt-2 min-h-11 text-base"
								/>
							</div>
							<Button
								type="button"
								variant="outline"
								disabled={saving}
								onclick={() => removeEditableDay(dayIndex)}
								class="min-h-11 shrink-0 px-4 text-base"
								aria-label={'Remove draft day ' + (dayIndex + 1) + ' (' + (day.name || 'unnamed') + ')'}
							>
								<Trash aria-hidden="true" /> Remove day
							</Button>
						</div>
						<div class="mt-3">
							<Label for={'ai-draft-day-rationale-' + dayIndex} class="text-base font-medium">Why this day (rationale)</Label>
							<Textarea
								id={'ai-draft-day-rationale-' + dayIndex}
								bind:value={day.rationale}
								disabled={saving}
								rows={2}
								class="mt-2 text-base"
							/>
						</div>

						<ul class="mt-4 list-none space-y-3 p-0">
							{#each day.exercises as exercise, exerciseIndex (exerciseIndex)}
								<li class="rounded-lg bg-background px-3 py-3">
									<div class="flex flex-wrap items-start justify-between gap-2">
										<p class="min-w-0 text-base font-semibold">
											{catalogueNames.get(exercise.exerciseId) ?? exercise.exerciseId}
											<span class="mt-1 block text-sm font-normal text-muted-foreground">{exercise.exerciseId}</span>
										</p>
										<Button
											type="button"
											variant="outline"
											disabled={saving}
											onclick={() => removeEditableExercise(dayIndex, exerciseIndex)}
											class="min-h-11 shrink-0 px-3 text-base"
											aria-label={'Remove ' +
												(catalogueNames.get(exercise.exerciseId) ?? exercise.exerciseId) +
												' from draft day ' +
												(dayIndex + 1)}
										>
											<X aria-hidden="true" /> Remove
										</Button>
									</div>
									<div class="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
										<div>
											<Label for={'ai-ex-sets-' + dayIndex + '-' + exerciseIndex} class="text-base font-medium">Target sets</Label>
											<Input
												id={'ai-ex-sets-' + dayIndex + '-' + exerciseIndex}
												type="number"
												inputmode="numeric"
												min="1"
												bind:value={exercise.targetSets}
												disabled={saving}
												class="mt-2 min-h-11 text-base"
											/>
										</div>
										<div>
											<Label for={'ai-ex-reps-' + dayIndex + '-' + exerciseIndex} class="text-base font-medium">Target reps</Label>
											<Input
												id={'ai-ex-reps-' + dayIndex + '-' + exerciseIndex}
												type="number"
												inputmode="numeric"
												min="1"
												bind:value={exercise.targetReps}
												disabled={saving}
												class="mt-2 min-h-11 text-base"
												placeholder="Leave empty for duration"
											/>
										</div>
										<div>
											<Label for={'ai-ex-duration-' + dayIndex + '-' + exerciseIndex} class="text-base font-medium">Duration (sec)</Label>
											<Input
												id={'ai-ex-duration-' + dayIndex + '-' + exerciseIndex}
												type="number"
												inputmode="numeric"
												min="1"
												bind:value={exercise.targetDurationSec}
												disabled={saving}
												class="mt-2 min-h-11 text-base"
												placeholder="Leave empty for reps"
											/>
										</div>
										<div class="col-span-2 lg:col-span-1">
											<Label for={'ai-ex-guidance-' + dayIndex + '-' + exerciseIndex} class="text-base font-medium">Load guidance</Label>
											<Input
												id={'ai-ex-guidance-' + dayIndex + '-' + exerciseIndex}
												type="text"
												bind:value={exercise.loadGuidance}
												disabled={saving}
												class="mt-2 min-h-11 text-base"
											/>
										</div>
									</div>
								</li>
							{/each}
						</ul>
						{#if day.exercises.length === 0}
							<p class="mt-3 text-base text-destructive" role="alert">
								This day has no exercises. Add one below or remove the day before saving.
							</p>
						{/if}
						<div class="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
							<div class="min-w-0 flex-1">
								<Label for={'ai-add-exercise-' + dayIndex} class="text-base font-medium">Add an exercise</Label>
								<NativeSelect.Root
									id={'ai-add-exercise-' + dayIndex}
									value={addExerciseIds[dayIndex] ?? ''}
									disabled={saving}
									onchange={(event: Event) => {
										const next = (event.currentTarget as HTMLSelectElement).value;
										addExerciseIds = addExerciseIds.map((item, index) =>
											index === dayIndex ? next : item
										);
									}}
									class="mt-2 min-h-11 w-full [&_select]:h-11 [&_select]:min-h-11 [&_select]:text-base"
								>
									<NativeSelect.Option value="">Choose an exercise…</NativeSelect.Option>
									{#each catalogueIdList as exerciseId (exerciseId)}
										<NativeSelect.Option value={exerciseId}>
											{catalogueNames.get(exerciseId) ?? exerciseId}
										</NativeSelect.Option>
									{/each}
								</NativeSelect.Root>
							</div>
							<Button
								type="button"
								variant="outline"
								disabled={saving || (addExerciseIds[dayIndex] ?? '').length === 0}
								onclick={() => addEditableExercise(dayIndex)}
								class="min-h-11 shrink-0 px-4 text-base"
							>
								<Plus aria-hidden="true" /> Add exercise
							</Button>
						</div>
					</section>
				{/each}

				{#if saveErrors.length > 0}
					<div role="alert" class="mt-4 rounded-lg border border-destructive bg-destructive/10 px-4 py-3">
						<p class="text-base font-semibold text-destructive">Fix these before saving:</p>
						<ul class="mt-1 list-disc pl-5 text-base leading-relaxed text-destructive">
							{#each saveErrors as error (error)}
								<li>{error}</li>
							{/each}
						</ul>
					</div>
				{/if}

				<div class="mt-5 flex flex-col gap-3 sm:flex-row">
					<Button type="button" disabled={saving} onclick={() => void saveDraft()} class="min-h-11 w-full px-5 text-base sm:w-auto">
						<Save aria-hidden="true" />
						{saving ? 'Saving…' : 'Save draft as a new routine'}
					</Button>
					<Button type="button" variant="outline" disabled={saving} onclick={discardDraft} class="min-h-11 w-full px-5 text-base sm:w-auto">
						Discard draft
					</Button>
					<Button type="button" variant="outline" disabled={saving} onclick={onBuildManually} class="min-h-11 w-full px-5 text-base sm:w-auto">
						Build manually instead
					</Button>
				</div>
			</div>
		{:else if phase === 'saved'}
			<div role="status" class="rounded-lg bg-accent/15 px-4 py-4">
				<p class="text-base font-medium text-accent-text">
					Saved as a new routine: {savedRoutineName}. It carries AI-draft provenance (AI draft, {todayIsoDate()})
					and edits, syncs and deletes like any other routine. Nothing existing was overwritten.
				</p>
				<div class="mt-4 flex flex-col gap-3 sm:flex-row">
					{#if savedRoutineId}
						<Button href={'/train/routines/' + savedRoutineId} class="min-h-11 w-full px-5 text-base sm:w-auto">
							Open your new routine
						</Button>
					{/if}
					<Button
						type="button"
						variant="outline"
						onclick={() => {
							savedRoutineId = null;
							phase = 'form';
						}}
						class="min-h-11 w-full px-5 text-base sm:w-auto"
					>
						Build another week
					</Button>
					<Button type="button" variant="outline" onclick={onBuildManually} class="min-h-11 w-full px-5 text-base sm:w-auto">
						<CloudOff aria-hidden="true" /> Build manually instead
					</Button>
				</div>
			</div>
		{/if}
	</Card.Content>
</Card.Root>