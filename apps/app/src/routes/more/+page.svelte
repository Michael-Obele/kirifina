<script lang="ts">
	import { Calculator, DatabaseBackup, NotebookPen, Ruler, ScrollText, Server } from '@lucide/svelte';
	import type { Profile, UnitsPreference } from '@kirifina/shared';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import { profiles as profilesRepo } from '#lib/data/repository.ts';
	import {
		buildDefaultProfile,
		freshMeta,
		resolveProfile,
		withProfileChanges
	} from '$lib/body/body';
	import { unitsPreferenceLabel } from '$lib/body/units';
	import WgerSettingsCard from '$lib/wger/wger-settings-card.svelte';

	type MoreStatus = 'loading' | 'ready' | 'error';

	const WEEK_GOAL_OPTIONS = [1, 2, 3, 4, 5, 6, 7] as const;

	let status = $state<MoreStatus>('loading');
	let profile = $state.raw<Profile | null>(null);
	let nameDraft = $state('');
	let goalDraft = $state(0);
	let unitsDraft = $state<UnitsPreference>('metric');
	let saving = $state(false);
	let errorMessage = $state<string | null>(null);
	let saveError = $state<string | null>(null);
	let nameError = $state<string | null>(null);
	let announcement = $state('');
	let corruptRowCount = $state(0);
	let reloadCount = $state(0);
	let loadGeneration = 0;

	const dirty = $derived(
		profile === null ||
			nameDraft.trim() !== profile.displayName ||
			goalDraft !== profile.weeklyGoal ||
			unitsDraft !== profile.unitsPreference
	);

	async function loadMore(): Promise<void> {
		const generation = ++loadGeneration;
		const isCurrent = () => generation === loadGeneration;
		status = 'loading';
		errorMessage = null;
		saveError = null;
		nameError = null;
		corruptRowCount = 0;
		try {
			const profileResult = await profilesRepo.list();
			if (!isCurrent()) return;
			corruptRowCount = profileResult.corrupt.length;
			profile = resolveProfile(profileResult.records);
			nameDraft = profile?.displayName ?? '';
			goalDraft = profile?.weeklyGoal ?? 0;
			unitsDraft = profile?.unitsPreference ?? 'metric';
			status = 'ready';
		} catch (cause) {
			if (!isCurrent()) return;
			status = 'error';
			errorMessage = cause instanceof Error ? cause.message : String(cause);
		}
	}

	$effect(() => {
		void reloadCount;
		void loadMore();
	});

	function chooseGoal(value: number): void {
		if (saving) return;
		goalDraft = value;
		announcement = '';
	}

	function chooseUnits(next: UnitsPreference): void {
		if (saving) return;
		unitsDraft = next;
		announcement = '';
	}

	async function saveProfile(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (saving) return;
		nameError = null;
		saveError = null;
		announcement = '';
		const trimmedName = nameDraft.trim();
		if (trimmedName.length === 0) {
			nameError = 'Enter a name to show on Today.';
			document.getElementById('profile-name')?.focus();
			return;
		}
		saving = true;
		try {
			const nowIso = new Date().toISOString();
			const saved =
				profile === null
					? await profilesRepo.put({
							...buildDefaultProfile(unitsDraft, freshMeta(crypto.randomUUID(), nowIso)),
							displayName: trimmedName,
							weeklyGoal: goalDraft
						})
					: await profilesRepo.put(
							withProfileChanges(
								profile,
								{
									displayName: trimmedName,
									weeklyGoal: goalDraft,
									unitsPreference: unitsDraft
								},
								nowIso
							)
						);
			profile = saved;
			nameDraft = saved.displayName;
			goalDraft = saved.weeklyGoal;
			unitsDraft = saved.unitsPreference;
			announcement =
				'Profile saved on this device. Loads and body records show in ' +
				unitsPreferenceLabel(saved.unitsPreference).toLowerCase() +
				(saved.weeklyGoal >= 1 && saved.weeklyGoal <= 7
					? ', and your weekly goal is ' +
						saved.weeklyGoal +
						(saved.weeklyGoal === 1 ? ' workout.' : ' workouts.')
					: ', with the default weekly goal of 3.');
		} catch (cause) {
			saveError =
				'Profile could not be saved on this device. ' +
				(cause instanceof Error ? cause.message : String(cause));
		} finally {
			saving = false;
		}
	}
</script>

<div class="w-full">
	<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">More</p>
	<h1 class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl">
		More
	</h1>
	<p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">
		Your profile, body records, journal and display units live here. Everything works offline
		on this device.
	</p>

	{#if status === 'loading'}
		<div aria-busy="true" aria-label="Loading settings" class="mt-6">
			<div class="h-40 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" aria-hidden="true"></div>
			<p class="mt-4 text-base text-muted-foreground">Reading settings saved on this device.</p>
		</div>
	{:else if status === 'error'}
		<Card.Root class="mt-6 w-full" role="alert">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Settings could not be read</Card.Title>
				<Card.Description class="text-base">
					Your settings could not be read from this device. {errorMessage ?? ''}
				</Card.Description>
			</Card.Header>
			<Card.Footer>
				<Button type="button" onclick={() => (reloadCount += 1)} class="min-h-11 px-4 text-base">
					Try reading again
				</Button>
			</Card.Footer>
		</Card.Root>
	{:else}
		{#if corruptRowCount > 0}
			<Card.Root class="mt-6 w-full" role="alert">
				<Card.Header>
					<Card.Title class="font-heading text-2xl uppercase tracking-wide">Some settings could not be read</Card.Title>
					<Card.Description class="text-base">
						{corruptRowCount} saved {corruptRowCount === 1 ? 'setting' : 'settings'} failed its
						check and {corruptRowCount === 1 ? 'is' : 'are'} not shown here. Those records were
						left untouched on this device, nothing was deleted.
					</Card.Description>
				</Card.Header>
			</Card.Root>
		{/if}

		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Profile</Card.Title>
				<Card.Description class="text-base">
					Your name on Today, the weekly goal Progress measures, and the units every screen
					shows. Saved on this device only.
				</Card.Description>
			</Card.Header>
			<Card.Content>
				<form onsubmit={saveProfile} novalidate class="flex flex-col gap-6">
					<div class="max-w-md">
						<Label for="profile-name" class="text-base font-medium">Display name</Label>
						<Input
							id="profile-name"
							type="text"
							autocomplete="nickname"
							bind:value={nameDraft}
							disabled={saving}
							aria-invalid={nameError !== null}
							aria-describedby={nameError !== null ? 'profile-name-error' : 'profile-name-hint'}
							class="mt-2 min-h-11 text-base"
						/>
						{#if nameError}
							<p id="profile-name-error" role="alert" class="mt-2 text-sm leading-snug text-destructive">
								{nameError}
							</p>
						{:else}
							<p id="profile-name-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
								Used in the greeting on Today.
							</p>
						{/if}
					</div>

					<fieldset>
						<legend class="text-base font-medium">Weekly goal</legend>
						<p class="mt-1 text-sm leading-snug text-muted-foreground">
							How many workouts a week you aim for. With none chosen, Kirifina uses a default
							of 3.
						</p>
						<div class="mt-3 flex flex-wrap gap-2" role="group" aria-label="Weekly goal, workouts per week">
							{#each WEEK_GOAL_OPTIONS as option (option)}
								<Button
									type="button"
									variant={goalDraft === option ? 'default' : 'outline'}
									aria-pressed={goalDraft === option}
									disabled={saving}
									onclick={() => chooseGoal(option)}
									class="min-h-11 min-w-11 px-4 text-base tabular-nums"
								>
									{option}
								</Button>
							{/each}
						</div>
						<p class="mt-2 text-sm leading-snug text-muted-foreground">
							{goalDraft >= 1
								? goalDraft + (goalDraft === 1 ? ' workout' : ' workouts') + ' a week.'
								: 'No goal chosen yet; the default of 3 applies.'}
						</p>
					</fieldset>

					<fieldset>
						<legend class="text-base font-medium">Units</legend>
						<p class="mt-1 text-sm leading-snug text-muted-foreground">
							How loads, weight and measurements are shown everywhere: the live session,
							History, Progress and Body. Saved values stay in kilograms and centimetres, so
							switching units never changes what is stored.
						</p>
						<div class="mt-3 flex flex-col gap-3 sm:flex-row" role="group" aria-label="Display units">
							<Button
								type="button"
								variant={unitsDraft === 'metric' ? 'default' : 'outline'}
								aria-pressed={unitsDraft === 'metric'}
								disabled={saving}
								onclick={() => chooseUnits('metric')}
								class="min-h-11 flex-1 px-4 text-base"
							>
								Kilograms and centimetres
							</Button>
							<Button
								type="button"
								variant={unitsDraft === 'imperial' ? 'default' : 'outline'}
								aria-pressed={unitsDraft === 'imperial'}
								disabled={saving}
								onclick={() => chooseUnits('imperial')}
								class="min-h-11 flex-1 px-4 text-base"
							>
								Pounds and inches
							</Button>
						</div>
					</fieldset>

					{#if saveError}
						<p role="alert" class="rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
							{saveError}
						</p>
					{/if}

					<div class="flex flex-col gap-3 sm:flex-row sm:items-center">
						<Button type="submit" disabled={saving || !dirty} class="min-h-11 px-5 text-base">
							{saving ? 'Saving…' : 'Save profile'}
						</Button>
						<p role="status" aria-live="polite" class="text-sm leading-snug text-muted-foreground">
							{announcement}
						</p>
					</div>
				</form>
			</Card.Content>
		</Card.Root>

		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Body and journal</Card.Title>
				<Card.Description class="text-base">
					Weight and measurements with progress photos, plus daily journal notes. Photos and
					videos stay on this device only and are never uploaded.
				</Card.Description>
			</Card.Header>
			<Card.Footer class="flex flex-col gap-3 sm:flex-row">
				<Button href="/more/body" class="min-h-11 w-full px-4 text-base sm:flex-1">
					<Ruler aria-hidden="true" /> Body records and photos
				</Button>
				<Button href="/more/journal" variant="outline" class="min-h-11 w-full px-4 text-base sm:flex-1">
					<NotebookPen aria-hidden="true" /> Journal
				</Button>
			</Card.Footer>
		</Card.Root>

		<WgerSettingsCard />

		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Backup, restore and export</Card.Title>
				<Card.Description class="text-base">
					Download a ZIP backup of everything on this device (photos only when you choose), restore it
					back after checking every checksum, or export CSV files and Strava FIT files. Nothing leaves
					the device except the file you download yourself.
				</Card.Description>
			</Card.Header>
			<Card.Footer>
				<Button href="/more/data" class="min-h-11 w-full px-4 text-base sm:w-auto">
					<DatabaseBackup aria-hidden="true" /> Backup, restore and export
				</Button>
			</Card.Footer>
		</Card.Root>

		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Server sync</Card.Title>
				<Card.Description class="text-base">
					Connect this device to your Kirifina server so records agree across devices. Shows the real
					state (not connected, connected, unreachable), the count of changes waiting to sync, and any
					conflicts needing your choice. Everything still works offline with no server.
				</Card.Description>
			</Card.Header>
			<Card.Footer>
				<Button href="/more/server" class="min-h-11 w-full px-4 text-base sm:w-auto">
					<Server aria-hidden="true" /> Server connection and conflicts
				</Button>
			</Card.Footer>
		</Card.Root>

		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Tools</Card.Title>
				<Card.Description class="text-base">
					Twelve calculators: estimated 1RM, percentage loads, plates per side, session volume,
					body measures, calories, macros, pace, heart-rate zones and RPE loads. Each names its
					formula and runs on this device.
				</Card.Description>
			</Card.Header>
			<Card.Footer>
				<Button href="/more/tools" class="min-h-11 w-full px-4 text-base sm:w-auto">
					<Calculator aria-hidden="true" /> Open tools
				</Button>
			</Card.Footer>
		</Card.Root>

		<Card.Root class="mt-6 w-full">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">About</Card.Title>
				<Card.Description class="text-base">
					About Kirifina, its all-rights-reserved code notice, and the licences and attribution
					for the exercise artwork, fonts, icons and runtime dependencies shipped in this app.
					All licence texts are bundled in the app and readable offline.
				</Card.Description>
			</Card.Header>
			<Card.Footer>
				<Button href="/more/about" class="min-h-11 w-full px-4 text-base sm:w-auto">
					<ScrollText aria-hidden="true" /> About and licences
				</Button>
			</Card.Footer>
		</Card.Root>
	{/if}
</div>
