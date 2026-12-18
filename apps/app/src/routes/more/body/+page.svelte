<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { ArrowLeft, Camera, Pencil, Plus, RotateCcw, Trash } from '@lucide/svelte';
	import type { BodyRecord, BodyRecordKind, UnitsPreference } from '@kirifina/shared';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import BodyChart from '$lib/components/body-chart.svelte';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import * as NativeSelect from '$lib/components/ui/native-select/index.js';
	import {
		bodyRecords as bodyRecordsRepo,
		profiles as profilesRepo
	} from '#lib/data/repository.ts';
	import {
		ALL_BODY_KINDS,
		bodyKindLabel,
		bodyTrends,
		buildBodyRecord,
		buildEditedBodyRecord,
		displayInputValueForRecord,
		freshMeta,
		localDateString,
		resolveUnits,
		sortBodyRecordsNewestFirst,
		trendSparklinePoints,
		validateBodyInput,
		type BodyFieldErrors,
		type KindTrend
	} from '$lib/body/body';
	import { displayUnitForKind, formatBodyDelta, formatBodyValue } from '$lib/body/units';
	import { localMedia, type MediaBlobRecord } from '$lib/body/media-store';
	import { makeMediaRecord, processProgressPhoto } from '$lib/body/media';

	type BodyStatus = 'loading' | 'ready' | 'error';

	let status = $state<BodyStatus>('loading');
	let records = $state.raw<BodyRecord[]>([]);
	let units = $state<UnitsPreference>('metric');
	let photos = $state.raw<MediaBlobRecord[]>([]);
	let photoUrls = $state.raw<Record<string, string>>({});
	let corruptRowCount = $state(0);
	let errorMessage = $state<string | null>(null);
	let reloadCount = $state(0);
	let loadGeneration = 0;

	let formKind = $state<BodyRecordKind>('weight');
	let formDate = $state(localDateString());
	let valueText = $state('');
	let fieldErrors = $state<BodyFieldErrors>({});
	let editingId = $state<string | null>(null);
	let saving = $state(false);
	let saveError = $state<string | null>(null);
	let announcement = $state('');

	let photoBusy = $state(false);
	let photoError = $state<string | null>(null);
	let pendingDeleteRecord = $state<BodyRecord | null>(null);
	let pendingDeletePhoto = $state<MediaBlobRecord | null>(null);
	let showRecordDeleteConfirm = $state(false);
	let showPhotoDeleteConfirm = $state(false);
	let recordDeleteError = $state<string | null>(null);
	let photoDeleteError = $state<string | null>(null);
	let deletingRecord = $state(false);
	let deletingPhoto = $state(false);
	// Set when a delete succeeds so the dialog's close can move focus to
	// the section heading instead of restoring it to the Delete button.
	let focusRecordsAfterDelete = false;
	let focusPhotosAfterDelete = false;

	const sortedRecords = $derived(sortBodyRecordsNewestFirst(records));
	const trends = $derived(bodyTrends(records));
	const editing = $derived(editingId !== null);
	const formUnitLabel = $derived(displayUnitForKind(formKind, units));
	const formUnitName = $derived(
		formKind === 'weight'
			? units === 'imperial'
				? 'pounds (lb)'
				: 'kilograms (kg)'
			: units === 'imperial'
				? 'inches (in)'
				: 'centimetres (cm)'
	);

	function revokePhotoUrls(urls: Record<string, string>): void {
		for (const url of Object.values(urls)) URL.revokeObjectURL(url);
	}

	onDestroy(() => {
		// Invalidate an in-flight load so it cannot create object URLs
		// after this component is gone and leak them.
		loadGeneration += 1;
		revokePhotoUrls(photoUrls);
	});

	async function loadBody(initial: boolean): Promise<void> {
		const generation = ++loadGeneration;
		const isCurrent = () => generation === loadGeneration;
		if (initial) status = 'loading';
		errorMessage = null;
		try {
			const [bodyResult, profileResult, mediaResult] = await Promise.all([
				bodyRecordsRepo.list(),
				profilesRepo.list(),
				localMedia.list()
			]);
			if (!isCurrent()) return;
			corruptRowCount = bodyResult.corrupt.length + mediaResult.corruptCount;
			records = bodyResult.records;
			units = resolveUnits(profileResult.records);
			const progressPhotos = mediaResult.records.filter(
				(record) => record.mediaKind === 'progress-photo'
			);
			revokePhotoUrls(photoUrls);
			const nextUrls: Record<string, string> = {};
			for (const photo of progressPhotos) nextUrls[photo.id] = URL.createObjectURL(photo.blob);
			photos = progressPhotos;
			photoUrls = nextUrls;
			status = 'ready';
		} catch (cause) {
			if (!isCurrent()) return;
			status = 'error';
			errorMessage = cause instanceof Error ? cause.message : String(cause);
		}
	}

	$effect(() => {
		void reloadCount;
		void loadBody(true);
	});

	function formattedDate(isoDate: string): string {
		const parsed = new Date(isoDate + 'T00:00:00');
		if (Number.isNaN(parsed.getTime())) return isoDate;
		return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(parsed);
	}

	// Photo timestamps are instants: show the device-local calendar date
	// of that instant, never the UTC date slice of the ISO string.
	function photoDateLabel(photo: MediaBlobRecord): string {
		const parsed = new Date(photo.capturedAt);
		if (Number.isNaN(parsed.getTime())) return formattedDate(photo.capturedAt.slice(0, 10));
		return formattedDate(localDateString(parsed));
	}

	function describeCause(cause: unknown): string {
		return cause instanceof Error ? cause.message : String(cause);
	}

	async function focusValueField(): Promise<void> {
		await tick();
		document.getElementById('body-value')?.focus();
	}

	// Move focus to the first field with an error, in form order, so a
	// keyboard or screen-reader user does not have to hunt for it.
	async function focusFirstError(errors: BodyFieldErrors): Promise<void> {
		const order: Array<[keyof BodyFieldErrors, string]> = [
			['kind', 'body-kind'],
			['date', 'body-date'],
			['value', 'body-value'],
			['unit', 'body-value'],
			['form', 'body-value']
		];
		const first = order.find(([key]) => errors[key] !== undefined);
		if (first === undefined) return;
		await tick();
		const field = document.getElementById(first[1]);
		field?.scrollIntoView({ block: 'center' });
		field?.focus();
	}

	function cancelEdit(): void {
		editingId = null;
		valueText = '';
		formDate = localDateString();
		fieldErrors = {};
		saveError = null;
	}

	function startEdit(record: BodyRecord): void {
		editingId = record.id;
		formKind = record.kind;
		formDate = record.date;
		valueText = displayInputValueForRecord(record, units);
		fieldErrors = {};
		saveError = null;
		void focusValueField();
	}

	async function onSubmit(event: Event): Promise<void> {
		event.preventDefault();
		if (saving) return;
		const checked = validateBodyInput({
			date: formDate,
			kind: formKind,
			valueText,
			units
		});
		if (!checked.success) {
			fieldErrors = checked.errors;
			saveError = null;
			await focusFirstError(checked.errors);
			return;
		}
		fieldErrors = {};
		saveError = null;
		saving = true;
		try {
			const nowIso = new Date().toISOString();
			if (editingId !== null) {
				const existing = records.find((record) => record.id === editingId);
				if (existing === undefined) {
					saveError = 'That record is no longer here. Reading the saved records again.';
					await loadBody(false);
					return;
				}
				const built = buildEditedBodyRecord(existing, checked.data, nowIso);
				if (!built.success) {
					fieldErrors = built.errors;
					await focusFirstError(built.errors);
					return;
				}
				await bodyRecordsRepo.put(built.data);
				announcement = bodyKindLabel(built.data.kind) + ' updated.';
			} else {
				const built = buildBodyRecord(checked.data, freshMeta(crypto.randomUUID(), nowIso));
				if (!built.success) {
					fieldErrors = built.errors;
					await focusFirstError(built.errors);
					return;
				}
				await bodyRecordsRepo.put(built.data);
				announcement = bodyKindLabel(built.data.kind) + ' saved.';
			}
			editingId = null;
			valueText = '';
			formDate = localDateString();
			await loadBody(false);
			void focusValueField();
		} catch (cause) {
			saveError = 'That record could not be saved on this device. ' + describeCause(cause);
		} finally {
			saving = false;
		}
	}

	function askDeleteRecord(record: BodyRecord): void {
		pendingDeleteRecord = record;
		recordDeleteError = null;
		showRecordDeleteConfirm = true;
	}

	async function confirmDeleteRecord(): Promise<void> {
		const record = pendingDeleteRecord;
		if (record === null || deletingRecord) return;
		deletingRecord = true;
		recordDeleteError = null;
		try {
			await bodyRecordsRepo.delete(record.id);
			if (editingId === record.id) cancelEdit();
			announcement =
				bodyKindLabel(record.kind) + ' from ' + formattedDate(record.date) + ' deleted.';
			pendingDeleteRecord = null;
			focusRecordsAfterDelete = true;
			showRecordDeleteConfirm = false;
			await loadBody(false);
		} catch (cause) {
			recordDeleteError =
				'That record could not be deleted on this device. ' + describeCause(cause);
		} finally {
			deletingRecord = false;
		}
	}

	async function onPhotoFile(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0] ?? null;
		input.value = '';
		if (file === null || photoBusy) return;
		photoBusy = true;
		photoError = null;
		try {
			const processed = await processProgressPhoto(file);
			// Prefer the file's own modification time; fall back to now
			// only when the browser reports no usable lastModified.
			const capturedAtIso =
				file.lastModified > 0 ? new Date(file.lastModified).toISOString() : new Date().toISOString();
			const mediaRecord = makeMediaRecord(
				crypto.randomUUID(),
				'progress-photo',
				processed.blob,
				capturedAtIso,
				processed
			);
			await localMedia.put(mediaRecord);
			announcement = 'Progress photo saved on this device only. It is never uploaded.';
			await loadBody(false);
		} catch (cause) {
			photoError = describeCause(cause);
		} finally {
			photoBusy = false;
		}
	}

	function askDeletePhoto(photo: MediaBlobRecord): void {
		pendingDeletePhoto = photo;
		photoDeleteError = null;
		showPhotoDeleteConfirm = true;
	}

	async function confirmDeletePhoto(): Promise<void> {
		const photo = pendingDeletePhoto;
		if (photo === null || deletingPhoto) return;
		deletingPhoto = true;
		photoDeleteError = null;
		try {
			await localMedia.delete(photo.id);
			announcement = 'Progress photo deleted from this device.';
			pendingDeletePhoto = null;
			focusPhotosAfterDelete = true;
			showPhotoDeleteConfirm = false;
			await loadBody(false);
		} catch (cause) {
			photoDeleteError =
				'That photo could not be deleted on this device. ' + describeCause(cause);
		} finally {
			deletingPhoto = false;
		}
	}

	// Concise chart label: latest value and latest change only. The full
	// history already lives in the Records list below, so the sparkline
	// never enumerates every historical point.
	function trendSummary(trend: KindTrend): string {
		const label = bodyKindLabel(trend.kind);
		const latest =
			'latest ' +
			formatBodyValue(trend.kind, trend.latest.value, units) +
			' on ' +
			formattedDate(trend.latest.date);
		if (trend.delta === null) {
			return label + ' trend: ' + latest + '. Only one entry so far.';
		}
		const change =
			trend.delta.direction === 'flat'
				? 'No change since ' + formattedDate(trend.delta.previous.date) + '.'
				: (trend.delta.direction === 'up' ? 'Up ' : 'Down ') +
					formatBodyDelta(trend.kind, trend.delta.deltaCanonical, units) +
					' since ' +
					formattedDate(trend.delta.previous.date) +
					'.';
		return label + ' trend: ' + latest + '. ' + change;
	}
</script>

<div class="w-full">
	<p class="text-sm font-semibold uppercase tracking-widest text-primary-text">
		<a href="/more" class="inline-flex min-h-11 items-center gap-2 text-primary-text hover:underline">
			<ArrowLeft aria-hidden="true" class="size-5" /> Back to More
		</a>
	</p>
	<h1 class="mt-2 font-heading text-4xl font-semibold uppercase leading-none tracking-wide sm:text-5xl">
		Body
	</h1>
	<p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">
		Weight and the ten measurements, saved on this device. Values are shown in your units and
		stored in kilograms and centimetres.
	</p>

	<p class="sr-only" role="status" aria-live="polite">{announcement}</p>

	{#if status === 'loading'}
		<div aria-busy="true" aria-label="Loading body records" class="mt-6">
			<div class="space-y-3" aria-hidden="true">
				<div class="h-48 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
				<div class="h-24 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"></div>
			</div>
			<p class="mt-4 text-base text-muted-foreground">Reading body records saved on this device.</p>
		</div>
	{:else if status === 'error'}
		<Card.Root class="mt-6 w-full" role="alert">
			<Card.Header>
				<Card.Title class="font-heading text-2xl uppercase tracking-wide">Body could not be read</Card.Title>
				<Card.Description class="text-base">
					Your body records could not be read from this device. {errorMessage ?? ''}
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
					<Card.Title class="font-heading text-2xl uppercase tracking-wide">Some saved records could not be read</Card.Title>
					<Card.Description class="text-base">
						{corruptRowCount} saved {corruptRowCount === 1 ? 'record' : 'records'} failed its
						check and {corruptRowCount === 1 ? 'is' : 'are'} not shown here. Those records were
						left untouched on this device, nothing was deleted. Try reading again.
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
					{editing ? 'Edit record' : 'Add a record'}
				</Card.Title>
				<Card.Description class="text-base">
					Enter the value in {formUnitName}. It is stored in
					{formKind === 'weight' ? 'kilograms' : 'centimetres'} so every device shows the same records.
				</Card.Description>
			</Card.Header>
			<Card.Content>
				<form onsubmit={onSubmit} novalidate>
					<div class="grid gap-4 sm:grid-cols-3">
						<div>
							<Label for="body-kind" class="text-base font-medium">What are you recording?</Label>
							<NativeSelect.Root
								id="body-kind"
								bind:value={formKind}
								disabled={saving}
								aria-invalid={fieldErrors.kind !== undefined}
								aria-describedby={fieldErrors.kind ? 'body-kind-error' : undefined}
								class="mt-2 min-h-11 w-full [&_select]:h-11 [&_select]:min-h-11 [&_select]:text-base"
							>
								{#each ALL_BODY_KINDS as kind (kind)}
									<NativeSelect.Option value={kind}>{bodyKindLabel(kind)}</NativeSelect.Option>
								{/each}
							</NativeSelect.Root>
							{#if fieldErrors.kind}
								<p id="body-kind-error" role="alert" class="mt-2 text-sm leading-snug text-destructive">{fieldErrors.kind}</p>
							{/if}
						</div>
						<div class="date-field">
							<Label for="body-date" class="text-base font-medium">Date</Label>
							<Input
								id="body-date"
								type="date"
								bind:value={formDate}
								disabled={saving}
								aria-invalid={fieldErrors.date !== undefined}
								aria-describedby={fieldErrors.date ? 'body-date-error' : undefined}
								class="mt-2 min-h-11 text-base tabular-nums md:text-base"
							/>
							{#if fieldErrors.date}
								<p id="body-date-error" role="alert" class="mt-2 text-sm leading-snug text-destructive">{fieldErrors.date}</p>
							{/if}
						</div>
						<div>
							<Label for="body-value" class="text-base font-medium">Value ({formUnitLabel})</Label>
							<Input
								id="body-value"
								type="text"
								inputmode="decimal"
								autocomplete="off"
								bind:value={valueText}
								disabled={saving}
								placeholder={'For example: ' + (formKind === 'weight' ? (units === 'imperial' ? '176' : '80') : units === 'imperial' ? '35' : '90')}
								aria-invalid={fieldErrors.value !== undefined}
								aria-describedby={fieldErrors.value ? 'body-value-error' : 'body-value-hint'}
								class="mt-2 min-h-11 text-base tabular-nums md:text-base"
							/>
							{#if fieldErrors.value}
								<p id="body-value-error" role="alert" class="mt-2 text-sm leading-snug text-destructive">{fieldErrors.value}</p>
							{:else}
								<p id="body-value-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
									In {formUnitName}, stored as {formKind === 'weight' ? 'kilograms' : 'centimetres'}.
								</p>
							{/if}
						</div>
					</div>
					{#if fieldErrors.unit}
						<p role="alert" class="mt-3 text-sm leading-snug text-destructive">{fieldErrors.unit}</p>
					{/if}
					{#if fieldErrors.form}
						<p role="alert" class="mt-3 text-sm leading-snug text-destructive">{fieldErrors.form}</p>
					{/if}
					{#if saveError}
						<p role="alert" class="mt-3 rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">{saveError}</p>
					{/if}
					<div class="mt-5 flex flex-col gap-3 sm:flex-row">
						<Button type="submit" disabled={saving} class="min-h-11 w-full px-4 text-base sm:w-auto">
							<Plus aria-hidden="true" /> {saving ? 'Saving…' : editing ? 'Save changes' : 'Save record'}
						</Button>
						{#if editing}
							<Button type="button" variant="outline" disabled={saving} onclick={cancelEdit} class="min-h-11 w-full px-4 text-base sm:w-auto">
								Cancel editing
							</Button>
						{/if}
					</div>
				</form>
			</Card.Content>
		</Card.Root>

		{#if trends.length > 0}
			<section aria-labelledby="body-chart-heading" class="mt-10">
				<h2 id="body-chart-heading" class="font-heading text-3xl font-semibold uppercase tracking-wide">
					Over time
				</h2>
				<p class="mt-2 max-w-prose text-base leading-relaxed text-muted-foreground">
					One metric at a time, oldest to newest. Pick another metric to redraw the line; the
					data table under the chart lists every entry for the metric shown.
				</p>
				<div class="mt-4">
					<BodyChart {records} {units} />
				</div>
			</section>
		{/if}

		{#if trends.length > 0}
			<section aria-labelledby="body-trends-heading" class="mt-10">
				<h2 id="body-trends-heading" class="font-heading text-3xl font-semibold uppercase tracking-wide">Trends</h2>
				<p class="mt-2 max-w-prose text-base leading-relaxed text-muted-foreground">
					Latest value and change for each measurement you track. Full history is in Records
					below.
				</p>
				<ul class="mt-4 grid gap-4 sm:grid-cols-2">
					{#each trends as trend (trend.kind)}
						<li class="rounded-lg border border-border bg-card p-4">
							<div class="flex flex-wrap items-start justify-between gap-2">
								<h3 class="font-heading text-xl font-semibold uppercase tracking-wide">{bodyKindLabel(trend.kind)}</h3>
								<Badge variant="secondary" class="text-sm">
									{formatBodyValue(trend.kind, trend.latest.value, units)}
								</Badge>
							</div>
							<svg
								viewBox="0 0 100 36"
								class="mt-3 h-16 w-full"
								role="img"
								aria-label={trendSummary(trend)}
								preserveAspectRatio="none"
							>
								<polyline
									points={trendSparklinePoints(trend.series)}
									fill="none"
									stroke="var(--chart-1)"
									stroke-width="2.5"
									stroke-linejoin="round"
									stroke-linecap="round"
								/>
								{#if trend.series.length === 1}
									<circle cx="50" cy="18" r="3" fill="var(--chart-1)" />
								{/if}
							</svg>
							<p class="mt-2 text-base leading-relaxed">
								{#if trend.delta === null}
									Only one entry so far. Add another {bodyKindLabel(trend.kind).toLowerCase()} entry to see the change.
								{:else if trend.delta.direction === 'flat'}
									No change since {formattedDate(trend.delta.previous.date)}.
								{:else}
									{trend.delta.direction === 'up' ? 'Up' : 'Down'}
									{formatBodyDelta(trend.kind, trend.delta.deltaCanonical, units)} since
									{formattedDate(trend.delta.previous.date)}.
								{/if}
							</p>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		<section aria-labelledby="body-records-heading" class="mt-10">
			<h2 id="body-records-heading" tabindex="-1" class="font-heading text-3xl font-semibold uppercase tracking-wide">Records</h2>
			{#if sortedRecords.length === 0}
				<Card.Root class="mt-4 w-full">
					<Card.Header>
						<p class="font-heading text-2xl uppercase tracking-wide">No body records yet</p>
						<Card.Description class="text-base">
							Add your weight or a measurement above and it will appear here, newest first.
						</Card.Description>
					</Card.Header>
					<Card.Footer>
						<Button type="button" onclick={() => void focusValueField()} class="min-h-11 w-full px-4 text-base sm:w-auto">
							<Plus aria-hidden="true" /> Add your first record
						</Button>
					</Card.Footer>
				</Card.Root>
			{:else}
				<ul class="mt-4 list-none space-y-3 p-0" aria-label="Body records, newest first">
					{#each sortedRecords as record (record.id)}
						<li class="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3">
							<div class="min-w-0 flex-1 basis-48">
								<p class="text-base font-semibold leading-snug">{bodyKindLabel(record.kind)}</p>
								<p class="mt-1 text-sm leading-snug text-muted-foreground">
									{formattedDate(record.date)} · {formatBodyValue(record.kind, record.value, units)}
								</p>
							</div>
							<Button
								type="button"
								variant="outline"
								onclick={() => startEdit(record)}
								class="min-h-11 min-w-11 px-3 text-base"
								aria-label={'Edit ' + bodyKindLabel(record.kind) + ' from ' + formattedDate(record.date)}
							>
								<Pencil aria-hidden="true" /> Edit
							</Button>
							<Button
								id={'delete-record-' + record.id}
								type="button"
								variant="destructive"
								onclick={() => askDeleteRecord(record)}
								class="min-h-11 min-w-11 px-3 text-base"
								aria-label={'Delete ' + bodyKindLabel(record.kind) + ' from ' + formattedDate(record.date)}
							>
								<Trash aria-hidden="true" /> Delete
							</Button>
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		<section aria-labelledby="body-photos-heading" class="mt-10">
			<h2 id="body-photos-heading" tabindex="-1" class="font-heading text-3xl font-semibold uppercase tracking-wide">Progress photos</h2>
			<p class="mt-2 max-w-prose text-base leading-relaxed text-muted-foreground">
				Photos are downsized and re-encoded on this device, which strips location and camera
				metadata. They stay in this device's local photo store only and are never uploaded or
				synced.
			</p>
			<div class="mt-4 max-w-md">
				<Label for="progress-photo-input" class="text-base font-medium">Add a progress photo</Label>
				<Input
					id="progress-photo-input"
					type="file"
					accept="image/*"
					disabled={photoBusy}
					onchange={onPhotoFile}
					aria-describedby={photoError ? 'progress-photo-error' : 'progress-photo-hint'}
					aria-invalid={photoError !== null}
					class="mt-2 min-h-11 text-base md:text-base"
				/>
				{#if photoError}
					<p id="progress-photo-error" role="alert" class="mt-2 text-sm leading-snug text-destructive">{photoError}</p>
				{:else}
					<p id="progress-photo-hint" class="mt-2 text-sm leading-snug text-muted-foreground">
						{photoBusy ? 'Preparing photo on this device…' : 'JPEG and PNG photos are downsized to a maximum of 1280 pixels on this device. HEIC photos cannot be read by this browser, so convert HEIC to JPEG first.'}
					</p>
				{/if}
			</div>

			{#if photos.length === 0}
				<p class="mt-6 max-w-prose text-base leading-relaxed text-muted-foreground">
					No progress photos yet. Choose a photo above to add your first one.
				</p>
			{:else}
				<ul class="mt-6 grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3" aria-label="Progress photos">
					{#each photos as photo (photo.id)}
						<li class="overflow-hidden rounded-lg border border-border bg-card">
							{#if photoUrls[photo.id]}
								<img
									src={photoUrls[photo.id]}
									alt={'Progress photo from ' + photoDateLabel(photo)}
									class="aspect-[4/3] w-full object-cover"
								/>
							{:else}
								<div class="flex aspect-[4/3] w-full items-center justify-center bg-muted p-4 text-center text-sm text-muted-foreground">
									Photo could not be shown
								</div>
							{/if}
							<div class="flex flex-wrap items-center justify-between gap-2 p-3">
								<p class="text-sm leading-snug text-muted-foreground">
									{photoDateLabel(photo)}
									{#if photo.width !== null && photo.height !== null}
										· {photo.width} × {photo.height}
									{/if}
								</p>
								<Button
									id={'delete-photo-' + photo.id}
									type="button"
									variant="destructive"
									onclick={() => askDeletePhoto(photo)}
									class="min-h-11 min-w-11 px-3 text-base"
									aria-label={'Delete progress photo from ' + photoDateLabel(photo)}
								>
									<Trash aria-hidden="true" /> Delete
								</Button>
							</div>
						</li>
					{/each}
				</ul>
			{/if}
		</section>
	{/if}
</div>

<AlertDialog.Root
	bind:open={showRecordDeleteConfirm}
	onOpenChangeComplete={(open) => {
		if (open || !focusRecordsAfterDelete) return;
		focusRecordsAfterDelete = false;
		document.getElementById('body-records-heading')?.focus();
	}}
>
	<AlertDialog.Content
		onOpenAutoFocus={(event) => {
			event.preventDefault();
			document.getElementById('keep-record-delete')?.focus();
		}}
		onCloseAutoFocus={(event) => {
			const record = pendingDeleteRecord;
			if (record === null) return;
			event.preventDefault();
			pendingDeleteRecord = null;
			document.getElementById('delete-record-' + record.id)?.focus();
		}}
	>
		<AlertDialog.Header>
			<AlertDialog.Title>Delete this record?</AlertDialog.Title>
			<AlertDialog.Description>
				{#if pendingDeleteRecord !== null}
					{bodyKindLabel(pendingDeleteRecord.kind)} from {formattedDate(pendingDeleteRecord.date)}
					({formatBodyValue(pendingDeleteRecord.kind, pendingDeleteRecord.value, units)}) will be
					removed. This cannot be undone on this device.
				{/if}
			</AlertDialog.Description>
		</AlertDialog.Header>
		{#if recordDeleteError}
			<p role="alert" class="rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
				{recordDeleteError}
			</p>
		{/if}
		<AlertDialog.Footer>
			<AlertDialog.Cancel id="keep-record-delete" variant="outline" disabled={deletingRecord} class="min-h-11 px-5 text-base">Keep record</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				disabled={deletingRecord}
				class="min-h-11 px-5 text-base"
				onclick={() => void confirmDeleteRecord()}
			>
				{deletingRecord ? 'Deleting…' : 'Delete record'}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root
	bind:open={showPhotoDeleteConfirm}
	onOpenChangeComplete={(open) => {
		if (open || !focusPhotosAfterDelete) return;
		focusPhotosAfterDelete = false;
		document.getElementById('body-photos-heading')?.focus();
	}}
>
	<AlertDialog.Content
		onOpenAutoFocus={(event) => {
			event.preventDefault();
			document.getElementById('keep-photo-delete')?.focus();
		}}
		onCloseAutoFocus={(event) => {
			const photo = pendingDeletePhoto;
			if (photo === null) return;
			event.preventDefault();
			pendingDeletePhoto = null;
			document.getElementById('delete-photo-' + photo.id)?.focus();
		}}
	>
		<AlertDialog.Header>
			<AlertDialog.Title>Delete this photo?</AlertDialog.Title>
			<AlertDialog.Description>
				{#if pendingDeletePhoto !== null}
					The progress photo from {photoDateLabel(pendingDeletePhoto)} will
					be permanently deleted from this device.
				{/if}
			</AlertDialog.Description>
		</AlertDialog.Header>
		{#if photoDeleteError}
			<p role="alert" class="rounded-lg border border-destructive bg-destructive/10 px-4 py-3 text-base text-destructive">
				{photoDeleteError}
			</p>
		{/if}
		<AlertDialog.Footer>
			<AlertDialog.Cancel id="keep-photo-delete" variant="outline" disabled={deletingPhoto} class="min-h-11 px-5 text-base">Keep photo</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				disabled={deletingPhoto}
				class="min-h-11 px-5 text-base"
				onclick={() => void confirmDeletePhoto()}
			>
				{deletingPhoto ? 'Deleting…' : 'Delete photo'}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
