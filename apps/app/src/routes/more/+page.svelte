<script lang="ts">
	import { Calculator, DatabaseBackup, NotebookPen, RotateCcw, Ruler, ScrollText, Server } from '@lucide/svelte';
	import type { Profile, UnitsPreference } from '@kirifina/shared';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { profiles as profilesRepo } from '#lib/data/repository.ts';
	import {
		buildDefaultProfile,
		freshMeta,
		resolveProfile,
		withUnitsPreference
	} from '$lib/body/body';
	import { unitsPreferenceLabel } from '$lib/body/units';

	type MoreStatus = 'loading' | 'ready' | 'error';

	let status = $state<MoreStatus>('loading');
	let profile = $state.raw<Profile | null>(null);
	let units = $state<UnitsPreference>('metric');
	let saving = $state(false);
	let errorMessage = $state<string | null>(null);
	let saveError = $state<string | null>(null);
	let announcement = $state('');
	let corruptRowCount = $state(0);
	let reloadCount = $state(0);
	let loadGeneration = 0;

	async function loadMore(): Promise<void> {
		const generation = ++loadGeneration;
		const isCurrent = () => generation === loadGeneration;
		status = 'loading';
		errorMessage = null;
		saveError = null;
		corruptRowCount = 0;
		try {
			const profileResult = await profilesRepo.list();
			if (!isCurrent()) return;
			corruptRowCount = profileResult.corrupt.length;
			profile = resolveProfile(profileResult.records);
			units = profile?.unitsPreference ?? 'metric';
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

	async function chooseUnits(next: UnitsPreference): Promise<void> {
		// With no saved profile the metric button only shows the default,
		// so choosing it must still save an explicit profile instead of
		// early-returning on the default value.
		if (saving || (next === units && profile !== null)) return;
		saving = true;
		saveError = null;
		announcement = '';
		try {
			const nowIso = new Date().toISOString();
			const saved =
				profile === null
					? await profilesRepo.put(
							buildDefaultProfile(next, freshMeta(crypto.randomUUID(), nowIso))
						)
					: await profilesRepo.put(withUnitsPreference(profile, next, nowIso));
			profile = saved;
			units = saved.unitsPreference;
			announcement =
				'Units saved. Loads and body records now show in ' +
				unitsPreferenceLabel(units) +
				'. Stored values stay metric.';
		} catch (cause) {
			saveError =
				'Units could not be saved on this device. ' +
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
		Your body records, journal and display units live here. Everything works offline on this
		device.
	</p>

	<p class="sr-only" role="status" aria-live="polite">{announcement}</p>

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
					<RotateCcw aria-hidden="true" /> Try reading again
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
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Units</Card.Title>
				<Card.Description class="text-base">
					How loads, weight and measurements are shown everywhere: the live session, History,
					Progress and Body. Saved values stay in kilograms and centimetres, so switching units
					never changes what is stored.
				</Card.Description>
			</Card.Header>
			<Card.Content>
				<div class="flex flex-col gap-3 sm:flex-row" role="group" aria-label="Display units">
					<Button
						type="button"
						variant={units === 'metric' ? 'default' : 'outline'}
						aria-pressed={units === 'metric'}
						disabled={saving}
						onclick={() => void chooseUnits('metric')}
						class="min-h-11 flex-1 px-4 text-base"
					>
						Kilograms and centimetres
					</Button>
					<Button
						type="button"
						variant={units === 'imperial' ? 'default' : 'outline'}
						aria-pressed={units === 'imperial'}
						disabled={saving}
						onclick={() => void chooseUnits('imperial')}
						class="min-h-11 flex-1 px-4 text-base"
					>
						Pounds and inches
					</Button>
				</div>
				<p class="mt-3 text-base leading-relaxed text-muted-foreground">
					{#if profile === null}
						No units saved yet, so kilograms and centimetres are shown. Choosing above saves
						your setting on this device.
					{:else}
						Currently showing {unitsPreferenceLabel(units).toLowerCase()}.
					{/if}
				</p>
				{#if saving}
					<p class="mt-2 text-base text-muted-foreground" aria-busy="true">Saving units…</p>
				{/if}
				{#if saveError}
					<p role="alert" class="mt-3 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
						{saveError}
					</p>
				{/if}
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
