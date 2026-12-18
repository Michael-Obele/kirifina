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
		type AIDraft,
		type Equipment,
		type ExerciseCatalogueEntry,
		type Level,
		type SyncRecord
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
		LOCAL_MUTATION_EVENT,
		places as placesRepo,
		profiles as profilesRepo,
		sets as setsRepo,
		workouts as workoutsRepo
	} from '$lib/data/repository';
	import { getStore, idbRequest, transactStores } from '$lib/data/db';
	import {
		appendOutboxEntry,
		createQueueId,
		type OutboxEntry,
		type StoredOutboxRow
	} from '$lib/sync/merge';
	import { loadSyncSettings } from '$lib/sync/store';
	import { ServerClient } from '$lib/sync/server-client';
	import {
		AI_DRAFT_CLIENT_TIMEOUT_MS,
		AI_PROBE_TIMEOUT_MS,
		AI_PROVIDER_CATEGORY,
		MANUAL_BUILDER_HINT,
		buildAIDraftPlanRequest,
		buildRecentTrainingSummary,
		describeAIDraftError,
		draftFromEditable,
		editableDraftFromDraft,
		invalidAIDraftOutput,
		mapAIDraftToRecords,
		newEditableUid,
		parsePlacesInput,
		validateAIDraft,
		type AIDraftErrorDescription,
		type EditableDraft,
		type MappedAIDraftRecords
	} from './draft.ts';
	import {
		DIRECT_AI_PROVIDER_CATEGORY,
		DirectAIDraftError,
		requestDirectAIDraft
	} from './direct-draft.ts';
	import {
		getDirectAIProviderStore,
		isDirectAIConfigured,
		type AIDraftMode,
		type DirectAIProviderConfig
	} from './secure-key-store.ts';

	let {
		onBuildManually,
		onSaved
	}: { onBuildManually: () => void; onSaved?: () => void } = $props();

	type PanelPhase = 'loading' | 'blocked' | 'consent' | 'form' | 'preview' | 'saved';
	type BlockedKind =
		| 'no-server'
		| 'signed-out'
		| 'offline'
		| 'unreachable'
		| 'ai-unavailable'
		| 'catalogue'
		| 'direct-unconfigured';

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
	let aiServerUrl: string | null = null;
	// Direct mode: device-local config from the secure key store.
	// Mode defaults to server so existing users see no change.
	let aiMode = $state<AIDraftMode>('server');
	// Set when Server mode is chosen but no server is saved. The form stays
	// mounted with every typed value; only the Build action is blocked.
	let modeBlocker = $state<string | null>(null);
	let directConfig = $state.raw<DirectAIProviderConfig | null>(null);
	let draftProviderCategory = $state(AI_PROVIDER_CATEGORY);

	// Device-only BYOK key storage (outside sync): the panel's only
	// persisted secret, kept in this browser's local storage and sent
	// per draft request. Never a sync record, never in a backup.
	const AI_USER_API_KEY_STORAGE_KEY = 'kirifina:ai-user-api-key';
	function loadStoredUserApiKey(): string {
		try {
			return typeof window === 'undefined'
				? ''
				: (window.localStorage.getItem(AI_USER_API_KEY_STORAGE_KEY) ?? '');
		} catch {
			return '';
		}
	}
	function storeUserApiKey(value: string): void {
		try {
			if (typeof window === 'undefined') return;
			if (value.length === 0) window.localStorage.removeItem(AI_USER_API_KEY_STORAGE_KEY);
			else window.localStorage.setItem(AI_USER_API_KEY_STORAGE_KEY, value);
		} catch {
			// Storage can be unavailable (private mode); the key then
			// applies to this visit only and is not kept.
		}
	}
	let userApiKey = $state(loadStoredUserApiKey());

	let catalogueNames = $state.raw(new Map<string, string>());
	let catalogueIdList = $state.raw<string[]>([]);
	let catalogueEntries = $state.raw<ExerciseCatalogueEntry[]>([]);
	// Offered ids intersect the equipment selection: a non-empty
	// selection (e.g. bodyweight only) must never offer barbell or
	// machine exercises. The server re-checks the same rule.
	let catalogueOfferedIds = $derived.by<string[]>(() => {
		if (selectedEquipment.length === 0) return catalogueIdList;
		const allowed = new Set<Equipment>(selectedEquipment);
		return catalogueEntries.filter((entry) => allowed.has(entry.equipment)).map((entry) => entry.id);
	});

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
	let constraintsError = $state<string | null>(null);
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

	// Programmatic focus targets for phase changes: when the button
	// that triggered preview/saved unmounts, focus lands on the new
	// heading instead of dropping to the document body.
	let previewHeading = $state<HTMLHeadingElement | null>(null);
	let savedHeading = $state<HTMLHeadingElement | null>(null);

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
			catalogueEntries = entries;

			// Direct-mode config is device-local: read it before any
			// server probe so direct mode works with no server signed
			// in. A store read failure falls back to server mode.
			let storedDirect: DirectAIProviderConfig;
			try {
				storedDirect = await getDirectAIProviderStore().get();
			} catch {
				storedDirect = {
					mode: 'server',
					baseURL: '',
					model: '',
					apiKey: '',
					directConsentGranted: false
				};
			}
			if (!isCurrent()) return;
			directConfig = storedDirect;
			aiMode = storedDirect.mode;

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

			if (aiMode === 'direct') {
				if (!isDirectAIConfigured(storedDirect)) {
					blockPanel(
						'direct-unconfigured',
						'Direct API mode is selected, but the base URL, model or API key is missing or invalid. Complete them under More > Server connection > Direct AI provider, then check again. Nothing has been sent.'
					);
					return;
				}
				if (typeof navigator !== 'undefined' && navigator.onLine === false) {
					blockPanel(
						'offline',
						'This device is offline, so no direct draft was requested and nothing was sent. The manual builder works fully offline.'
					);
					return;
				}
				phase = storedDirect.directConsentGranted ? 'form' : 'consent';
				return;
			}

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
			// Probes run on the short probe deadline; the long draft
			// deadline is swapped in only for the draft call itself,
			// so an unresponsive server cannot spin the panel twice.
			aiServerUrl = syncSettings.serverUrl;
			const client = new ServerClient({
				baseUrl: syncSettings.serverUrl,
				timeoutMs: AI_PROBE_TIMEOUT_MS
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
			if (consent.consented) swapToDraftClient();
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

	$effect(() => {
		if (phase === 'preview') previewHeading?.focus();
		if (phase === 'saved') savedHeading?.focus();
	});

	/** Swap the probe client for the long-deadline draft client. */
	function swapToDraftClient(): void {
		if (aiServerUrl === null) return;
		aiClient = new ServerClient({
			baseUrl: aiServerUrl,
			timeoutMs: AI_DRAFT_CLIENT_TIMEOUT_MS
		});
	}

	/** Re-run the availability checks and say what happened: the old
	 * button only bumped the reload counter, so an unchanged blocked
	 * panel looked like nothing happened. */
	async function recheck(): Promise<void> {
		if (phase === 'loading') return;
		announcement = 'Checking again…';
		await loadPanel();
		announcement =
			phase === 'blocked'
				? 'Checked again: still blocked. The reason above still applies.'
				: 'Checked again: the block is cleared.';
	}

	async function grantConsent(): Promise<void> {
		if (consentBusy) return;
		if (aiMode === 'direct') {
			consentBusy = true;
			consentError = null;
			try {
				const store = getDirectAIProviderStore();
				const current = directConfig ?? (await store.get());
				const updated: DirectAIProviderConfig = {
					...current,
					mode: 'direct',
					directConsentGranted: true
				};
				await store.set(updated);
				directConfig = updated;
				phase = 'form';
				announcement =
					'Direct AI consent saved on this device. Review the inspected summary before sending your week to your configured endpoint.';
			} catch (cause) {
				consentError = {
					kind: 'unknown',
					title: 'Consent could not be saved on this device',
					message:
						'Direct consent could not be saved (' +
						describeCause(cause) +
						'). Nothing was sent. ' +
						MANUAL_BUILDER_HINT
				};
			} finally {
				consentBusy = false;
			}
			return;
		}
		if (aiClient === null) return;
		consentBusy = true;
		consentError = null;
		try {
			await aiClient.setAIConsent(true);
			swapToDraftClient();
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

	/**
	 * Switch draft mode (Server vs Direct API) and persist the choice
	 * in the device-local store. Switching to direct lands on the
	 * consent phase when direct consent has not been granted yet;
	 * switching back to server re-runs the server probes/consent
	 * check. An incomplete direct config stays on the form with a
	 * pointer to the settings card.
	 */
	async function setAIMode(next: AIDraftMode): Promise<void> {
		if (requesting || next === aiMode) return;
		draftError = null;
		modeBlocker = null;
		try {
			const store = getDirectAIProviderStore();
			const current = directConfig ?? (await store.get());
			const updated: DirectAIProviderConfig = { ...current, mode: next };
			await store.set(updated);
			directConfig = updated;
			aiMode = next;
			if (next === 'direct') {
				if (!isDirectAIConfigured(updated)) {
					announcement =
						'Direct API mode selected. Add the base URL, model and API key under More > Server connection before building your week.';
				} else if (!updated.directConsentGranted) {
					phase = 'consent';
					announcement =
						'Direct API mode needs your consent first: review exactly what would be sent to your configured endpoint.';
				} else {
					announcement =
						'Direct API mode on. Drafts go straight to your configured endpoint; review the inspected summary before sending.';
				}
				return;
			}
			announcement = '';
			// Probe the saved address before reloading the panel: with no
			// server, loadPanel() would replace the filled form with a
			// blocked page and the typed goal would be unreachable.
			let savedServerUrl: string | null = null;
			try {
				savedServerUrl = (await loadSyncSettings()).serverUrl;
			} catch {
				savedServerUrl = null;
			}
			if (savedServerUrl === null) {
				modeBlocker =
					'Server mode needs a saved server address. Everything you typed is kept here: connect a server under More > Server connection, or switch back to Direct API. Nothing has been sent.';
				return;
			}
			loadPanel();
		} catch (cause) {
			draftError = {
				kind: 'unknown',
				title: 'Mode could not be changed',
				message:
					'The AI mode could not be saved on this device (' +
					describeCause(cause) +
					'). ' +
					MANUAL_BUILDER_HINT
			};
		}
	}

	async function submitDraft(): Promise<void> {
		if (requesting || modeBlocker !== null) return;
		if (aiMode === 'server' && aiClient === null) return;
		goalError = null;
		placesError = null;
		constraintsError = null;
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
		if (constraintsText.length > 2000) {
			constraintsError = 'Keep constraints under 2000 characters.';
			return;
		}
		// The per-request server key applies only in server mode; in
		// direct mode the key stays in the secure store and is sent
		// only to the configured endpoint by the direct call.
		const trimmedUserApiKey = aiMode === 'server' ? userApiKey.trim() : '';
		if (aiMode === 'server') storeUserApiKey(trimmedUserApiKey);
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
					catalogueIds: catalogueOfferedIds,
					recentTrainingSummary: recentSummary,
					...(trimmedUserApiKey.length > 0 ? { userApiKey: trimmedUserApiKey } : {})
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
			let validatedDraft: AIDraft;
			if (aiMode === 'direct') {
				const cfg = directConfig ?? (await getDirectAIProviderStore().get());
				directConfig = cfg;
				draftProviderCategory = DIRECT_AI_PROVIDER_CATEGORY;
				validatedDraft = await requestDirectAIDraft({ config: cfg, request });
			} else {
				draftProviderCategory = AI_PROVIDER_CATEGORY;
				const client = aiClient;
				if (client === null) return;
				const rawDraft = await client.draftPlan(request);
				const validated = validateAIDraft(rawDraft, {
					catalogueIds: catalogueOfferedIds,
					expectedDaysPerWeek: daysPerWeek
				});
				if (!validated.ok) {
					draftError = invalidAIDraftOutput(validated.message);
					announcement =
						'The AI draft could not be used and was rejected whole. Nothing was saved. You can retry or build the routine manually.';
					return;
				}
				validatedDraft = validated.draft;
			}
			editableDraft = editableDraftFromDraft(validatedDraft);
			addExerciseIds = validatedDraft.days.map(() => '');
			saveErrors = [];
			phase = 'preview';
			announcement =
				'Draft ready. Review and edit every day and exercise, then save it as a new routine. Nothing is saved until you choose Save draft as routine.';
		} catch (cause) {
			const described =
				cause instanceof DirectAIDraftError ? cause.description : describeAIDraftError(cause);
			draftError = described;
			if (described.kind === 'consent_required') {
				phase = 'consent';
			}
			// Every other failure (not configured, turned off, sign-in
			// expired, provider error, ...) stays inline on the filled form
			// as an alert: the user's entries remain mounted and editable,
			// with a way back via retrying or the manual builder. The alert
			// announces itself; repeating it in the live region says it twice.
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
			uid: newEditableUid(),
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

	/**
	 * Write the routine, its days, its exercises, the device-local
	 * provenance record and every outbox entry in ONE multi-store
	 * transaction, then notify sync exactly once. A failure or crash
	 * mid-save therefore cannot leave a partial routine behind, and
	 * nothing partial ever fires a sync mutation.
	 */
	async function saveDraftRecordsAtomically(records: MappedAIDraftRecords): Promise<void> {
		const queuedAt = new Date().toISOString();
		const syncWrites: Array<{
			storeName: 'routines' | 'routineDays' | 'routineExercises';
			entity: OutboxEntry['entity'];
			record: SyncRecord;
		}> = [
			{ storeName: 'routines', entity: 'routine', record: records.routine },
			...records.days.map((day) => ({
				storeName: 'routineDays' as const,
				entity: 'routineDay' as const,
				record: day as unknown as SyncRecord
			})),
			...records.exercises.map((exercise) => ({
				storeName: 'routineExercises' as const,
				entity: 'routineExercise' as const,
				record: exercise as unknown as SyncRecord
			}))
		];
		const entries: OutboxEntry[] = syncWrites.map((write) => ({
			queueId: createQueueId(),
			recordId: write.record.id,
			entity: write.entity,
			storeName: write.storeName,
			version: write.record.version,
			queuedAt,
			record: write.record
		}));
		await transactStores(
			['routines', 'routineDays', 'routineExercises', 'aiPlanDrafts', 'outbox'],
			'readwrite',
			async (tx) => {
				const outboxStore = tx.objectStore('outbox');
				for (let index = 0; index < syncWrites.length; index += 1) {
					const write = syncWrites[index];
					const row = (await idbRequest(outboxStore.get(write.record.id))) as
						| StoredOutboxRow
						| undefined;
					await idbRequest(tx.objectStore(write.storeName).put(write.record));
					await idbRequest(outboxStore.put(appendOutboxEntry(row, entries[index])));
				}
				await idbRequest(tx.objectStore('aiPlanDrafts').put(records.provenance));
			},
			async () => {
				const outboxStore = getStore<StoredOutboxRow>('outbox');
				for (let index = 0; index < syncWrites.length; index += 1) {
					const write = syncWrites[index];
					const row = await outboxStore.get(write.record.id);
					await getStore(write.storeName).put(write.record);
					await outboxStore.put(appendOutboxEntry(row, entries[index]));
				}
				await aiPlanDraftsRepo.put(records.provenance);
			}
		);
		if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
			try {
				window.dispatchEvent(new CustomEvent(LOCAL_MUTATION_EVENT));
			} catch {
				// A failed notification must never fail the saved write.
			}
		}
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
				nowIso: new Date().toISOString(),
				makeId: () => crypto.randomUUID(),
				providerCategory: draftProviderCategory
			});
		} catch (cause) {
			saveErrors = [describeCause(cause)];
			return;
		}
		saving = true;
		try {
			await saveDraftRecordsAtomically(records);
		} catch (cause) {
			// The transaction rolled back whole: no partial routine
			// exists, and the draft stays on screen for another try.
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
				<p class="mt-3 text-base text-muted-foreground">Checking AI drafting availability…</p>
				<Button type="button" variant="outline" onclick={onBuildManually} class="mt-4 min-h-11 w-full px-4 text-base sm:w-auto">
					Build it manually instead
				</Button>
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
				{#if blockedKind === 'no-server' || blockedKind === 'signed-out' || blockedKind === 'direct-unconfigured'}
					<Button href="/more/server" variant="outline" class="min-h-11 w-full px-4 text-base sm:w-auto">
						<Server aria-hidden="true" /> {blockedKind === 'direct-unconfigured' ? 'Direct AI provider settings' : 'Server connection and consent'}
					</Button>
				{/if}
				<Button type="button" variant="outline" onclick={() => void recheck()} class="min-h-11 w-full px-4 text-base sm:w-auto">
					<RotateCcw aria-hidden="true" /> Check again
				</Button>
			</div>
		{:else if phase === 'consent'}
			<div class="rounded-lg border border-border bg-background px-4 py-4">
				<h2 class="flex items-center gap-2 text-base font-semibold">
					<ShieldCheck aria-hidden="true" class="size-5 shrink-0" /> First, your consent
				</h2>
				<p class="mt-2 max-w-prose text-base leading-relaxed text-muted-foreground">
					No consent, no call. Before anything is sent, check exactly what leaves this device
					when you build a week:
				</p>
				<ul class="mt-3 list-disc space-y-1 pl-5 text-base leading-relaxed text-muted-foreground">
					<li>Your goal text, days per week, experience level, equipment picks and place names.</li>
					<li>Your constraints text, exactly as you type it.</li>
					<li>
						The allowed catalogue exercise ids ({catalogueOfferedIds.length} ids for your
						equipment picks, ids only — no free-text exercise names).
					</li>
										{#if aiMode === 'direct'}
						<li>
							Your API key, stored only on this device in its secure store, is sent only
							to the endpoint you configured. It never goes to a Kirifina server, sync,
							backups or exports.
						</li>
					{:else}
						<li>
						If you paste your own AI provider key below, it is stored only on this device
						(outside sync), sent to your server with each draft request so your server can use
						it for that one provider call, and your server never stores it. Leave it empty to
						use a provider key configured on your server instead.
					</li>
					{/if}
					<li>
						Your recent-training summary, exactly as shown in the form for you to inspect before
						sending. The server sends the provider that exact text, nothing more.
					</li>
					<li>
						Nothing else: no workout notes, photos, body measurements or full history leave
						this device.
					</li>
				</ul>
								{#if aiMode === 'direct'}
					<p class="mt-3 max-w-prose text-base leading-relaxed text-muted-foreground">
						Where it goes: straight from this device to the AI endpoint you configured{directConfig?.baseURL ? ' (' + directConfig.baseURL + ')' : ''} — no Kirifina server is involved.
						That endpoint is a provider category, not a specific model stored anywhere:
						this app never names or stores a model in synced data. Your consent choice
						for direct mode is saved only on this device, and you can revoke it any
						time by switching back to Server mode under More &gt; Server connection.
						The manual builder works fully without consent.
					</p>
				{:else}
					<p class="mt-3 max-w-prose text-base leading-relaxed text-muted-foreground">
					Where it goes: to your Kirifina server first, then on to an AI provider configured on
					your server. That is a provider category, not a specific model — this app never names
					or stores a model. Your consent choice is saved on your server account, your server
					checks it before any provider call, and you can revoke it any time under More &gt;
					Server connection. The manual builder works fully without consent.
				</p>
				{/if}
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
					<fieldset>
						<legend class="text-base font-medium">How drafts reach the AI provider</legend>
						<div class="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
							<label class="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-background px-3 py-2 text-base">
								<input
									type="radio"
									name="ai-draft-mode"
									value="server"
									checked={aiMode === 'server'}
									disabled={requesting}
									onchange={() => void setAIMode('server')}
									class="size-5 shrink-0"
								/>
								<span>
									<span class="block font-medium">Server</span>
									<span class="block text-sm leading-snug text-muted-foreground">
										Through your Kirifina server (default)
									</span>
								</span>
							</label>
							<label class="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-background px-3 py-2 text-base">
								<input
									type="radio"
									name="ai-draft-mode"
									value="direct"
									checked={aiMode === 'direct'}
									disabled={requesting}
									onchange={() => void setAIMode('direct')}
									class="size-5 shrink-0"
								/>
								<span>
									<span class="block font-medium">Direct API</span>
									<span class="block text-sm leading-snug text-muted-foreground">
										Straight to your endpoint, key on this device
									</span>
								</span>
							</label>
						</div>
						{#if modeBlocker}
							<div role="alert" class="mt-3 rounded-lg border border-destructive bg-destructive/10 px-4 py-3">
								<p class="text-base font-semibold text-destructive">Server mode is not ready</p>
								<p class="mt-1 text-base leading-relaxed text-destructive">{modeBlocker}</p>
								<Button
									href="/more/server"
									variant="outline"
									class="mt-3 min-h-11 px-4 text-base"
								>
									<Server aria-hidden="true" /> Open server settings
								</Button>
							</div>
						{/if}
						{#if aiMode === 'direct'}
							{#if directConfig !== null && isDirectAIConfigured(directConfig)}
								<p class="mt-2 text-sm leading-snug text-muted-foreground">
									Direct mode: the inspected summary below goes straight to {directConfig.baseURL}
									with your on-device key. Nothing goes through a Kirifina server.
								</p>
							{:else}
								<p class="mt-2 text-sm leading-snug text-muted-foreground">
									Direct mode needs a base URL, model and API key.
									<a href="/more/server" class="font-medium underline underline-offset-2">
										Add them under More &gt; Server connection
									</a>
									— drafts stay off until then.
								</p>
							{/if}
						{/if}
					</fieldset>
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
							maxlength={2000}
							aria-invalid={constraintsError !== null}
							aria-describedby={constraintsError !== null
								? 'ai-constraints-error'
								: 'ai-constraints-hint'}
							class="mt-2 text-base"
							placeholder="For example: bad left knee, no overhead work, 45 minutes max"
						/>
						<p id="ai-constraints-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
							This exact text is sent. Leave it empty if nothing applies.
							{constraintsText.length}/2000 characters.
						</p>
						{#if constraintsError}
							<p id="ai-constraints-error" role="alert" class="mt-2 text-base text-destructive">
								{constraintsError}
							</p>
						{/if}
					</div>

										{#if aiMode === 'server'}
						<div>
						<Label for="ai-user-key" class="text-base font-medium">
							Your own AI provider key (optional)
						</Label>
						<Input
							id="ai-user-key"
							type="password"
							bind:value={userApiKey}
							disabled={requesting}
							autocomplete="off"
							aria-describedby="ai-user-key-hint"
							onchange={() => storeUserApiKey(userApiKey.trim())}
							class="mt-2 min-h-11 text-base"
							placeholder="Leave empty to use the key configured on your server"
						/>
						<p id="ai-user-key-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
							Stored only on this device, never synced and never stored by your server: it is
							sent with each draft request for that one provider call only. Clearing the field
							removes it from this device.
						</p>
					</div>
					{/if}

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
						<Button
							type="submit"
							disabled={requesting || modeBlocker !== null}
							class="min-h-11 w-full px-5 text-base sm:w-auto"
						>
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
				<h2
					tabindex="-1"
					bind:this={previewHeading}
					class="font-heading text-xl uppercase tracking-wide focus:outline-none"
				>
					Review your draft
				</h2>
				<p class="mt-3 max-w-prose text-base leading-relaxed text-muted-foreground">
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

				{#each editableDraft.days as day, dayIndex (day.uid)}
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
							{#each day.exercises as exercise, exerciseIndex (exercise.uid)}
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
				<h2
					tabindex="-1"
					bind:this={savedHeading}
					class="font-heading text-xl uppercase tracking-wide focus:outline-none"
				>
					Routine saved
				</h2>
				<p class="mt-3 text-base font-medium text-accent-text">
					Saved as a new routine: {savedRoutineName}. It edits, syncs and deletes like any other
					routine; nothing existing was overwritten. A small provenance note (the routine link,
					the date and the provider category only — no goal or draft text) stays on this device
					and is not synced.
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